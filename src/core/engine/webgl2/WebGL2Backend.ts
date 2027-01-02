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
import {
  BILATERAL_DENOISE_FS,
  FBO_QUAD_VS,
  FRAGMENT_SHADER_SRC,
  SEPARABLE_BLUR_FS,
  SPATIAL_COMPOSITE_FS,
  VERTEX_SHADER_SRC,
} from './shaders';

function colorSpaceToInt(cs: WorkingColorSpace): number {
  if (cs === 'display-p3') return 1;
  if (cs === 'adobe-rgb') return 2;
  return 0;
}

function softProofToInt(mode?: SoftProofMode): number {
  if (mode === 'srgb') return 1;
  if (mode === 'display-p3') return 2;
  if (mode === 'adobe-rgb') return 3;
  return 0;
}

export function hasSpatialFilters(adj: GradingAdjustments): boolean {
  return (
    Math.abs(adj.details.clarity) > 1e-4 ||
    Math.abs(adj.details.texture) > 1e-4 ||
    Math.abs(adj.details.dehaze) > 1e-4 ||
    Math.abs(adj.details.denoise) > 1e-4 ||
    Math.abs(adj.details.color_denoise ?? 0) > 1e-4 ||
    Math.abs(adj.details.anti_oversharpen ?? 0) > 1e-4 ||
    Math.abs(adj.details.bloom ?? 0) > 1e-4 ||
    Math.abs(adj.tone?.local_contrast ?? 0) > 1e-4
  );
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
      floatReadback: false,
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
      floatReadback: false,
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
  const colorBufFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
  const halfFloatColorBuffer = Boolean(
    colorBufFloat || gl.getExtension('EXT_color_buffer_half_float'),
  );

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
    floatTextures: true,
    halfFloatColorBuffer,
    floatReadback: colorBufFloat,
    displayP3Canvas,
    webgpuAvailable,
    recommendedProxyMaxEdge: isMobile ? Math.min(1600, maxTextureSize) : Math.min(2400, maxTextureSize),
    recommendedTileSize: isMobile ? Math.min(1024, maxTextureSize) : Math.min(2048, maxTextureSize),
    isMobile,
  };
}

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
  isFloat: boolean;
}

interface MainUniforms {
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
  uInputColorSpace: WebGLUniformLocation | null;
  uOutputColorSpace: WebGLUniformLocation | null;
  uSoftProofMode: WebGLUniformLocation | null;
  uShowGamutWarning: WebGLUniformLocation | null;
  uInputProfile: WebGLUniformLocation | null;
  uStageMode: WebGLUniformLocation | null;
  uMasterStrength: WebGLUniformLocation | null;
  uExposureEv: WebGLUniformLocation | null;
  uContrast: WebGLUniformLocation | null;
  uHighlights: WebGLUniformLocation | null;
  uShadows: WebGLUniformLocation | null;
  uWhites: WebGLUniformLocation | null;
  uBlacks: WebGLUniformLocation | null;
  uBrilliance: WebGLUniformLocation | null;
  uFade: WebGLUniformLocation | null;
  uFilmicShoulder: WebGLUniformLocation | null;
  uShadowToe: WebGLUniformLocation | null;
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

  private mainProgram: WebGLProgram | null = null;
  private mainUniforms: MainUniforms | null = null;

  private denoiseProgram: WebGLProgram | null = null;
  private blurProgram: WebGLProgram | null = null;
  private compositeProgram: WebGLProgram | null = null;

  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;

  private sourceTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private lutFallbackTex: WebGLTexture | null = null;

  // On-demand FBO targets (readback + multi-pass spatial convolution)
  private readFbo: FboTarget | null = null;
  private floatReadFbo: FboTarget | null = null;
  private origFbo: FboTarget | null = null;
  private baseFbo: FboTarget | null = null;
  private denoiseFbo: FboTarget | null = null;
  private blurTempFbo: FboTarget | null = null;
  private fineBlurFbo: FboTarget | null = null;
  private wideBlurFbo: FboTarget | null = null;
  private bloomFbo: FboTarget | null = null;

  // Cached inputs for automatic webglcontextlost recovery
  private cachedSource: TexImageSource | ImageData | null = null;
  private sourceWidth = 0;
  private sourceHeight = 0;
  private sourceColorSpace: WorkingColorSpace = 'srgb';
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
    const colorBufFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    const halfFloatColorBuffer = Boolean(
      colorBufFloat || gl.getExtension('EXT_color_buffer_half_float'),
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
      floatReadback: colorBufFloat,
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
      this.sourceTex = null;
      this.lutTex = null;
      this.uploadedLutRef = null;
      this.clearFbos();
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

  private linkProgram(vsSrc: string, fsSrc: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create WebGL2 program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'Unknown program link error';
      gl.deleteProgram(prog);
      throw new Error(`WebGL2 Program Link Error:\n${log}`);
    }
    return prog;
  }

  private initGpuResources(): void {
    const gl = this.gl;
    const program = this.linkProgram(VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    this.mainProgram = program;
    this.denoiseProgram = this.linkProgram(FBO_QUAD_VS, BILATERAL_DENOISE_FS);
    this.blurProgram = this.linkProgram(FBO_QUAD_VS, SEPARABLE_BLUR_FS);
    this.compositeProgram = this.linkProgram(FBO_QUAD_VS, SPATIAL_COMPOSITE_FS);

    this.mainUniforms = {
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
      uInputColorSpace: gl.getUniformLocation(program, 'uInputColorSpace'),
      uOutputColorSpace: gl.getUniformLocation(program, 'uOutputColorSpace'),
      uSoftProofMode: gl.getUniformLocation(program, 'uSoftProofMode'),
      uShowGamutWarning: gl.getUniformLocation(program, 'uShowGamutWarning'),
      uInputProfile: gl.getUniformLocation(program, 'uInputProfile'),
      uStageMode: gl.getUniformLocation(program, 'uStageMode'),
      uMasterStrength: gl.getUniformLocation(program, 'uMasterStrength'),
      uExposureEv: gl.getUniformLocation(program, 'uExposureEv'),
      uContrast: gl.getUniformLocation(program, 'uContrast'),
      uHighlights: gl.getUniformLocation(program, 'uHighlights'),
      uShadows: gl.getUniformLocation(program, 'uShadows'),
      uWhites: gl.getUniformLocation(program, 'uWhites'),
      uBlacks: gl.getUniformLocation(program, 'uBlacks'),
      uBrilliance: gl.getUniformLocation(program, 'uBrilliance'),
      uFade: gl.getUniformLocation(program, 'uFade'),
      uFilmicShoulder: gl.getUniformLocation(program, 'uFilmicShoulder'),
      uShadowToe: gl.getUniformLocation(program, 'uShadowToe'),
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

    // Full-screen quad VAO bound cleanly to attrib location 0
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.vao = vao;
    this.vbo = vbo;

    // Curve texture (256x1 RGBA32F)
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, CURVE_LUT_SIZE, 1, 0, gl.RGBA, gl.FLOAT, identityCurve);
    this.curveTex = curveTex;

    // 2x2x2 fallback identity 3D LUT texture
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

  private ensureFbo(
    existing: FboTarget | null,
    width: number,
    height: number,
    useFloat: boolean,
    linearFilter = true,
  ): FboTarget {
    const gl = this.gl;
    if (existing && existing.width === width && existing.height === height && existing.isFloat === useFloat) {
      return existing;
    }
    if (existing) {
      gl.deleteTexture(existing.tex);
      gl.deleteFramebuffer(existing.fbo);
    }

    const fbo = gl.createFramebuffer()!;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const filter = linearFilter && !useFloat ? gl.LINEAR : useFloat ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (useFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    return { fbo, tex, width, height, isFloat: useFloat };
  }

  private ensureFloat32ReadFbo(width: number, height: number): FboTarget {
    const gl = this.gl;
    if (this.floatReadFbo && this.floatReadFbo.width === width && this.floatReadFbo.height === height) {
      return this.floatReadFbo;
    }
    if (this.floatReadFbo) {
      gl.deleteTexture(this.floatReadFbo.tex);
      gl.deleteFramebuffer(this.floatReadFbo.fbo);
    }
    const fbo = gl.createFramebuffer()!;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.floatReadFbo = { fbo, tex, width, height, isFloat: true };
    return this.floatReadFbo;
  }

  private clearFbos(): void {
    const gl = this.gl;
    for (const ref of [
      this.readFbo,
      this.floatReadFbo,
      this.origFbo,
      this.baseFbo,
      this.denoiseFbo,
      this.blurTempFbo,
      this.fineBlurFbo,
      this.wideBlurFbo,
      this.bloomFbo,
    ]) {
      if (!ref) continue;
      gl.deleteTexture(ref.tex);
      gl.deleteFramebuffer(ref.fbo);
    }
    this.readFbo = null;
    this.floatReadFbo = null;
    this.origFbo = null;
    this.baseFbo = null;
    this.denoiseFbo = null;
    this.blurTempFbo = null;
    this.fineBlurFbo = null;
    this.wideBlurFbo = null;
    this.bloomFbo = null;
  }

  setSourceImage(
    source: TexImageSource | ImageData,
    width: number,
    height: number,
    colorSpace: WorkingColorSpace = 'srgb',
  ): void {
    const gl = this.gl;
    const sameDims =
      Boolean(this.sourceTex) &&
      this.sourceWidth === width &&
      this.sourceHeight === height &&
      this.sourceColorSpace === colorSpace;

    this.cachedSource = source;
    this.sourceWidth = width;
    this.sourceHeight = height;
    this.sourceColorSpace = colorSpace;

    if (!sameDims && this.capabilities.displayP3Canvas) {
      try {
        gl.drawingBufferColorSpace = colorSpace === 'display-p3' ? 'display-p3' : 'srgb';
      } catch {
        // fallback silently
      }
    }

    if (!this.sourceTex) {
      this.sourceTex = gl.createTexture();
    }

    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if ('unpackColorSpace' in gl) {
      try {
        (gl as WebGL2RenderingContext & { unpackColorSpace: PredefinedColorSpace }).unpackColorSpace =
          colorSpace === 'display-p3' ? 'display-p3' : 'srgb';
      } catch {
        // fallback silently
      }
    }

    if (!sameDims) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    if (source instanceof ImageData) {
      if (sameDims) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, source.width, source.height, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
      } else {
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
      }
    } else if (sameDims) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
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
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.FLOAT, lut.data);
    gl.bindTexture(gl.TEXTURE_3D, null);
    this.uploadedLutRef = lut;
  }

  private drawMainPass(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    options: {
      flipOutputY: boolean;
      bypassGrade: boolean;
      showClipping: boolean;
      stageMode: 0 | 1;
      outputColorSpace: WorkingColorSpace;
      softProof?: SoftProofMode;
      showGamutWarning?: boolean;
      uncroppedForEditing?: boolean;
      lutOverride?: ParsedCubeLut | null;
    },
  ): void {
    const gl = this.gl;
    if (!this.mainProgram || !this.mainUniforms || !this.sourceTex || this.sourceWidth <= 0) return;

    const u = this.mainUniforms;
    gl.useProgram(this.mainProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(u.uSourceTex, 0);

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

    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
    const rotatedAspect = dims.rotatedWidth / Math.max(1, dims.rotatedHeight);
    const straightenScale = computeStraightenScale(transform.straighten_deg, rotatedAspect);
    const rotateSteps = ((transform.rotate_deg / 90) % 4 + 4) % 4;
    const cropRect = options.uncroppedForEditing ? { x: 0, y: 0, width: 1, height: 1 } : transform.crop;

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

    gl.uniform1i(u.uInputColorSpace, colorSpaceToInt(this.sourceColorSpace));
    gl.uniform1i(u.uOutputColorSpace, colorSpaceToInt(options.outputColorSpace));
    gl.uniform1i(u.uSoftProofMode, softProofToInt(options.softProof));
    gl.uniform1f(u.uShowGamutWarning, options.showGamutWarning ? 1.0 : 0.0);
    gl.uniform1i(u.uInputProfile, inputProfileToShaderIndex(adjustments.input_profile));
    gl.uniform1i(u.uStageMode, options.stageMode);

    gl.uniform1f(u.uMasterStrength, adjustments.master_strength / 100);
    gl.uniform1f(u.uExposureEv, adjustments.light.exposure_ev);
    gl.uniform1f(u.uContrast, adjustments.light.contrast / 100);
    gl.uniform1f(u.uHighlights, adjustments.light.highlights / 100);
    gl.uniform1f(u.uShadows, adjustments.light.shadows / 100);
    gl.uniform1f(u.uWhites, adjustments.light.whites / 100);
    gl.uniform1f(u.uBlacks, adjustments.light.blacks / 100);
    gl.uniform1f(u.uBrilliance, adjustments.light.brilliance / 100);
    gl.uniform1f(u.uFade, adjustments.light.fade / 100);
    gl.uniform1f(u.uFilmicShoulder, (adjustments.tone?.filmic_shoulder ?? 0) / 100);
    gl.uniform1f(u.uShadowToe, (adjustments.tone?.shadow_toe ?? 0) / 100);

    gl.uniform1f(u.uTemperature, adjustments.color.temperature / 100);
    gl.uniform1f(u.uTint, adjustments.color.tint / 100);
    gl.uniform1f(u.uVibrance, adjustments.color.vibrance / 100);
    gl.uniform1f(u.uSaturation, adjustments.color.saturation / 100);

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

    gl.uniform1f(u.uHasCurves, hasCurves ? 1.0 : 0.0);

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

    gl.uniform1f(u.uHasLut, useLut ? 1.0 : 0.0);
    gl.uniform1f(u.uLutSize, useLut && lutToUse ? lutToUse.size : 2.0);
    gl.uniform1f(u.uLutStrength, useLut && adjustments.lut ? adjustments.lut.strength / 100 : 0.0);
    const dMin = useLut && lutToUse ? lutToUse.domainMin : [0, 0, 0];
    const dMax = useLut && lutToUse ? lutToUse.domainMax : [1, 1, 1];
    gl.uniform3f(u.uLutDomainMin, dMin[0], dMin[1], dMin[2]);
    gl.uniform3f(u.uLutDomainMax, dMax[0], dMax[1], dMax[2]);

    gl.uniform1f(u.uSharpness, adjustments.details.sharpness / 100);
    gl.uniform1f(u.uVignette, adjustments.details.vignette / 100);
    gl.uniform1f(u.uGrain, adjustments.details.grain / 100);
    gl.uniform1f(u.uGrainSize, adjustments.details.grain_size / 100);

    gl.uniform1f(u.uBypassGrade, options.bypassGrade ? 1.0 : 0.0);
    gl.uniform1f(u.uShowClipping, options.showClipping ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  /**
   * Executes either the fast single-pass shader (when spatial filters are 0) OR
   * the full multi-pass spatial FBO pipeline (Denoise -> Separable Fine/Wide Blur -> Dehaze/Texture/Clarity Composite).
   */
  private renderPipelineToTarget(
    targetFbo: WebGLFramebuffer | null,
    targetW: number,
    targetH: number,
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    options: {
      flipOutputY: boolean;
      bypassGrade: boolean;
      showClipping: boolean;
      outputColorSpace: WorkingColorSpace;
      softProof?: SoftProofMode;
      showGamutWarning?: boolean;
      uncroppedForEditing?: boolean;
      lutOverride?: ParsedCubeLut | null;
      scissorRect?: [number, number, number, number] | null;
    },
  ): void {
    const gl = this.gl;

    if (options.bypassGrade || !hasSpatialFilters(adjustments)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
      gl.viewport(0, 0, targetW, targetH);
      if (options.scissorRect) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(options.scissorRect[0], options.scissorRect[1], options.scissorRect[2], options.scissorRect[3]);
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      this.drawMainPass(adjustments, transform, tile, {
        ...options,
        stageMode: 0,
      });
      return;
    }

    // --- MULTI-PASS SPATIAL CONVOLUTION PIPELINE ---
    const useHalfFloat = this.capabilities.halfFloatColorBuffer;
    const refScale = Math.max(1.0, Math.max(tile.fullOutputWidth, tile.fullOutputHeight) / 1600.0);
    gl.disable(gl.SCISSOR_TEST);

    // Pass 1A: Untouched transformed original into origFbo (for accurate Master Strength blend)
    this.origFbo = this.ensureFbo(this.origFbo, targetW, targetH, useHalfFloat, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.origFbo.fbo);
    gl.viewport(0, 0, targetW, targetH);
    this.drawMainPass(adjustments, transform, tile, {
      flipOutputY: options.flipOutputY,
      bypassGrade: true,
      showClipping: false,
      stageMode: 0,
      outputColorSpace: this.sourceColorSpace,
      uncroppedForEditing: options.uncroppedForEditing,
      lutOverride: null,
    });

    // Pass 1B: Point-graded image (through 3D LUT) into baseFbo
    this.baseFbo = this.ensureFbo(this.baseFbo, targetW, targetH, useHalfFloat, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.baseFbo.fbo);
    gl.viewport(0, 0, targetW, targetH);
    this.drawMainPass(adjustments, transform, tile, {
      flipOutputY: options.flipOutputY,
      bypassGrade: false,
      showClipping: false,
      stageMode: 1,
      outputColorSpace: this.sourceColorSpace,
      uncroppedForEditing: options.uncroppedForEditing,
      lutOverride: options.lutOverride,
    });

    // Pass 2A: Edge-Preserving Bilateral Luminance & Chrominance Denoise (optional)
    let activeBaseTex = this.baseFbo.tex;
    const colorDenoiseVal = adjustments.details.color_denoise ?? 0;
    if ((adjustments.details.denoise > 0 || colorDenoiseVal > 0) && this.denoiseProgram) {
      this.denoiseFbo = this.ensureFbo(this.denoiseFbo, targetW, targetH, useHalfFloat, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.denoiseFbo.fbo);
      gl.viewport(0, 0, targetW, targetH);
      gl.useProgram(this.denoiseProgram);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, activeBaseTex);
      gl.uniform1i(gl.getUniformLocation(this.denoiseProgram, 'uInputTex'), 0);
      gl.uniform1f(gl.getUniformLocation(this.denoiseProgram, 'uFlipOutputY'), options.flipOutputY ? 1.0 : 0.0);
      gl.uniform4f(gl.getUniformLocation(this.denoiseProgram, 'uTileRect'), tile.u0, tile.v0, tile.uSize, tile.vSize);
      gl.uniform2f(
        gl.getUniformLocation(this.denoiseProgram, 'uTexelStep'),
        (1.2 * refScale) / Math.max(1, targetW),
        (1.2 * refScale) / Math.max(1, targetH),
      );
      gl.uniform1f(gl.getUniformLocation(this.denoiseProgram, 'uDenoise'), adjustments.details.denoise / 100);
      gl.uniform1f(gl.getUniformLocation(this.denoiseProgram, 'uColorDenoise'), colorDenoiseVal / 100);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
      activeBaseTex = this.denoiseFbo.tex;
    }

    // Pass 2B: Separable Fine, Wide & Optical Bloom Gaussian Blur FBOs
    const localContrastVal = adjustments.tone?.local_contrast ?? 0;
    const antiOversharpenVal = adjustments.details.anti_oversharpen ?? 0;
    const bloomVal = adjustments.details.bloom ?? 0;
    const needBlur =
      Math.abs(adjustments.details.texture) > 1e-4 ||
      Math.abs(adjustments.details.clarity) > 1e-4 ||
      Math.abs(localContrastVal) > 1e-4 ||
      antiOversharpenVal > 1e-4;
    let fineTex = activeBaseTex;
    let wideTex = activeBaseTex;
    let bloomTex = activeBaseTex;

    const runSeparableBlur = (
      srcTex: WebGLTexture,
      dstFbo: FboTarget,
      radiusPx: number,
      extractBright = false,
    ) => {
      const bp = this.blurProgram!;
      gl.useProgram(bp);
      gl.bindVertexArray(this.vao);
      gl.uniform1f(gl.getUniformLocation(bp, 'uFlipOutputY'), options.flipOutputY ? 1.0 : 0.0);
      gl.uniform4f(gl.getUniformLocation(bp, 'uTileRect'), tile.u0, tile.v0, tile.uSize, tile.vSize);

      // Horizontal pass -> blurTempFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurTempFbo!.fbo);
      gl.viewport(0, 0, targetW, targetH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform1i(gl.getUniformLocation(bp, 'uInputTex'), 0);
      gl.uniform1f(gl.getUniformLocation(bp, 'uExtractBright'), extractBright ? 1.0 : 0.0);
      gl.uniform2f(gl.getUniformLocation(bp, 'uDirectionStep'), radiusPx / Math.max(1, targetW), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Vertical pass -> dstFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo.fbo);
      gl.viewport(0, 0, targetW, targetH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.blurTempFbo!.tex);
      gl.uniform1f(gl.getUniformLocation(bp, 'uExtractBright'), 0.0);
      gl.uniform2f(gl.getUniformLocation(bp, 'uDirectionStep'), 0, radiusPx / Math.max(1, targetH));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    };

    if ((needBlur || bloomVal > 1e-4) && this.blurProgram) {
      this.blurTempFbo = this.ensureFbo(this.blurTempFbo, targetW, targetH, useHalfFloat, true);
    }

    if (needBlur && this.blurProgram) {
      this.fineBlurFbo = this.ensureFbo(this.fineBlurFbo, targetW, targetH, useHalfFloat, true);
      this.wideBlurFbo = this.ensureFbo(this.wideBlurFbo, targetW, targetH, useHalfFloat, true);
      runSeparableBlur(activeBaseTex, this.fineBlurFbo, 1.0 * refScale, false);
      runSeparableBlur(this.fineBlurFbo.tex, this.wideBlurFbo, 3.0 * refScale, false);
      fineTex = this.fineBlurFbo.tex;
      wideTex = this.wideBlurFbo.tex;
    }

    if (bloomVal > 1e-4 && this.blurProgram) {
      this.bloomFbo = this.ensureFbo(this.bloomFbo, targetW, targetH, useHalfFloat, true);
      runSeparableBlur(activeBaseTex, this.bloomFbo, 4.5 * refScale, true);
      runSeparableBlur(this.bloomFbo.tex, this.bloomFbo, 8.5 * refScale, false);
      bloomTex = this.bloomFbo.tex;
    }

    // Pass 3: Final Spatial Composite into targetFbo (screen or readback)
    const cp = this.compositeProgram!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
    gl.viewport(0, 0, targetW, targetH);
    if (options.scissorRect) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(options.scissorRect[0], options.scissorRect[1], options.scissorRect[2], options.scissorRect[3]);
    } else {
      gl.disable(gl.SCISSOR_TEST);
    }

    gl.useProgram(cp);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.origFbo.tex);
    gl.uniform1i(gl.getUniformLocation(cp, 'uOrigTex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, activeBaseTex);
    gl.uniform1i(gl.getUniformLocation(cp, 'uBaseTex'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fineTex);
    gl.uniform1i(gl.getUniformLocation(cp, 'uFineBlurTex'), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, wideTex);
    gl.uniform1i(gl.getUniformLocation(cp, 'uWideBlurTex'), 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex);
    gl.uniform1i(gl.getUniformLocation(cp, 'uBloomTex'), 4);

    gl.uniform1f(gl.getUniformLocation(cp, 'uFlipOutputY'), options.flipOutputY ? 1.0 : 0.0);
    gl.uniform4f(gl.getUniformLocation(cp, 'uTileRect'), tile.u0, tile.v0, tile.uSize, tile.vSize);
    gl.uniform2f(gl.getUniformLocation(cp, 'uTexSize'), targetW, targetH);
    gl.uniform2f(gl.getUniformLocation(cp, 'uFullOutputSize'), tile.fullOutputWidth, tile.fullOutputHeight);
    gl.uniform1f(gl.getUniformLocation(cp, 'uRefScale'), refScale);

    gl.uniform1f(gl.getUniformLocation(cp, 'uClarity'), adjustments.details.clarity / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uTexture'), adjustments.details.texture / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uDehaze'), adjustments.details.dehaze / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uLocalContrast'), localContrastVal / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uAntiOversharpen'), antiOversharpenVal / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uBloom'), bloomVal / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uSharpness'), adjustments.details.sharpness / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uVignette'), adjustments.details.vignette / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uGrain'), adjustments.details.grain / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uGrainSize'), adjustments.details.grain_size / 100);
    gl.uniform1f(gl.getUniformLocation(cp, 'uMasterStrength'), adjustments.master_strength / 100);

    gl.uniform1i(gl.getUniformLocation(cp, 'uInputColorSpace'), colorSpaceToInt(this.sourceColorSpace));
    gl.uniform1i(gl.getUniformLocation(cp, 'uOutputColorSpace'), colorSpaceToInt(options.outputColorSpace));
    gl.uniform1i(gl.getUniformLocation(cp, 'uSoftProofMode'), softProofToInt(options.softProof));
    gl.uniform1f(gl.getUniformLocation(cp, 'uShowGamutWarning'), options.showGamutWarning ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(cp, 'uShowClipping'), options.showClipping ? 1.0 : 0.0);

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

    // Display output space: P3 if canvas supports P3 and source is P3; Adobe RGB previews converted into display space
    const displayOutputSpace: WorkingColorSpace =
      this.sourceColorSpace === 'display-p3' && this.capabilities.displayP3Canvas ? 'display-p3' : 'srgb';

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const compareMode = options.compareMode ?? 'none';
    const splitPos = Math.min(1, Math.max(0, options.splitPosition ?? 0.5));
    const showClipping = Boolean(options.showClipping);
    const softProof = options.softProof ?? 'off';
    const showGamutWarning = Boolean(options.showGamutWarning);

    if (compareMode === 'original') {
      this.renderPipelineToTarget(null, width, height, adjustments, transform, fullTile, {
        flipOutputY: false,
        bypassGrade: true,
        showClipping: false,
        outputColorSpace: displayOutputSpace,
        softProof: 'off',
        showGamutWarning: false,
        uncroppedForEditing: options.uncroppedForEditing,
      });
      return;
    }

    if (compareMode === 'split_original' || compareMode === 'split_ab') {
      const splitPx = Math.round(width * splitPos);

      if (splitPx > 0) {
        if (compareMode === 'split_original' || !options.compareAdjustments) {
          this.renderPipelineToTarget(null, width, height, adjustments, transform, fullTile, {
            flipOutputY: false,
            bypassGrade: true,
            showClipping: false,
            outputColorSpace: displayOutputSpace,
            uncroppedForEditing: options.uncroppedForEditing,
            scissorRect: [0, 0, splitPx, height],
          });
        } else {
          this.renderPipelineToTarget(null, width, height, options.compareAdjustments, transform, fullTile, {
            flipOutputY: false,
            bypassGrade: false,
            showClipping,
            outputColorSpace: displayOutputSpace,
            softProof,
            showGamutWarning,
            uncroppedForEditing: options.uncroppedForEditing,
            lutOverride: options.compareLut ?? null,
            scissorRect: [0, 0, splitPx, height],
          });
        }
      }

      const rightW = width - splitPx;
      if (rightW > 0) {
        this.renderPipelineToTarget(null, width, height, adjustments, transform, fullTile, {
          flipOutputY: false,
          bypassGrade: false,
          showClipping,
          outputColorSpace: displayOutputSpace,
          softProof,
          showGamutWarning,
          uncroppedForEditing: options.uncroppedForEditing,
          scissorRect: [splitPx, 0, rightW, height],
        });
      }

      gl.disable(gl.SCISSOR_TEST);
      return;
    }

    this.renderPipelineToTarget(null, width, height, adjustments, transform, fullTile, {
      flipOutputY: false,
      bypassGrade: false,
      showClipping,
      outputColorSpace: displayOutputSpace,
      softProof,
      showGamutWarning,
      uncroppedForEditing: options.uncroppedForEditing,
    });
  }

  renderToPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
    outputColorSpace?: WorkingColorSpace,
  ): Uint8ClampedArray {
    const gl = this.gl;
    const w = Math.max(1, Math.round(tile.pixelWidth));
    const h = Math.max(1, Math.round(tile.pixelHeight));

    this.readFbo = this.ensureFbo(this.readFbo, w, h, false, false);
    this.renderPipelineToTarget(this.readFbo.fbo, w, h, adjustments, transform, tile, {
      flipOutputY: true,
      bypassGrade: false,
      showClipping: false,
      outputColorSpace: outputColorSpace ?? this.sourceColorSpace,
      lutOverride,
    });

    const out = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFbo.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return new Uint8ClampedArray(out.buffer);
  }

  renderToFloatPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
    outputColorSpace?: WorkingColorSpace,
  ): Float32Array {
    const gl = this.gl;
    const w = Math.max(1, Math.round(tile.pixelWidth));
    const h = Math.max(1, Math.round(tile.pixelHeight));

    if (!this.capabilities.floatReadback) {
      const u8 = this.renderToPixels(adjustments, transform, tile, lutOverride, outputColorSpace);
      const f = new Float32Array(u8.length);
      for (let i = 0; i < u8.length; i++) f[i] = u8[i] / 255;
      return f;
    }

    const fboTarget = this.ensureFloat32ReadFbo(w, h);
    this.renderPipelineToTarget(fboTarget.fbo, w, h, adjustments, transform, tile, {
      flipOutputY: true,
      bypassGrade: false,
      showClipping: false,
      outputColorSpace: outputColorSpace ?? this.sourceColorSpace,
      lutOverride,
    });

    const out = new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboTarget.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }

  sampleSourcePixel(
    normX: number,
    normY: number,
    transform: TransformAdjustments,
  ): [number, number, number] | null {
    if (this.sourceWidth <= 0 || this.sourceHeight <= 0) return null;
    const gl = this.gl;
    const dims = computeTransformedDimensions(this.sourceWidth, this.sourceHeight, transform);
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

    this.readFbo = this.ensureFbo(this.readFbo, patchSize, patchSize, false, false);
    this.renderPipelineToTarget(
      this.readFbo.fbo,
      patchSize,
      patchSize,
      createDefaultAdjustments(),
      transform,
      tile,
      {
        flipOutputY: true,
        bypassGrade: true,
        showClipping: false,
        outputColorSpace: this.sourceColorSpace,
      },
    );

    const buf = new Uint8Array(patchSize * patchSize * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFbo.fbo);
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

  computeHistogram(adjustments: GradingAdjustments, transform: TransformAdjustments): HistogramData {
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
    this.clearFbos();
    if (this.sourceTex) gl.deleteTexture(this.sourceTex);
    if (this.curveTex) gl.deleteTexture(this.curveTex);
    if (this.lutTex) gl.deleteTexture(this.lutTex);
    if (this.lutFallbackTex) gl.deleteTexture(this.lutFallbackTex);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.mainProgram) gl.deleteProgram(this.mainProgram);
    if (this.denoiseProgram) gl.deleteProgram(this.denoiseProgram);
    if (this.blurProgram) gl.deleteProgram(this.blurProgram);
    if (this.compositeProgram) gl.deleteProgram(this.compositeProgram);

    this.cachedSource = null;
    this.activeLut = null;
    this.uploadedLutRef = null;
    this.lostHandlers.clear();
    this.restoredHandlers.clear();
  }
}
