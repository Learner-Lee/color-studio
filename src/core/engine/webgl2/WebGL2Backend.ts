import {
  ColorWheelValue,
  GradingAdjustments,
  HSL_COLOR_KEYS,
  TransformAdjustments,
} from '../../cgp/types';
import { isIdentityCurve } from '../../cgp/defaults';
import { buildCurveLutRGBA32F, CURVE_LUT_SIZE } from '../../color/spline';
import { ParsedCubeLut } from '../../color/cubeLut';
import { computeStraightenScale, computeTransformedDimensions } from '../../color/colorMath';
import { computeHistogramFromRgba } from '../HistogramEngine';
import {
  EngineCapabilities,
  HistogramData,
  PreviewRenderOptions,
  RenderBackend,
  TileRegion,
} from '../RenderBackend';
import { FRAGMENT_SHADER_SRC, VERTEX_SHADER_SRC } from './shaders';

function wheelToTintVec4(wheel: ColorWheelValue): [number, number, number, number] {
  const sat = Math.max(0, Math.min(1, wheel.saturation / 100));
  const rad = (wheel.hue * Math.PI) / 180;
  // Convert hue angle to zero-mean RGB chromatic tint vector
  const r = Math.cos(rad);
  const g = Math.cos(rad - (2 * Math.PI) / 3);
  const b = Math.cos(rad + (2 * Math.PI) / 3);
  const mean = (r + g + b) / 3;
  return [
    (r - mean) * sat,
    (g - mean) * sat,
    (b - mean) * sat,
    wheel.luminance / 100,
  ];
}

function detectMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
}

export function probeEngineCapabilities(): EngineCapabilities {
  const isMobile = detectMobile();
  const webgpuAvailable = typeof navigator !== 'undefined' && 'gpu' in navigator;

  if (typeof document === 'undefined') {
    return {
      backend: 'unavailable',
      rendererName: 'headless',
      maxTextureSize: 4096,
      floatTextures: false,
      halfFloatColorBuffer: false,
      displayP3Canvas: false,
      webgpuAvailable,
      recommendedProxyMaxEdge: isMobile ? 1600 : 2048,
      recommendedTileSize: isMobile ? 1024 : 2048,
      isMobile,
    };
  }

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    return {
      backend: 'unavailable',
      rendererName: 'none',
      maxTextureSize: 0,
      floatTextures: false,
      halfFloatColorBuffer: false,
      displayP3Canvas: false,
      webgpuAvailable,
      recommendedProxyMaxEdge: isMobile ? 1600 : 2048,
      recommendedTileSize: isMobile ? 1024 : 2048,
      isMobile,
    };
  }

  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = debugExt
    ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
    : String(gl.getParameter(gl.RENDERER));
  const halfFloatColorBuffer = Boolean(
    gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'),
  );
  const floatTextures = true; // RGBA32F with texelFetch is core in WebGL 2.0

  let displayP3Canvas = false;
  try {
    if ('drawingBufferColorSpace' in gl) {
      gl.drawingBufferColorSpace = 'display-p3';
      displayP3Canvas = gl.drawingBufferColorSpace === 'display-p3';
    }
  } catch {
    displayP3Canvas = false;
  }

  const loseExt = gl.getExtension('WEBGL_lose_context');
  loseExt?.loseContext();

  return {
    backend: 'webgl2',
    rendererName,
    maxTextureSize,
    floatTextures,
    halfFloatColorBuffer,
    displayP3Canvas,
    webgpuAvailable,
    recommendedProxyMaxEdge: isMobile ? Math.min(1600, maxTextureSize) : Math.min(2400, maxTextureSize),
    recommendedTileSize: isMobile ? Math.min(1024, maxTextureSize) : Math.min(2048, maxTextureSize),
    isMobile,
  };
}

interface UniformLocations {
  uFlipOutputY: WebGLUniformLocation | null;
  uTileRect: WebGLUniformLocation | null;
  uSourceTex: WebGLUniformLocation | null;
  uCurveTex: WebGLUniformLocation | null;
  uLutTex: WebGLUniformLocation | null;
  uSourceSize: WebGLUniformLocation | null;
  uFullOutputSize: WebGLUniformLocation | null;
  uCropRect: WebGLUniformLocation | null;
  uRotateSteps: WebGLUniformLocation | null;
  uFlip: WebGLUniformLocation | null;
  uStraightenRad: WebGLUniformLocation | null;
  uStraightenScale: WebGLUniformLocation | null;
  uRotatedAspect: WebGLUniformLocation | null;
  uMasterStrength: WebGLUniformLocation | null;
  uExposureEv: WebGLUniformLocation | null;
  uContrast: WebGLUniformLocation | null;
  uHighlights: WebGLUniformLocation | null;
  uShadows: WebGLUniformLocation | null;
  uWhites: WebGLUniformLocation | null;
  uBlacks: WebGLUniformLocation | null;
  uBrilliance: WebGLUniformLocation | null;
  uFade: WebGLUniformLocation | null;
  uTemperature: WebGLUniformLocation | null;
  uTint: WebGLUniformLocation | null;
  uVibrance: WebGLUniformLocation | null;
  uSaturation: WebGLUniformLocation | null;
  uHasHsl: WebGLUniformLocation | null;
  uHsl: WebGLUniformLocation | null;
  uHasCurves: WebGLUniformLocation | null;
  uHasWheels: WebGLUniformLocation | null;
  uWheelShadows: WebGLUniformLocation | null;
  uWheelMidtones: WebGLUniformLocation | null;
  uWheelHighlights: WebGLUniformLocation | null;
  uWheelGlobal: WebGLUniformLocation | null;
  uWheelBlending: WebGLUniformLocation | null;
  uWheelBalance: WebGLUniformLocation | null;
  uHasLut: WebGLUniformLocation | null;
  uLutSize: WebGLUniformLocation | null;
  uLutStrength: WebGLUniformLocation | null;
  uLutDomainMin: WebGLUniformLocation | null;
  uLutDomainMax: WebGLUniformLocation | null;
  uSharpness: WebGLUniformLocation | null;
  uVignette: WebGLUniformLocation | null;
  uGrain: WebGLUniformLocation | null;
  uGrainSize: WebGLUniformLocation | null;
  uBypassGrade: WebGLUniformLocation | null;
  uShowClipping: WebGLUniformLocation | null;
}

export class WebGL2Backend implements RenderBackend {
  readonly kind = 'webgl2' as const;
  readonly capabilities: EngineCapabilities;

  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private uniforms: UniformLocations | null = null;

  private sourceTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private lutFallbackTex: WebGLTexture | null = null;

  // Offscreen FBO for readPixels (histogram, sampling, tiled export)
  private readFbo: WebGLFramebuffer | null = null;
  private readFboTex: WebGLTexture | null = null;
  private readFboWidth = 0;
  private readFboHeight = 0;

  // Cached inputs for automatic webglcontextlost recovery
  private cachedSource: TexImageSource | ImageData | null = null;
  private sourceWidth = 0;
  private sourceHeight = 0;
  private sourceColorSpace: 'srgb' | 'display-p3' = 'srgb';
  private activeLut: ParsedCubeLut | null = null;
  private uploadedLutRef: ParsedCubeLut | null = null;

  private lostHandlers = new Set<() => void>();
  private restoredHandlers = new Set<() => void>();
  private disposed = false;

  private readonly handleLostBound: (e: Event) => void;
  private readonly handleRestoredBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('当前浏览器不支持 WebGL 2.0，无法初始化 GPU 调色引擎。');
    }

    this.gl = gl;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debugExt
      ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const halfFloatColorBuffer = Boolean(
      gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'),
    );
    const isMobile = detectMobile();

    let displayP3Canvas = false;
    try {
      if ('drawingBufferColorSpace' in gl) {
        gl.drawingBufferColorSpace = 'display-p3';
        displayP3Canvas = gl.drawingBufferColorSpace === 'display-p3';
        gl.drawingBufferColorSpace = 'srgb';
      }
    } catch {
      displayP3Canvas = false;
    }

    this.capabilities = {
      backend: 'webgl2',
      rendererName,
      maxTextureSize: maxTex,
      floatTextures: true,
      halfFloatColorBuffer,
      displayP3Canvas,
      webgpuAvailable: typeof navigator !== 'undefined' && 'gpu' in navigator,
      recommendedProxyMaxEdge: isMobile ? Math.min(1600, maxTex) : Math.min(2400, maxTex),
      recommendedTileSize: isMobile ? Math.min(1024, maxTex) : Math.min(2048, maxTex),
      isMobile,
    };

    this.initGpuResources();

    this.handleLostBound = (e: Event) => {
      e.preventDefault();
      this.lostHandlers.forEach((fn) => fn());
    };
    this.handleRestoredBound = () => {
      if (this.disposed) return;
      this.uploadedLutRef = null;
      this.readFboWidth = 0;
      this.readFboHeight = 0;
      this.initGpuResources();
      if (this.cachedSource && this.sourceWidth > 0 && this.sourceHeight > 0) {
        this.setSourceImage(this.cachedSource, this.sourceWidth, this.sourceHeight, this.sourceColorSpace);
      }
      if (this.activeLut) {
        this.uploadLutTexture(this.activeLut);
      }
      this.restoredHandlers.forEach((fn) => fn());
    };

    canvas.addEventListener('webglcontextlost', this.handleLostBound, false);
    canvas.addEventListener('webglcontextrestored', this.handleRestoredBound, false);
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to create WebGL2 shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(`WebGL2 Shader Compile Error:\n${log}`);
    }
    return shader;
  }

  private initGpuResources(): void {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);

    const program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL2 program');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) || 'Unknown program link error';
      gl.deleteProgram(program);
      throw new Error(`WebGL2 Program Link Error:\n${log}`);
    }

    this.program = program;
    this.uniforms = {
      uFlipOutputY: gl.getUniformLocation(program, 'uFlipOutputY'),
      uTileRect: gl.getUniformLocation(program, 'uTileRect'),
      uSourceTex: gl.getUniformLocation(program, 'uSourceTex'),
      uCurveTex: gl.getUniformLocation(program, 'uCurveTex'),
      uLutTex: gl.getUniformLocation(program, 'uLutTex'),
      uSourceSize: gl.getUniformLocation(program, 'uSourceSize'),
      uFullOutputSize: gl.getUniformLocation(program, 'uFullOutputSize'),
      uCropRect: gl.getUniformLocation(program, 'uCropRect'),
      uRotateSteps: gl.getUniformLocation(program, 'uRotateSteps'),
      uFlip: gl.getUniformLocation(program, 'uFlip'),
      uStraightenRad: gl.getUniformLocation(program, 'uStraightenRad'),
      uStraightenScale: gl.getUniformLocation(program, 'uStraightenScale'),
      uRotatedAspect: gl.getUniformLocation(program, 'uRotatedAspect'),
      uMasterStrength: gl.getUniformLocation(program, 'uMasterStrength'),
      uExposureEv: gl.getUniformLocation(program, 'uExposureEv'),
      uContrast: gl.getUniformLocation(program, 'uContrast'),
      uHighlights: gl.getUniformLocation(program, 'uHighlights'),
      uShadows: gl.getUniformLocation(program, 'uShadows'),
      uWhites: gl.getUniformLocation(program, 'uWhites'),
      uBlacks: gl.getUniformLocation(program, 'uBlacks'),
      uBrilliance: gl.getUniformLocation(program, 'uBrilliance'),
      uFade: gl.getUniformLocation(program, 'uFade'),
      uTemperature: gl.getUniformLocation(program, 'uTemperature'),
      uTint: gl.getUniformLocation(program, 'uTint'),
      uVibrance: gl.getUniformLocation(program, 'uVibrance'),
      uSaturation: gl.getUniformLocation(program, 'uSaturation'),
      uHasHsl: gl.getUniformLocation(program, 'uHasHsl'),
      uHsl: gl.getUniformLocation(program, 'uHsl'),
      uHasCurves: gl.getUniformLocation(program, 'uHasCurves'),
      uHasWheels: gl.getUniformLocation(program, 'uHasWheels'),
      uWheelShadows: gl.getUniformLocation(program, 'uWheelShadows'),
      uWheelMidtones: gl.getUniformLocation(program, 'uWheelMidtones'),
      uWheelHighlights: gl.getUniformLocation(program, 'uWheelHighlights'),
      uWheelGlobal: gl.getUniformLocation(program, 'uWheelGlobal'),
      uWheelBlending: gl.getUniformLocation(program, 'uWheelBlending'),
      uWheelBalance: gl.getUniformLocation(program, 'uWheelBalance'),
      uHasLut: gl.getUniformLocation(program, 'uHasLut'),
      uLutSize: gl.getUniformLocation(program, 'uLutSize'),
      uLutStrength: gl.getUniformLocation(program, 'uLutStrength'),
      uLutDomainMin: gl.getUniformLocation(program, 'uLutDomainMin'),
      uLutDomainMax: gl.getUniformLocation(program, 'uLutDomainMax'),
      uSharpness: gl.getUniformLocation(program, 'uSharpness'),
      uVignette: gl.getUniformLocation(program, 'uVignette'),
      uGrain: gl.getUniformLocation(program, 'uGrain'),
      uGrainSize: gl.getUniformLocation(program, 'uGrainSize'),
      uBypassGrade: gl.getUniformLocation(program, 'uBypassGrade'),
      uShowClipping: gl.getUniformLocation(program, 'uShowClipping'),
    };

    // Full-screen quad VAO
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const aPosLoc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPosLoc);
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.vao = vao;
    this.vbo = vbo;

    // Curve texture (256x1 RGBA32F, NEAREST because shader uses texelFetch + manual lerp)
    const curveTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, curveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const identityCurve = new Float32Array(CURVE_LUT_SIZE * 4);
    for (let i = 0; i < CURVE_LUT_SIZE; i++) {
      const x = i / (CURVE_LUT_SIZE - 1);
      identityCurve[i * 4] = x;
      identityCurve[i * 4 + 1] = x;
      identityCurve[i * 4 + 2] = x;
      identityCurve[i * 4 + 3] = x;
    }
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      CURVE_LUT_SIZE,
      1,
      0,
      gl.RGBA,
      gl.FLOAT,
      identityCurve,
    );
    this.curveTex = curveTex;

    // 2x2x2 fallback identity 3D LUT texture so sampler3D is always complete
    const lutFallback = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, lutFallback);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    const id3d = new Float32Array(2 * 2 * 2 * 4);
    let p = 0;
    for (let b = 0; b < 2; b++) {
      for (let g = 0; g < 2; g++) {
        for (let r = 0; r < 2; r++) {
          id3d[p++] = r;
          id3d[p++] = g;
          id3d[p++] = b;
          id3d[p++] = 1;
        }
      }
    }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, 2, 2, 2, 0, gl.RGBA, gl.FLOAT, id3d);
    this.lutFallbackTex = lutFallback;
    gl.bindTexture(gl.TEXTURE_3D, null);
  }

  setSourceImage(
    source: TexImageSource | ImageData,
    width: number,
    height: number,
    colorSpace: 'srgb' | 'display-p3' = 'srgb',
  ): void {
    const gl = this.gl;
    this.cachedSource = source;
    this.sourceWidth = width;
    this.sourceHeight = height;
    this.sourceColorSpace = colorSpace;

    if (this.capabilities.displayP3Canvas) {
      try {
        gl.drawingBufferColorSpace = colorSpace;
      } catch {
        // fallback silently to srgb
      }
    }

    if (!this.sourceTex) {
      this.sourceTex = gl.createTexture();
    }

    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (source instanceof ImageData) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        source.width,
        source.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        source.data,
      );
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }

    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  setLut(lut: ParsedCubeLut | null): void {
    this.activeLut = lut;
    if (lut && lut !== this.uploadedLutRef) {
      this.uploadLutTexture(lut);
    }
  }

  private uploadLutTexture(lut: ParsedCubeLut): void {
    const gl = this.gl;
    if (!this.lutTex) {
      this.lutTex = gl.createTexture();
    }
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA32F,
      lut.size,
      lut.size,
      lut.size,
      0,
      gl.RGBA,
      gl.FLOAT,
      lut.data,
    );
    gl.bindTexture(gl.TEXTURE_3D, null);
    this.uploadedLutRef = lut;
  }

  private bindAndDraw(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    options: {
      flipOutputY: boolean;
      bypassGrade: boolean;
      showClipping: boolean;
      uncroppedForEditing?: boolean;
      lutOverride?: ParsedCubeLut | null;
    },
  ): void {
    const gl = this.gl;
    if (!this.program || !this.uniforms || !this.sourceTex || this.sourceWidth <= 0) return;

    const u = this.uniforms;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    // Texture unit 0: source image
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(u.uSourceTex, 0);

    // Texture unit 1: 1D curves LUT
    const hasCurves =
      !isIdentityCurve(adjustments.curves.rgb) ||
      !isIdentityCurve(adjustments.curves.red) ||
      !isIdentityCurve(adjustments.curves.green) ||
      !isIdentityCurve(adjustments.curves.blue);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    if (hasCurves) {
      const curveData = buildCurveLutRGBA32F(adjustments.curves, CURVE_LUT_SIZE);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CURVE_LUT_SIZE, 1, gl.RGBA, gl.FLOAT, curveData);
    }
    gl.uniform1i(u.uCurveTex, 1);

    // Texture unit 2: 3D LUT
    const lutToUse = options.lutOverride !== undefined ? options.lutOverride : this.activeLut;
    const useLut =
      Boolean(lutToUse) &&
      Boolean(adjustments.lut) &&
      (adjustments.lut?.strength ?? 0) > 0 &&
      lutToUse?.id === adjustments.lut?.id;

    if (useLut && lutToUse && lutToUse !== this.uploadedLutRef) {
      this.uploadLutTexture(lutToUse);
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, useLut && this.lutTex ? this.lutTex : this.lutFallbackTex);
    gl.uniform1i(u.uLutTex, 2);

    // Geometry uniforms
    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    const rotatedAspect = dims.rotatedWidth / Math.max(1, dims.rotatedHeight);
    const straightenScale = computeStraightenScale(transform.straighten_deg, rotatedAspect);
    const rotateSteps = ((transform.rotate_deg / 90) % 4 + 4) % 4;

    const cropRect = options.uncroppedForEditing
      ? { x: 0, y: 0, width: 1, height: 1 }
      : transform.crop;

    gl.uniform1f(u.uFlipOutputY, options.flipOutputY ? 1.0 : 0.0);
    gl.uniform4f(u.uTileRect, tile.u0, tile.v0, tile.uSize, tile.vSize);
    gl.uniform2f(u.uSourceSize, this.sourceWidth, this.sourceHeight);
    gl.uniform2f(u.uFullOutputSize, tile.fullOutputWidth, tile.fullOutputHeight);
    gl.uniform4f(u.uCropRect, cropRect.x, cropRect.y, cropRect.width, cropRect.height);
    gl.uniform1i(u.uRotateSteps, rotateSteps);
    gl.uniform2f(u.uFlip, transform.flip_h ? 1.0 : 0.0, transform.flip_v ? 1.0 : 0.0);
    gl.uniform1f(u.uStraightenRad, (transform.straighten_deg * Math.PI) / 180);
    gl.uniform1f(u.uStraightenScale, straightenScale);
    gl.uniform1f(u.uRotatedAspect, rotatedAspect);

    // Light uniforms
    gl.uniform1f(u.uMasterStrength, adjustments.master_strength / 100);
    gl.uniform1f(u.uExposureEv, adjustments.light.exposure_ev);
    gl.uniform1f(u.uContrast, adjustments.light.contrast / 100);
    gl.uniform1f(u.uHighlights, adjustments.light.highlights / 100);
    gl.uniform1f(u.uShadows, adjustments.light.shadows / 100);
    gl.uniform1f(u.uWhites, adjustments.light.whites / 100);
    gl.uniform1f(u.uBlacks, adjustments.light.blacks / 100);
    gl.uniform1f(u.uBrilliance, adjustments.light.brilliance / 100);
    gl.uniform1f(u.uFade, adjustments.light.fade / 100);

    // Color uniforms
    gl.uniform1f(u.uTemperature, adjustments.color.temperature / 100);
    gl.uniform1f(u.uTint, adjustments.color.tint / 100);
    gl.uniform1f(u.uVibrance, adjustments.color.vibrance / 100);
    gl.uniform1f(u.uSaturation, adjustments.color.saturation / 100);

    // 8-band HSL uniforms
    const hslVecs = new Float32Array(24);
    let hasHsl = false;
    HSL_COLOR_KEYS.forEach((key, idx) => {
      const band = adjustments.hsl[key];
      const h = band.hue / 100;
      const s = band.saturation / 100;
      const l = band.lightness / 100;
      if (Math.abs(h) > 1e-4 || Math.abs(s) > 1e-4 || Math.abs(l) > 1e-4) hasHsl = true;
      hslVecs[idx * 3] = h;
      hslVecs[idx * 3 + 1] = s;
      hslVecs[idx * 3 + 2] = l;
    });
    gl.uniform1f(u.uHasHsl, hasHsl ? 1.0 : 0.0);
    gl.uniform3fv(u.uHsl, hslVecs);

    // Curves uniform
    gl.uniform1f(u.uHasCurves, hasCurves ? 1.0 : 0.0);

    // Color Wheels uniforms
    const cw = adjustments.color_wheels;
    const hasWheels =
      Math.abs(cw.shadows.saturation) > 1e-4 ||
      Math.abs(cw.shadows.luminance) > 1e-4 ||
      Math.abs(cw.midtones.saturation) > 1e-4 ||
      Math.abs(cw.midtones.luminance) > 1e-4 ||
      Math.abs(cw.highlights.saturation) > 1e-4 ||
      Math.abs(cw.highlights.luminance) > 1e-4 ||
      Math.abs(cw.global.saturation) > 1e-4 ||
      Math.abs(cw.global.luminance) > 1e-4;
    gl.uniform1f(u.uHasWheels, hasWheels ? 1.0 : 0.0);
    const ws = wheelToTintVec4(cw.shadows);
    const wm = wheelToTintVec4(cw.midtones);
    const wh = wheelToTintVec4(cw.highlights);
    const wg = wheelToTintVec4(cw.global);
    gl.uniform4f(u.uWheelShadows, ws[0], ws[1], ws[2], ws[3]);
    gl.uniform4f(u.uWheelMidtones, wm[0], wm[1], wm[2], wm[3]);
    gl.uniform4f(u.uWheelHighlights, wh[0], wh[1], wh[2], wh[3]);
    gl.uniform4f(u.uWheelGlobal, wg[0], wg[1], wg[2], wg[3]);
    gl.uniform1f(u.uWheelBlending, cw.blending / 100);
    gl.uniform1f(u.uWheelBalance, cw.balance / 100);

    // 3D LUT uniforms
    gl.uniform1f(u.uHasLut, useLut ? 1.0 : 0.0);
    gl.uniform1f(u.uLutSize, useLut && lutToUse ? lutToUse.size : 2.0);
    gl.uniform1f(u.uLutStrength, useLut && adjustments.lut ? adjustments.lut.strength / 100 : 0.0);
    const dMin = useLut && lutToUse ? lutToUse.domainMin : [0, 0, 0];
    const dMax = useLut && lutToUse ? lutToUse.domainMax : [1, 1, 1];
    gl.uniform3f(u.uLutDomainMin, dMin[0], dMin[1], dMin[2]);
    gl.uniform3f(u.uLutDomainMax, dMax[0], dMax[1], dMax[2]);

    // Details uniforms
    gl.uniform1f(u.uSharpness, adjustments.details.sharpness / 100);
    gl.uniform1f(u.uVignette, adjustments.details.vignette / 100);
    gl.uniform1f(u.uGrain, adjustments.details.grain / 100);
    gl.uniform1f(u.uGrainSize, adjustments.details.grain_size / 100);

    // Preview overlay uniforms
    gl.uniform1f(u.uBypassGrade, options.bypassGrade ? 1.0 : 0.0);
    gl.uniform1f(u.uShowClipping, options.showClipping ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  renderPreview(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    options: PreviewRenderOptions = {},
  ): void {
    const gl = this.gl;
    if (this.sourceWidth <= 0 || this.sourceHeight <= 0) return;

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

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const compareMode = options.compareMode ?? 'none';
    const splitPos = Math.min(1, Math.max(0, options.splitPosition ?? 0.5));
    const showClipping = Boolean(options.showClipping);

    if (compareMode === 'original') {
      this.bindAndDraw(adjustments, transform, fullTile, {
        flipOutputY: false,
        bypassGrade: true,
        showClipping: false,
        uncroppedForEditing: options.uncroppedForEditing,
      });
      return;
    }

    if (compareMode === 'split_original' || compareMode === 'split_ab') {
      const splitPx = Math.round(width * splitPos);
      gl.enable(gl.SCISSOR_TEST);

      // Left region [0, splitPx]: Original or Look B
      if (splitPx > 0) {
        gl.scissor(0, 0, splitPx, height);
        if (compareMode === 'split_original' || !options.compareAdjustments) {
          this.bindAndDraw(adjustments, transform, fullTile, {
            flipOutputY: false,
            bypassGrade: true,
            showClipping: false,
            uncroppedForEditing: options.uncroppedForEditing,
          });
        } else {
          this.bindAndDraw(options.compareAdjustments, transform, fullTile, {
            flipOutputY: false,
            bypassGrade: false,
            showClipping,
            uncroppedForEditing: options.uncroppedForEditing,
            lutOverride: options.compareLut ?? null,
          });
        }
      }

      // Right region [splitPx, width]: Active Look A
      const rightW = width - splitPx;
      if (rightW > 0) {
        gl.scissor(splitPx, 0, rightW, height);
        this.bindAndDraw(adjustments, transform, fullTile, {
          flipOutputY: false,
          bypassGrade: false,
          showClipping,
          uncroppedForEditing: options.uncroppedForEditing,
        });
      }

      gl.disable(gl.SCISSOR_TEST);
      return;
    }

    // Standard single view
    this.bindAndDraw(adjustments, transform, fullTile, {
      flipOutputY: false,
      bypassGrade: false,
      showClipping,
      uncroppedForEditing: options.uncroppedForEditing,
    });
  }

  private ensureReadFbo(width: number, height: number): void {
    const gl = this.gl;
    if (this.readFbo && this.readFboTex && this.readFboWidth === width && this.readFboHeight === height) {
      return;
    }
    if (!this.readFbo) this.readFbo = gl.createFramebuffer();
    if (!this.readFboTex) this.readFboTex = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, this.readFboTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.readFboTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.readFboWidth = width;
    this.readFboHeight = height;
  }

  renderToPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
  ): Uint8ClampedArray {
    const gl = this.gl;
    const w = Math.max(1, Math.round(tile.pixelWidth));
    const h = Math.max(1, Math.round(tile.pixelHeight));

    this.ensureReadFbo(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.SCISSOR_TEST);

    // uFlipOutputY = true so gl.readPixels row 0 corresponds to top row of ImageData!
    this.bindAndDraw(adjustments, transform, tile, {
      flipOutputY: true,
      bypassGrade: false,
      showClipping: false,
      lutOverride,
    });

    const out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return new Uint8ClampedArray(out.buffer);
  }

  sampleSourcePixel(
    normX: number,
    normY: number,
    transform: TransformAdjustments,
  ): [number, number, number] | null {
    if (this.sourceWidth <= 0 || this.sourceHeight <= 0) return null;
    const gl = this.gl;
    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    // Render a small 5x5 patch around (normX, normY) from original transformed input to average noise
    const patchSize = 5;
    const uStep = 1 / Math.max(1, dims.outputWidth);
    const vStep = 1 / Math.max(1, dims.outputHeight);
    const tile: TileRegion = {
      u0: Math.max(0, Math.min(1 - uStep * patchSize, normX - uStep * 2)),
      v0: Math.max(0, Math.min(1 - vStep * patchSize, normY - vStep * 2)),
      uSize: uStep * patchSize,
      vSize: vStep * patchSize,
      pixelWidth: patchSize,
      pixelHeight: patchSize,
      fullOutputWidth: dims.outputWidth,
      fullOutputHeight: dims.outputHeight,
    };

    this.ensureReadFbo(patchSize, patchSize);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFbo);
    gl.viewport(0, 0, patchSize, patchSize);
    gl.disable(gl.SCISSOR_TEST);

    // Bypass grading so white balance eyedropper samples true underlying image pixel!
    const dummyAdj: GradingAdjustments = {
      master_strength: 100,
      light: { exposure_ev: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, brilliance: 0, fade: 0 },
      color: { temperature: 0, tint: 0, vibrance: 0, saturation: 0 },
      hsl: {
        red: { hue: 0, saturation: 0, lightness: 0 },
        orange: { hue: 0, saturation: 0, lightness: 0 },
        yellow: { hue: 0, saturation: 0, lightness: 0 },
        green: { hue: 0, saturation: 0, lightness: 0 },
        aqua: { hue: 0, saturation: 0, lightness: 0 },
        blue: { hue: 0, saturation: 0, lightness: 0 },
        purple: { hue: 0, saturation: 0, lightness: 0 },
        magenta: { hue: 0, saturation: 0, lightness: 0 },
      },
      curves: { rgb: [[0, 0], [1, 1]], red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]] },
      color_wheels: {
        shadows: { hue: 0, saturation: 0, luminance: 0 },
        midtones: { hue: 0, saturation: 0, luminance: 0 },
        highlights: { hue: 0, saturation: 0, luminance: 0 },
        global: { hue: 0, saturation: 0, luminance: 0 },
        blending: 50,
        balance: 0,
      },
      details: { sharpness: 0, vignette: 0, grain: 0, grain_size: 35 },
      lut: null,
    };

    this.bindAndDraw(dummyAdj, transform, tile, {
      flipOutputY: true,
      bypassGrade: true,
      showClipping: false,
    });

    const buf = new Uint8Array(patchSize * patchSize * 4);
    gl.readPixels(0, 0, patchSize, patchSize, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    let sr = 0;
    let sg = 0;
    let sb = 0;
    const count = patchSize * patchSize;
    for (let i = 0; i < count; i++) {
      sr += buf[i * 4];
      sg += buf[i * 4 + 1];
      sb += buf[i * 4 + 2];
    }
    return [sr / (count * 255), sg / (count * 255), sb / (count * 255)];
  }

  computeHistogram(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
  ): HistogramData {
    const sampleEdge = 192;
    const dims = computeTransformedDimensions(this.sourceWidth || 1, this.sourceHeight || 1, transform);
    const aspect = dims.outputWidth / Math.max(1, dims.outputHeight);
    const w = aspect >= 1 ? sampleEdge : Math.max(32, Math.round(sampleEdge * aspect));
    const h = aspect >= 1 ? Math.max(32, Math.round(sampleEdge / aspect)) : sampleEdge;

    const rgba = this.renderToPixels(adjustments, transform, {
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
    this.canvas.removeEventListener('webglcontextlost', this.handleLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.handleRestoredBound);

    const gl = this.gl;
    if (this.sourceTex) gl.deleteTexture(this.sourceTex);
    if (this.curveTex) gl.deleteTexture(this.curveTex);
    if (this.lutTex) gl.deleteTexture(this.lutTex);
    if (this.lutFallbackTex) gl.deleteTexture(this.lutFallbackTex);
    if (this.readFboTex) gl.deleteTexture(this.readFboTex);
    if (this.readFbo) gl.deleteFramebuffer(this.readFbo);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);

    this.cachedSource = null;
    this.activeLut = null;
    this.uploadedLutRef = null;
    this.lostHandlers.clear();
    this.restoredHandlers.clear();
  }
}
