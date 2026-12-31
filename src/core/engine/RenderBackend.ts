import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { ParsedCubeLut } from '../color/cubeLut';

export type CompareMode = 'none' | 'original' | 'split_original' | 'split_ab';

export interface PreviewRenderOptions {
  compareMode?: CompareMode;
  splitPosition?: number; // 0 .. 1
  compareAdjustments?: GradingAdjustments | null;
  compareLut?: ParsedCubeLut | null;
  showClipping?: boolean;
  /** Render ignoring crop box (used while interactively editing crop handles) */
  uncroppedForEditing?: boolean;
}

export interface TileRegion {
  /** Normalized region in the cropped output image [0..1] */
  u0: number;
  v0: number;
  uSize: number;
  vSize: number;
  /** Output pixel dimensions of this tile canvas */
  pixelWidth: number;
  pixelHeight: number;
  /** Full un-tiled target export dimensions (for resolution-consistent grain & sharpness) */
  fullOutputWidth: number;
  fullOutputHeight: number;
}

export interface EngineCapabilities {
  backend: 'webgl2' | 'webgpu' | 'unavailable';
  rendererName: string;
  maxTextureSize: number;
  floatTextures: boolean;
  halfFloatColorBuffer: boolean;
  displayP3Canvas: boolean;
  webgpuAvailable: boolean;
  recommendedProxyMaxEdge: number;
  recommendedTileSize: number;
  isMobile: boolean;
}

export interface HistogramData {
  red: Uint32Array;
  green: Uint32Array;
  blue: Uint32Array;
  luma: Uint32Array;
  totalPixels: number;
  highlightClippedRatio: number;
  shadowClippedRatio: number;
}

export interface RenderBackend {
  readonly kind: 'webgl2' | 'webgpu';
  readonly capabilities: EngineCapabilities;
  setSourceImage(
    source: TexImageSource | ImageData,
    width: number,
    height: number,
    colorSpace?: 'srgb' | 'display-p3',
  ): void;
  setLut(lut: ParsedCubeLut | null): void;
  renderPreview(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    options?: PreviewRenderOptions,
  ): void;
  renderToPixels(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
    tile: TileRegion,
    lutOverride?: ParsedCubeLut | null,
  ): Uint8ClampedArray;
  sampleSourcePixel(
    normX: number,
    normY: number,
    transform: TransformAdjustments,
  ): [number, number, number] | null;
  computeHistogram(
    adjustments: GradingAdjustments,
    transform: TransformAdjustments,
  ): HistogramData;
  onContextLost(handler: () => void): () => void;
  onContextRestored(handler: () => void): () => void;
  dispose(): void;
}
