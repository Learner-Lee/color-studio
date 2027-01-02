import {
  ColorWheelValue,
  GradingAdjustments,
  HSL_COLOR_KEYS,
  TransformAdjustments,
} from '../../cgp/types';
import { createDefaultAdjustments, isIdentityCurve } from '../../cgp/defaults';
import { buildCurveLutRGBA32F, CURVE_LUT_SIZE } from '../../color/spline';
import { ParsedCubeLut } from '../../color/cubeLut';
import { computeStraightenScale, computeTransformedDimensions } from '../../color/colorMath';
import { inputProfileToShaderIndex } from '../../color/logProfiles';
import { computeHistogramFromRgba } from '../HistogramEngine';
import {
  EngineCapabilities,
  HistogramData,
  PreviewRenderOptions,
  RenderBackend,
  SoftProofMode,
  TileRegion,
  WorkingColorSpace,
} from '../RenderBackend';
import { hasSpatialFilters } from '../webgl2/WebGL2Backend';
import {
  BILATERAL_DENOISE_WGSL,
  MAIN_WGSL,
  SEPARABLE_BLUR_WGSL,
  SPATIAL_COMPOSITE_WGSL,
} from './wgslShaders';

const MAIN_UNIFORM_FLOATS = 27 * 4; // 27 vec4<f32> = 432 bytes

function colorSpaceToFloat(cs: WorkingColorSpace): number {
  if (cs === 'display-p3') return 1;
  if (cs === 'adobe-rgb') return 2;
  return 0;
}

function softProofToFloat(mode?: SoftProofMode): number {
  if (mode === 'srgb') return 1;
  if (mode === 'display-p3') return 2;
  if (mode === 'adobe-rgb') return 3;
  return 0;
}

function wheelToTintVec4(wheel: ColorWheelValue): [number, number, number, number] {
  const sat = Math.max(0, Math.min(1, wheel.saturation / 100));
  const rad = (wheel.hue * Math.PI) / 180;
  const r = Math.cos(rad);
  const g = Math.cos(rad - (2 * Math.PI) / 3);
  const b = Math.cos(rad + (2 * Math.PI) / 3);
  const mean = (r + g + b) / 3;
  return [(r - mean) * sat, (g - mean) * sat, (b - mean) * sat, wheel.luminance / 100];
}

function align256(bytes: number): number {
  return Math.ceil(bytes / 256) * 256;
}

/**
 * Progressive Enhancement WebGPU Backend implementing RenderBackend.
 * Supports full 10-stage grading + multi-pass spatial convolution on rgba16float textures,
 * Display P3 canvas output, and async float32/uint8 pixel readback.
 */
export class WebGPUBackend implements RenderBackend {
  readonly kind = 'webgpu' as const;
  readonly capabilities: EngineCapabilities;

  private canvas: HTMLCanvasElement;
  private device: GPUDevice;
  private context: GPUCanvasContext;
  private canvasFormat: GPUTextureFormat;

  private sampler: GPUSampler;
  private mainPipelineScreen: GPURenderPipeline;
  private mainPipelineRgba8: GPURenderPipeline;
  private mainPipelineFloat16: GPURenderPipeline;
  private mainPipelineFloat32: GPURenderPipeline;
  private denoisePipeline: GPURenderPipeline;
  private blurPipeline: GPURenderPipeline;
  private compositePipelineScreen: GPURenderPipeline;
  private compositePipelineRgba8: GPURenderPipeline;
  private compositePipelineFloat32: GPURenderPipeline;

  private sourceTex: GPUTexture | null = null;
  private curveTex: GPUTexture;
  private lutTex: GPUTexture;
  private uploadedLutRef: ParsedCubeLut | null = null;
  private activeLut: ParsedCubeLut | null = null;

  private sourceWidth = 0;
  private sourceHeight = 0;
  private sourceColorSpace: WorkingColorSpace = 'srgb';
  private lostHandlers = new Set<() => void>();
  private restoredHandlers = new Set<() => void>();
  private disposed = false;

  private constructor(
    canvas: HTMLCanvasElement,
    adapter: GPUAdapter,
    device: GPUDevice,
    context: GPUCanvasContext,
    canvasFormat: GPUTextureFormat,
    displayP3Canvas: boolean,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.canvasFormat = canvasFormat;

    const isMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
    const maxTex = device.limits.maxTextureDimension2D || 8192;
    const info = (adapter as unknown as { info?: { description?: string; vendor?: string; architecture?: string } }).info;
    const rendererName =
      info?.description || [info?.vendor, info?.architecture].filter(Boolean).join(' ') || 'WebGPU Hardware Adapter';

    this.capabilities = {
      backend: 'webgpu',
      rendererName: `WebGPU · ${rendererName}`,
      maxTextureSize: maxTex,
      floatTextures: true,
      halfFloatColorBuffer: true,
      floatReadback: true,
      displayP3Canvas,
      webgpuAvailable: true,
      recommendedProxyMaxEdge: isMobile ? Math.min(1600, maxTex) : Math.min(2400, maxTex),
      recommendedTileSize: isMobile ? Math.min(1024, maxTex) : Math.min(2048, maxTex),
      isMobile,
    };

    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    const mainModule = device.createShaderModule({ code: MAIN_WGSL });
    const denoiseModule = device.createShaderModule({ code: BILATERAL_DENOISE_WGSL });
    const blurModule = device.createShaderModule({ code: SEPARABLE_BLUR_WGSL });
    const compositeModule = device.createShaderModule({ code: SPATIAL_COMPOSITE_WGSL });

    const mkPipe = (mod: GPUShaderModule, format: GPUTextureFormat): GPURenderPipeline =>
      device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: mod, entryPoint: 'vs_main' },
        fragment: { module: mod, entryPoint: 'fs_main', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });

    this.mainPipelineScreen = mkPipe(mainModule, canvasFormat);
    this.mainPipelineRgba8 = mkPipe(mainModule, 'rgba8unorm');
    this.mainPipelineFloat16 = mkPipe(mainModule, 'rgba16float');
    this.mainPipelineFloat32 = mkPipe(mainModule, 'rgba32float');
    this.denoisePipeline = mkPipe(denoiseModule, 'rgba16float');
    this.blurPipeline = mkPipe(blurModule, 'rgba16float');
    this.compositePipelineScreen = mkPipe(compositeModule, canvasFormat);
    this.compositePipelineRgba8 = mkPipe(compositeModule, 'rgba8unorm');
    this.compositePipelineFloat32 = mkPipe(compositeModule, 'rgba32float');

    // 256x1 RGBA32F Curve Texture
    this.curveTex = device.createTexture({
      size: [CURVE_LUT_SIZE, 1, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const idCurve = new Float32Array(CURVE_LUT_SIZE * 4);
    for (let i = 0; i < CURVE_LUT_SIZE; i++) {
      const x = i / (CURVE_LUT_SIZE - 1);
      idCurve[i * 4] = x;
      idCurve[i * 4 + 1] = x;
      idCurve[i * 4 + 2] = x;
      idCurve[i * 4 + 3] = x;
    }
    device.queue.writeTexture({ texture: this.curveTex }, idCurve, { bytesPerRow: CURVE_LUT_SIZE * 16 }, [
      CURVE_LUT_SIZE,
      1,
      1,
    ]);

    // 2x2x2 Fallback Identity 3D LUT
    this.lutTex = this.createIdentity3DLut();

    device.addEventListener('uncapturederror', (ev) => {
      console.error('[WebGPU validation error]', ev.error?.message ?? ev);
    });

    void device.lost.then(() => {
      if (!this.disposed) {
        this.lostHandlers.forEach((fn) => fn());
      }
    });
  }

  /**
   * Probes hardware adapter & device BEFORE touching canvas.getContext('webgpu'),
   * ensuring clean fallback to WebGL 2.0 on unsupported environments.
   */
  static async create(canvas: HTMLCanvasElement): Promise<WebGPUBackend | null> {
    if (typeof navigator === 'undefined' || !navigator.gpu) return null;
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      // Reject software fallback adapters (e.g. headless SwiftShader WebGPU) where canvas swapchains can be slow or invalid
      if ((adapter as unknown as { isFallbackAdapter?: boolean }).isFallbackAdapter) {
        return null;
      }
      const device = await adapter.requestDevice();
      const context = canvas.getContext('webgpu');
      if (!context) {
        device.destroy();
        return null;
      }

      const format = navigator.gpu.getPreferredCanvasFormat();
      let displayP3 = false;
      try {
        device.pushErrorScope('validation');
        context.configure({
          device,
          format,
          alphaMode: 'premultiplied',
          colorSpace: 'display-p3',
        });
        const err = await device.popErrorScope();
        if (!err) {
          displayP3 = true;
        } else {
          context.configure({ device, format, alphaMode: 'premultiplied' });
        }
      } catch {
        context.configure({ device, format, alphaMode: 'premultiplied' });
      }

      // Verify the canvas swapchain can actually supply a valid render texture before committing to WebGPU
      if (canvas.width > 0 && canvas.height > 0) {
        device.pushErrorScope('validation');
        try {
          context.getCurrentTexture().createView();
        } catch {
          await device.popErrorScope();
          device.destroy();
          return null;
        }
        const swapErr = await device.popErrorScope();
        if (swapErr) {
          device.destroy();
          return null;
        }
      }

      return new WebGPUBackend(canvas, adapter, device, context, format, displayP3);
    } catch {
      return null;
    }
  }

  private createIdentity3DLut(): GPUTexture {
    const tex = this.device.createTexture({
      size: [2, 2, 2],
      dimension: '3d',
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const data = new Float32Array(2 * 2 * 2 * 4);
    let p = 0;
    for (let b = 0; b < 2; b++) {
      for (let g = 0; g < 2; g++) {
        for (let r = 0; r < 2; r++) {
          data[p++] = r;
          data[p++] = g;
          data[p++] = b;
          data[p++] = 1;
        }
      }
    }
    this.device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: 2 * 16, rowsPerImage: 2 }, [2, 2, 2]);
    return tex;
  }

  setSourceImage(
    source: TexImageSource | ImageData,
    width: number,
    height: number,
    colorSpace: WorkingColorSpace = 'srgb',
  ): void {
    const sameDims =
      Boolean(this.sourceTex) &&
      this.sourceWidth === width &&
      this.sourceHeight === height &&
      this.sourceColorSpace === colorSpace;

    this.sourceWidth = width;
    this.sourceHeight = height;
    this.sourceColorSpace = colorSpace;

    if (!sameDims && this.capabilities.displayP3Canvas) {
      try {
        this.context.configure({
          device: this.device,
          format: this.canvasFormat,
          alphaMode: 'premultiplied',
          colorSpace: colorSpace === 'display-p3' ? 'display-p3' : 'srgb',
        });
      } catch {
        // keep current configuration
      }
    }

    if (!sameDims) {
      this.sourceTex?.destroy();
      this.sourceTex = this.device.createTexture({
        size: [width, height, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }

    if (!this.sourceTex) return;

    if (source instanceof ImageData) {
      this.device.queue.writeTexture(
        { texture: this.sourceTex },
        source.data,
        { bytesPerRow: width * 4, rowsPerImage: height },
        [width, height, 1],
      );
    } else {
      this.device.queue.copyExternalImageToTexture(
        { source: source as GPUCopyExternalImageSource, flipY: false },
        {
          texture: this.sourceTex,
          colorSpace: colorSpace === 'display-p3' ? 'display-p3' : 'srgb',
        },
        [width, height],
      );
    }
  }

  setLut(lut: ParsedCubeLut | null): void {
    this.activeLut = lut;
    if (lut && lut !== this.uploadedLutRef) {
      this.uploadLut(lut);
    }
  }

  private uploadLut(lut: ParsedCubeLut): void {
    this.lutTex.destroy();
    const s = lut.size;
    this.lutTex = this.device.createTexture({
      size: [s, s, s],
      dimension: '3d',
      format: 'rgba32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const copy = new Float32Array(lut.data);
    this.device.queue.writeTexture(
      { texture: this.lutTex },
      copy,
      { bytesPerRow: s * 16, rowsPerImage: s },
      [s, s, s],
    );
    this.uploadedLutRef = lut;
  }

  private packMainUniforms(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    options: {
      bypassGrade: boolean;
      showClipping: boolean;
      stageMode: 0 | 1;
      outputColorSpace: WorkingColorSpace;
      softProof?: SoftProofMode;
      showGamutWarning?: boolean;
      uncroppedForEditing?: boolean;
      lutOverride?: ParsedCubeLut | null;
    },
  ): { buffer: Float32Array; useLut: boolean } {
    const f = new Float32Array(MAIN_UNIFORM_FLOATS);
    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    const rotatedAspect = dims.rotatedWidth / Math.max(1, dims.rotatedHeight);
    const straightenScale = computeStraightenScale(transform.straighten_deg, rotatedAspect);
    const rotateSteps = ((transform.rotate_deg / 90) % 4 + 4) % 4;
    const crop = options.uncroppedForEditing ? { x: 0, y: 0, width: 1, height: 1 } : transform.crop;

    const hasCurves =
      !isIdentityCurve(adjustments.curves.rgb) ||
      !isIdentityCurve(adjustments.curves.red) ||
      !isIdentityCurve(adjustments.curves.green) ||
      !isIdentityCurve(adjustments.curves.blue);
    if (hasCurves) {
      const curveData = new Float32Array(buildCurveLutRGBA32F(adjustments.curves, CURVE_LUT_SIZE));
      this.device.queue.writeTexture(
        { texture: this.curveTex },
        curveData,
        { bytesPerRow: CURVE_LUT_SIZE * 16 },
        [CURVE_LUT_SIZE, 1, 1],
      );
    }

    const lutToUse = options.lutOverride !== undefined ? options.lutOverride : this.activeLut;
    const useLut =
      Boolean(lutToUse) &&
      Boolean(adjustments.lut) &&
      (adjustments.lut?.strength ?? 0) > 0 &&
      lutToUse?.id === adjustments.lut?.id;
    if (useLut && lutToUse && lutToUse !== this.uploadedLutRef) {
      this.uploadLut(lutToUse);
    }

    let o = 0;
    // tileRect
    f[o++] = tile.u0; f[o++] = tile.v0; f[o++] = tile.uSize; f[o++] = tile.vSize;
    // cropRect
    f[o++] = crop.x; f[o++] = crop.y; f[o++] = crop.width; f[o++] = crop.height;
    // sourceAndOutSize
    f[o++] = this.sourceWidth; f[o++] = this.sourceHeight; f[o++] = tile.fullOutputWidth; f[o++] = tile.fullOutputHeight;
    // geomA
    f[o++] = rotateSteps; f[o++] = transform.flip_h ? 1 : 0; f[o++] = transform.flip_v ? 1 : 0; f[o++] = 0;
    // geomB
    f[o++] = (transform.straighten_deg * Math.PI) / 180; f[o++] = straightenScale; f[o++] = rotatedAspect; f[o++] = options.stageMode;
    // colorMgmt
    f[o++] = colorSpaceToFloat(this.sourceColorSpace);
    f[o++] = colorSpaceToFloat(options.outputColorSpace);
    f[o++] = softProofToFloat(options.softProof);
    f[o++] = options.showGamutWarning ? 1 : 0;
    // lightA
    f[o++] = adjustments.master_strength / 100;
    f[o++] = adjustments.light.exposure_ev;
    f[o++] = adjustments.light.contrast / 100;
    f[o++] = adjustments.light.highlights / 100;
    // lightB
    f[o++] = adjustments.light.shadows / 100;
    f[o++] = adjustments.light.whites / 100;
    f[o++] = adjustments.light.blacks / 100;
    f[o++] = adjustments.light.brilliance / 100;
    // colorA
    f[o++] = adjustments.light.fade / 100;
    f[o++] = adjustments.color.temperature / 100;
    f[o++] = adjustments.color.tint / 100;
    f[o++] = adjustments.color.vibrance / 100;

    let hasHsl = false;
    for (const k of HSL_COLOR_KEYS) {
      const b = adjustments.hsl[k];
      if (Math.abs(b.hue) > 1e-4 || Math.abs(b.saturation) > 1e-4 || Math.abs(b.lightness) > 1e-4) hasHsl = true;
    }
    const cw = adjustments.color_wheels;
    const hasWheels =
      Math.abs(cw.shadows.saturation) > 1e-4 || Math.abs(cw.shadows.luminance) > 1e-4 ||
      Math.abs(cw.midtones.saturation) > 1e-4 || Math.abs(cw.midtones.luminance) > 1e-4 ||
      Math.abs(cw.highlights.saturation) > 1e-4 || Math.abs(cw.highlights.luminance) > 1e-4 ||
      Math.abs(cw.global.saturation) > 1e-4 || Math.abs(cw.global.luminance) > 1e-4;

    // colorB
    f[o++] = adjustments.color.saturation / 100;
    f[o++] = hasHsl ? 1 : 0;
    f[o++] = hasCurves ? 1 : 0;
    f[o++] = hasWheels ? 1 : 0;

    // hsl[8]
    for (const k of HSL_COLOR_KEYS) {
      const b = adjustments.hsl[k];
      f[o++] = b.hue / 100;
      f[o++] = b.saturation / 100;
      f[o++] = b.lightness / 100;
      f[o++] = 0;
    }

    // color wheels
    for (const wk of ['shadows', 'midtones', 'highlights', 'global'] as const) {
      const w = wheelToTintVec4(cw[wk]);
      f[o++] = w[0]; f[o++] = w[1]; f[o++] = w[2]; f[o++] = w[3];
    }

    // wheelMeta
    f[o++] = cw.blending / 100;
    f[o++] = cw.balance / 100;
    f[o++] = useLut ? 1 : 0;
    f[o++] = useLut && lutToUse ? lutToUse.size : 2;
    // lutMeta
    f[o++] = useLut && adjustments.lut ? adjustments.lut.strength / 100 : 0;
    f[o++] = options.bypassGrade ? 1 : 0;
    f[o++] = options.showClipping ? 1 : 0;
    f[o++] = adjustments.details.sharpness / 100;
    // lutDomainMin + vignette
    const dMin = useLut && lutToUse ? lutToUse.domainMin : [0, 0, 0];
    f[o++] = dMin[0]; f[o++] = dMin[1]; f[o++] = dMin[2]; f[o++] = adjustments.details.vignette / 100;
    // lutDomainMax + grain
    const dMax = useLut && lutToUse ? lutToUse.domainMax : [1, 1, 1];
    f[o++] = dMax[0]; f[o++] = dMax[1]; f[o++] = dMax[2]; f[o++] = adjustments.details.grain / 100;
    // extra: (grainSize, inputProfile, filmicShoulder, shadowToe)
    f[o++] = adjustments.details.grain_size / 100;
    f[o++] = inputProfileToShaderIndex(adjustments.input_profile);
    f[o++] = (adjustments.tone?.filmic_shoulder ?? 0) / 100;
    f[o++] = (adjustments.tone?.shadow_toe ?? 0) / 100;

    return { buffer: f, useLut };
  }

  private createUniformBuf(data: Float32Array): GPUBuffer {
    const buf = this.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const copy = new Float32Array(data);
    this.device.queue.writeBuffer(buf, 0, copy);
    return buf;
  }

  private encodeRenderPipeline(
    encoder: GPUCommandEncoder,
    targetView: GPUTextureView,
    targetKind: 'screen' | 'rgba8' | 'float32',
    targetW: number,
    targetH: number,
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    options: {
      bypassGrade: boolean;
      showClipping: boolean;
      outputColorSpace: WorkingColorSpace;
      softProof?: SoftProofMode;
      showGamutWarning?: boolean;
      uncroppedForEditing?: boolean;
      lutOverride?: ParsedCubeLut | null;
      scissorRect?: [number, number, number, number] | null;
      clearTarget?: boolean;
    },
    tempResources: Array<{ destroy: () => void }>,
  ): void {
    if (!this.sourceTex) return;

    const mainPipe =
      targetKind === 'screen'
        ? this.mainPipelineScreen
        : targetKind === 'float32'
          ? this.mainPipelineFloat32
          : this.mainPipelineRgba8;

    const compositePipe =
      targetKind === 'screen'
        ? this.compositePipelineScreen
        : targetKind === 'float32'
          ? this.compositePipelineFloat32
          : this.compositePipelineRgba8;

    const loadOp: GPULoadOp = options.clearTarget ? 'clear' : 'load';

    if (options.bypassGrade || !hasSpatialFilters(adjustments)) {
      const { buffer } = this.packMainUniforms(adjustments, transform, tile, {
        ...options,
        stageMode: 0,
      });
      const uBuf = this.createUniformBuf(buffer);
      tempResources.push(uBuf);

      const bg = this.device.createBindGroup({
        layout: mainPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.sourceTex.createView() },
          { binding: 3, resource: this.curveTex.createView() },
          { binding: 4, resource: this.lutTex.createView() },
        ],
      });

      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: targetView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp, storeOp: 'store' },
        ],
      });
      pass.setPipeline(mainPipe);
      if (options.scissorRect) {
        pass.setScissorRect(
          options.scissorRect[0],
          options.scissorRect[1],
          options.scissorRect[2],
          options.scissorRect[3],
        );
      }
      pass.setBindGroup(0, bg);
      pass.draw(6);
      pass.end();
      return;
    }

    // --- MULTI-PASS SPATIAL CONVOLUTION ON rgba16float INTERMEDIATE TEXTURES ---
    const mkTex16 = (): GPUTexture => {
      const t = this.device.createTexture({
        size: [targetW, targetH, 1],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      tempResources.push(t);
      return t;
    };

    const refScale = Math.max(1.0, Math.max(tile.fullOutputWidth, tile.fullOutputHeight) / 1600.0);

    // Pass 1A: untouched transformed original -> origTex
    const origTex = mkTex16();
    {
      const { buffer } = this.packMainUniforms(adjustments, transform, tile, {
        bypassGrade: true,
        showClipping: false,
        stageMode: 0,
        outputColorSpace: this.sourceColorSpace,
        uncroppedForEditing: options.uncroppedForEditing,
        lutOverride: null,
      });
      const uBuf = this.createUniformBuf(buffer);
      tempResources.push(uBuf);
      const bg = this.device.createBindGroup({
        layout: this.mainPipelineFloat16.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.sourceTex.createView() },
          { binding: 3, resource: this.curveTex.createView() },
          { binding: 4, resource: this.lutTex.createView() },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: origTex.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(this.mainPipelineFloat16);
      pass.setBindGroup(0, bg);
      pass.draw(6);
      pass.end();
    }

    // Pass 1B: point-graded base -> baseTex
    const baseTex = mkTex16();
    {
      const { buffer } = this.packMainUniforms(adjustments, transform, tile, {
        bypassGrade: false,
        showClipping: false,
        stageMode: 1,
        outputColorSpace: this.sourceColorSpace,
        uncroppedForEditing: options.uncroppedForEditing,
        lutOverride: options.lutOverride,
      });
      const uBuf = this.createUniformBuf(buffer);
      tempResources.push(uBuf);
      const bg = this.device.createBindGroup({
        layout: this.mainPipelineFloat16.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.sourceTex.createView() },
          { binding: 3, resource: this.curveTex.createView() },
          { binding: 4, resource: this.lutTex.createView() },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: baseTex.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(this.mainPipelineFloat16);
      pass.setBindGroup(0, bg);
      pass.draw(6);
      pass.end();
    }

    // Pass 2A: Bilateral Luminance & Chrominance Denoise (optional)
    let activeBase = baseTex;
    const colorDenoiseVal = adjustments.details.color_denoise ?? 0;
    if (adjustments.details.denoise > 0 || colorDenoiseVal > 0) {
      const denoiseTex = mkTex16();
      const uBuf = this.createUniformBuf(
        new Float32Array([
          (1.2 * refScale) / Math.max(1, targetW),
          (1.2 * refScale) / Math.max(1, targetH),
          adjustments.details.denoise / 100,
          colorDenoiseVal / 100,
        ]),
      );
      tempResources.push(uBuf);
      const bg = this.device.createBindGroup({
        layout: this.denoisePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: activeBase.createView() },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: denoiseTex.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(this.denoisePipeline);
      pass.setBindGroup(0, bg);
      pass.draw(6);
      pass.end();
      activeBase = denoiseTex;
    }

    // Pass 2B: Separable Gaussian Blurs (Fine, Wide & Optical Bloom)
    const localContrastVal = adjustments.tone?.local_contrast ?? 0;
    const antiOversharpenVal = adjustments.details.anti_oversharpen ?? 0;
    const bloomVal = adjustments.details.bloom ?? 0;
    const needBlur =
      Math.abs(adjustments.details.texture) > 1e-4 ||
      Math.abs(adjustments.details.clarity) > 1e-4 ||
      Math.abs(localContrastVal) > 1e-4 ||
      antiOversharpenVal > 1e-4;
    let fineTex = activeBase;
    let wideTex = activeBase;
    let bloomTex = activeBase;

    const runBlur = (
      src: GPUTexture,
      tempTex: GPUTexture,
      dst: GPUTexture,
      radius: number,
      extractBright = false,
    ) => {
      const uH = this.createUniformBuf(
        new Float32Array([radius / Math.max(1, targetW), 0, extractBright ? 1 : 0, 0]),
      );
      const uV = this.createUniformBuf(new Float32Array([0, radius / Math.max(1, targetH), 0, 0]));
      tempResources.push(uH, uV);

      const bgH = this.device.createBindGroup({
        layout: this.blurPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uH } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: src.createView() },
        ],
      });
      const passH = encoder.beginRenderPass({
        colorAttachments: [{ view: tempTex.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      passH.setPipeline(this.blurPipeline);
      passH.setBindGroup(0, bgH);
      passH.draw(6);
      passH.end();

      const bgV = this.device.createBindGroup({
        layout: this.blurPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uV } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: tempTex.createView() },
        ],
      });
      const passV = encoder.beginRenderPass({
        colorAttachments: [{ view: dst.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      passV.setPipeline(this.blurPipeline);
      passV.setBindGroup(0, bgV);
      passV.draw(6);
      passV.end();
    };

    if (needBlur || bloomVal > 1e-4) {
      const tempTex = mkTex16();
      if (needBlur) {
        fineTex = mkTex16();
        wideTex = mkTex16();
        runBlur(activeBase, tempTex, fineTex, 1.0 * refScale, false);
        runBlur(fineTex, tempTex, wideTex, 3.0 * refScale, false);
      }
      if (bloomVal > 1e-4) {
        const bloomMid = mkTex16();
        bloomTex = mkTex16();
        runBlur(activeBase, tempTex, bloomMid, 4.5 * refScale, true);
        runBlur(bloomMid, tempTex, bloomTex, 8.5 * refScale, false);
      }
    }

    // Pass 3: Spatial Composite
    const compUniforms = new Float32Array([
      tile.u0, tile.v0, tile.uSize, tile.vSize,
      targetW, targetH, tile.fullOutputWidth, tile.fullOutputHeight,
      adjustments.details.clarity / 100, adjustments.details.texture / 100, adjustments.details.dehaze / 100, refScale,
      adjustments.details.sharpness / 100, adjustments.details.vignette / 100, adjustments.details.grain / 100, adjustments.details.grain_size / 100,
      colorSpaceToFloat(this.sourceColorSpace), colorSpaceToFloat(options.outputColorSpace), softProofToFloat(options.softProof), options.showGamutWarning ? 1 : 0,
      adjustments.master_strength / 100, options.showClipping ? 1 : 0, localContrastVal / 100, antiOversharpenVal / 100,
      bloomVal / 100, 0, 0, 0,
    ]);
    const uComp = this.createUniformBuf(compUniforms);
    tempResources.push(uComp);

    const bgComp = this.device.createBindGroup({
      layout: compositePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uComp } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: origTex.createView() },
        { binding: 3, resource: activeBase.createView() },
        { binding: 4, resource: fineTex.createView() },
        { binding: 5, resource: wideTex.createView() },
        { binding: 6, resource: bloomTex.createView() },
      ],
    });

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: targetView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp, storeOp: 'store' },
      ],
    });
    pass.setPipeline(compositePipe);
    if (options.scissorRect) {
      pass.setScissorRect(
        options.scissorRect[0],
        options.scissorRect[1],
        options.scissorRect[2],
        options.scissorRect[3],
      );
    }
    pass.setBindGroup(0, bgComp);
    pass.draw(6);
    pass.end();
  }

  renderPreview(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    options: PreviewRenderOptions = {},
  ): void {
    if (this.disposed || !this.sourceTex || this.sourceWidth <= 0) return;
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (width <= 0 || height <= 0) return;

    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    const fullW = options.uncroppedForEditing ? dims.rotatedWidth : dims.outputWidth;
    const fullH = options.uncroppedForEditing ? dims.rotatedHeight : dims.outputHeight;
    const fullTile: TileRegion = {
      u0: 0,
      v0: 0,
      uSize: 1,
      vSize: 1,
      pixelWidth: width,
      pixelHeight: height,
      fullOutputWidth: fullW,
      fullOutputHeight: fullH,
    };

    const displaySpace: WorkingColorSpace =
      this.sourceColorSpace === 'display-p3' && this.capabilities.displayP3Canvas ? 'display-p3' : 'srgb';
    const targetView = this.context.getCurrentTexture().createView();
    const encoder = this.device.createCommandEncoder();
    const temps: Array<{ destroy: () => void }> = [];

    const compareMode = options.compareMode ?? 'none';
    const splitPos = Math.min(1, Math.max(0, options.splitPosition ?? 0.5));
    const showClipping = Boolean(options.showClipping);
    const softProof = options.softProof ?? 'off';
    const showGamutWarning = Boolean(options.showGamutWarning);

    if (compareMode === 'original') {
      this.encodeRenderPipeline(
        encoder,
        targetView,
        'screen',
        width,
        height,
        adjustments,
        transform,
        fullTile,
        {
          bypassGrade: true,
          showClipping: false,
          outputColorSpace: displaySpace,
          uncroppedForEditing: options.uncroppedForEditing,
          clearTarget: true,
        },
        temps,
      );
    } else if (compareMode === 'split_original' || compareMode === 'split_ab') {
      const splitPx = Math.round(width * splitPos);
      if (splitPx > 0) {
        this.encodeRenderPipeline(
          encoder,
          targetView,
          'screen',
          width,
          height,
          compareMode === 'split_ab' && options.compareAdjustments ? options.compareAdjustments : adjustments,
          transform,
          fullTile,
          {
            bypassGrade: compareMode === 'split_original' || !options.compareAdjustments,
            showClipping: compareMode === 'split_ab' ? showClipping : false,
            outputColorSpace: displaySpace,
            softProof: compareMode === 'split_ab' ? softProof : 'off',
            showGamutWarning: compareMode === 'split_ab' ? showGamutWarning : false,
            uncroppedForEditing: options.uncroppedForEditing,
            lutOverride: compareMode === 'split_ab' ? options.compareLut ?? null : null,
            scissorRect: [0, 0, splitPx, height],
            clearTarget: true,
          },
          temps,
        );
      }
      const rightW = width - splitPx;
      if (rightW > 0) {
        this.encodeRenderPipeline(
          encoder,
          targetView,
          'screen',
          width,
          height,
          adjustments,
          transform,
          fullTile,
          {
            bypassGrade: false,
            showClipping,
            outputColorSpace: displaySpace,
            softProof,
            showGamutWarning,
            uncroppedForEditing: options.uncroppedForEditing,
            scissorRect: [splitPx, 0, rightW, height],
            clearTarget: splitPx <= 0,
          },
          temps,
        );
      }
    } else {
      this.encodeRenderPipeline(
        encoder,
        targetView,
        'screen',
        width,
        height,
        adjustments,
        transform,
        fullTile,
        {
          bypassGrade: false,
          showClipping,
          outputColorSpace: displaySpace,
          softProof,
          showGamutWarning,
          uncroppedForEditing: options.uncroppedForEditing,
          clearTarget: true,
        },
        temps,
      );
    }

    this.device.queue.submit([encoder.finish()]);
    void this.device.queue.onSubmittedWorkDone().then(() => {
      for (const r of temps) r.destroy();
    });
  }

  async renderToPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
    outputColorSpace?: WorkingColorSpace,
  ): Promise<Uint8ClampedArray> {
    const w = Math.max(1, Math.round(tile.pixelWidth));
    const h = Math.max(1, Math.round(tile.pixelHeight));
    const bytesPerRow = align256(w * 4);

    const outTex = this.device.createTexture({
      size: [w, h, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const staging = this.device.createBuffer({
      size: bytesPerRow * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const temps: Array<{ destroy: () => void }> = [];

    const encoder = this.device.createCommandEncoder();
    this.encodeRenderPipeline(
      encoder,
      outTex.createView(),
      'rgba8',
      w,
      h,
      adjustments,
      transform,
      tile,
      {
        bypassGrade: false,
        showClipping: false,
        outputColorSpace: outputColorSpace ?? this.sourceColorSpace,
        lutOverride,
        clearTarget: true,
      },
      temps,
    );
    encoder.copyTextureToBuffer({ texture: outTex }, { buffer: staging, bytesPerRow, rowsPerImage: h }, [w, h, 1]);
    this.device.queue.submit([encoder.finish()]);

    await staging.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(staging.getMappedRange());
    const result = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      result.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + w * 4), y * w * 4);
    }
    staging.unmap();
    staging.destroy();
    outTex.destroy();
    for (const r of temps) r.destroy();
    return result;
  }

  async renderToFloatPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
    outputColorSpace?: WorkingColorSpace,
  ): Promise<Float32Array> {
    const w = Math.max(1, Math.round(tile.pixelWidth));
    const h = Math.max(1, Math.round(tile.pixelHeight));
    const bytesPerRow = align256(w * 16);

    const outTex = this.device.createTexture({
      size: [w, h, 1],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const staging = this.device.createBuffer({
      size: bytesPerRow * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const temps: Array<{ destroy: () => void }> = [];

    const encoder = this.device.createCommandEncoder();
    this.encodeRenderPipeline(
      encoder,
      outTex.createView(),
      'float32',
      w,
      h,
      adjustments,
      transform,
      tile,
      {
        bypassGrade: false,
        showClipping: false,
        outputColorSpace: outputColorSpace ?? this.sourceColorSpace,
        lutOverride,
        clearTarget: true,
      },
      temps,
    );
    encoder.copyTextureToBuffer({ texture: outTex }, { buffer: staging, bytesPerRow, rowsPerImage: h }, [w, h, 1]);
    this.device.queue.submit([encoder.finish()]);

    await staging.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(staging.getMappedRange());
    const result = new Float32Array(w * h * 4);
    const floatsPerPaddedRow = bytesPerRow / 4;
    const mappedFloat = new Float32Array(mapped.buffer, mapped.byteOffset, floatsPerPaddedRow * h);
    for (let y = 0; y < h; y++) {
      result.set(mappedFloat.subarray(y * floatsPerPaddedRow, y * floatsPerPaddedRow + w * 4), y * w * 4);
    }
    staging.unmap();
    staging.destroy();
    outTex.destroy();
    for (const r of temps) r.destroy();
    return result;
  }

  async sampleSourcePixel(
    normX: number,
    normY: number,
    transform: TransformAdjustments,
  ): Promise<[number, number, number] | null> {
    if (this.sourceWidth <= 0 || this.sourceHeight <= 0) return null;
    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    const patchSize = 5;
    const uStep = 1 / Math.max(1, dims.outputWidth);
    const vStep = 1 / Math.max(1, dims.outputHeight);
    const rgba = await this.renderToPixels(
      { ...createDefaultAdjustments(), master_strength: 0 },
      transform,
      {
        u0: Math.max(0, Math.min(1 - uStep * patchSize, normX - uStep * 2)),
        v0: Math.max(0, Math.min(1 - vStep * patchSize, normY - vStep * 2)),
        uSize: uStep * patchSize,
        vSize: vStep * patchSize,
        pixelWidth: patchSize,
        pixelHeight: patchSize,
        fullOutputWidth: dims.outputWidth,
        fullOutputHeight: dims.outputHeight,
      },
    );
    let sr = 0, sg = 0, sb = 0;
    const count = patchSize * patchSize;
    for (let i = 0; i < count; i++) {
      sr += rgba[i * 4];
      sg += rgba[i * 4 + 1];
      sb += rgba[i * 4 + 2];
    }
    return [sr / (count * 255), sg / (count * 255), sb / (count * 255)];
  }

  async computeHistogram(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
  ): Promise<HistogramData> {
    const sampleEdge = 192;
    const dims = computeTransformedDimensions(this.sourceWidth || 1, this.sourceHeight || 1, transform);
    const aspect = dims.outputWidth / Math.max(1, dims.outputHeight);
    const w = aspect >= 1 ? sampleEdge : Math.max(32, Math.round(sampleEdge * aspect));
    const h = aspect >= 1 ? Math.max(32, Math.round(sampleEdge / aspect)) : sampleEdge;

    const rgba = await this.renderToPixels(adjustments, transform, {
      u0: 0,
      v0: 0,
      uSize: 1,
      vSize: 1,
      pixelWidth: w,
      pixelHeight: h,
      fullOutputWidth: dims.outputWidth,
      fullOutputHeight: dims.outputHeight,
    });
    return computeHistogramFromRgba(rgba, w * h);
  }

  onContextLost(handler: () => void): () => void {
    this.lostHandlers.add(handler);
    return () => this.lostHandlers.delete(handler);
  }

  onContextRestored(handler: () => void): () => void {
    this.restoredHandlers.add(handler);
    return () => this.restoredHandlers.delete(handler);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sourceTex?.destroy();
    this.curveTex.destroy();
    this.lutTex.destroy();
    this.device.destroy();
    this.lostHandlers.clear();
    this.restoredHandlers.clear();
  }
}
