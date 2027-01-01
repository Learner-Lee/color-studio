import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { ParsedCubeLut } from '../color/cubeLut';
import { computeTransformedDimensions } from '../color/colorMath';
import { WorkingColorSpace } from './RenderBackend';
import { WebGL2Backend } from './webgl2/WebGL2Backend';

export interface ThumbnailRenderJob {
  id: string;
  adjustments: GradingAdjustments;
  lut?: ParsedCubeLut | null;
}

/**
 * Throttled offscreen GPU thumbnail queue for rendering AI recommendations & presets
 * using the user's actual photo without stalling main-thread scrolling on mobile.
 */
export class ThumbnailQueue {
  private canvas: HTMLCanvasElement | null = null;
  private backend: WebGL2Backend | null = null;
  private generation = 0;

  setSource(
    source: TexImageSource | ImageData,
    width: number,
    height: number,
    colorSpace: WorkingColorSpace = 'srgb',
  ): void {
    this.generation++;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 160;
      this.canvas.height = 160;
      this.backend = new WebGL2Backend(this.canvas);
    }
    this.backend?.setSourceImage(source, width, height, colorSpace);
  }

  async renderRecommendations(
    recommendations: Array<{ id: string; adjustments: GradingAdjustments }>,
    transform: TransformAdjustments,
    sourceWidth: number,
    sourceHeight: number,
    lutMap: Map<string, ParsedCubeLut>,
    onThumbReady: (id: string, dataUrl: string) => void,
    thumbMaxEdge = 180,
  ): Promise<void> {
    if (!this.backend || !this.canvas || sourceWidth <= 0 || sourceHeight <= 0) return;

    const myGen = ++this.generation;
    const dims = computeTransformedDimensions(sourceWidth, sourceHeight, transform);
    const aspect = dims.outputWidth / Math.max(1, dims.outputHeight);
    const tw = aspect >= 1 ? thumbMaxEdge : Math.max(48, Math.round(thumbMaxEdge * aspect));
    const th = aspect >= 1 ? Math.max(48, Math.round(thumbMaxEdge / aspect)) : thumbMaxEdge;

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = tw;
    tempCanvas.height = th;
    const ctx = tempCanvas.getContext('2d');
    if (!ctx) return;

    for (const rec of recommendations) {
      if (myGen !== this.generation) return;

      const lut = rec.adjustments.lut ? lutMap.get(rec.adjustments.lut.id) ?? null : null;
      const rgba = this.backend.renderToPixels(
        rec.adjustments,
        transform,
        {
          u0: 0,
          v0: 0,
          uSize: 1,
          vSize: 1,
          pixelWidth: tw,
          pixelHeight: th,
          fullOutputWidth: dims.outputWidth,
          fullOutputHeight: dims.outputHeight,
        },
        lut,
      );

      const imageData = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), tw, th);
      ctx.putImageData(imageData, 0, 0);
      const dataUrl = tempCanvas.toDataURL('image/jpeg', 0.82);

      if (myGen !== this.generation) return;
      onThumbReady(rec.id, dataUrl);

      // Yield to browser paint loop so mobile UI stays 60fps
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame !== 'undefined') {
          requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 0);
        }
      });
    }
  }

  cancel(): void {
    this.generation++;
  }

  dispose(): void {
    this.generation++;
    this.backend?.dispose();
    this.backend = null;
    this.canvas = null;
  }
}
