import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { ParsedCubeLut } from '../color/cubeLut';
import { computeTransformedDimensions } from '../color/colorMath';
import { injectJpegMetadata, injectPngIccProfile } from '../color/metadataWriter';
import { MediaMetadata } from '../media/metadata';
import { WebGL2Backend } from './webgl2/WebGL2Backend';

export type ExportFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ExportOptions {
  format: ExportFormat;
  quality: number; // 0.6 .. 1.0 (for JPEG / WebP)
  maxEdge: number | null; // null = original full resolution
  preserveExif: boolean;
  stripGps: boolean;
  preserveIcc: boolean;
  tileSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: number, message: string) => void;
}

export interface ExportResult {
  blob: Blob;
  file: File;
  width: number;
  height: number;
  tileCount: number;
  durationMs: number;
  metadataApplied: {
    exifPreserved: boolean;
    gpsStripped: boolean;
    iccPreserved: boolean;
  };
}

export class ExportCancelledError extends Error {
  constructor() {
    super('导出已取消');
    this.name = 'ExportCancelledError';
  }
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ExportCancelledError();
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Renders full-resolution graded photos via tiled WebGL2 passes with halo overlap
 * to prevent mobile OOM, eliminate tile seams, support cancellation, and write ICC/EXIF metadata.
 */
export async function exportGradedImageTiled(
  sourceCanvas: HTMLCanvasElement,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
  metadata: MediaMetadata | null,
  options: ExportOptions,
): Promise<ExportResult> {
  const startTime = performance.now();
  checkAborted(options.signal);

  const dims = computeTransformedDimensions(sourceCanvas.width, sourceCanvas.height, transform);
  let targetW = dims.outputWidth;
  let targetH = dims.outputHeight;

  if (options.maxEdge && Math.max(targetW, targetH) > options.maxEdge) {
    const scale = options.maxEdge / Math.max(targetW, targetH);
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  options.onProgress?.(0.05, `初始化原分辨率渲染引擎 (${targetW}×${targetH})...`);

  // Create dedicated offscreen WebGL2 backend for export so preview canvas is never disturbed
  const glCanvas = document.createElement('canvas');
  glCanvas.width = 256;
  glCanvas.height = 256;
  const backend = new WebGL2Backend(glCanvas);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', {
    colorSpace:
      metadata?.colorSpace === 'display-p3' && backend.capabilities.displayP3Canvas
        ? 'display-p3'
        : 'srgb',
  });
  if (!outCtx) {
    backend.dispose();
    throw new Error('无法创建导出画布上下文');
  }

  let tileCount = 0;

  try {
    checkAborted(options.signal);

    // If source exceeds GPU MAX_TEXTURE_SIZE, downscale source cleanly to GPU limit
    const maxGpuTex = backend.capabilities.maxTextureSize || 4096;
    let uploadSource: HTMLCanvasElement = sourceCanvas;
    let tempDownscaled: HTMLCanvasElement | null = null;
    if (Math.max(sourceCanvas.width, sourceCanvas.height) > maxGpuTex) {
      const s = maxGpuTex / Math.max(sourceCanvas.width, sourceCanvas.height);
      tempDownscaled = document.createElement('canvas');
      tempDownscaled.width = Math.max(1, Math.round(sourceCanvas.width * s));
      tempDownscaled.height = Math.max(1, Math.round(sourceCanvas.height * s));
      const tCtx = tempDownscaled.getContext('2d')!;
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.drawImage(sourceCanvas, 0, 0, tempDownscaled.width, tempDownscaled.height);
      uploadSource = tempDownscaled;
    }

    backend.setSourceImage(
      uploadSource,
      uploadSource.width,
      uploadSource.height,
      metadata?.colorSpace === 'display-p3' ? 'display-p3' : 'srgb',
    );
    backend.setLut(lut);

    if (tempDownscaled) {
      tempDownscaled.width = 0;
      tempDownscaled.height = 0;
    }

    const tileSize = Math.min(
      options.tileSize ?? backend.capabilities.recommendedTileSize,
      maxGpuTex - 32,
    );
    const haloPx = adjustments.details.sharpness > 0 ? 8 : 0;

    const cols = Math.ceil(targetW / tileSize);
    const rows = Math.ceil(targetH / tileSize);
    const totalTiles = cols * rows;

    const tileScratch = document.createElement('canvas');
    const tileScratchCtx = tileScratch.getContext('2d');
    if (!tileScratchCtx) throw new Error('无法创建分块缓冲上下文');

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        checkAborted(options.signal);

        const x0 = col * tileSize;
        const y0 = row * tileSize;
        const tw = Math.min(tileSize, targetW - x0);
        const th = Math.min(tileSize, targetH - y0);

        // Expand by haloPx for spatial seam-free filtering, then crop back interior
        const ex0 = Math.max(0, x0 - haloPx);
        const ey0 = Math.max(0, y0 - haloPx);
        const ex1 = Math.min(targetW, x0 + tw + haloPx);
        const ey1 = Math.min(targetH, y0 + th + haloPx);
        const ew = ex1 - ex0;
        const eh = ey1 - ey0;

        const rgba = backend.renderToPixels(
          adjustments,
          transform,
          {
            u0: ex0 / targetW,
            v0: ey0 / targetH,
            uSize: ew / targetW,
            vSize: eh / targetH,
            pixelWidth: ew,
            pixelHeight: eh,
            fullOutputWidth: targetW,
            fullOutputHeight: targetH,
          },
          lut,
        );

        if (tileScratch.width !== ew || tileScratch.height !== eh) {
          tileScratch.width = ew;
          tileScratch.height = eh;
        }
        const imgData = new ImageData(new Uint8ClampedArray(rgba), ew, eh);
        tileScratchCtx.putImageData(imgData, 0, 0);

        // Copy strictly the interior non-halo rect into final canvas
        outCtx.drawImage(tileScratch, x0 - ex0, y0 - ey0, tw, th, x0, y0, tw, th);

        tileCount++;
        const ratio = 0.1 + 0.72 * (tileCount / totalTiles);
        options.onProgress?.(ratio, `分块 GPU 渲染 ${tileCount}/${totalTiles}...`);
        await yieldToMainThread();
      }
    }

    tileScratch.width = 0;
    tileScratch.height = 0;

    checkAborted(options.signal);
    options.onProgress?.(0.86, '正在编码图像并写入色彩配置...');

    // Encode with browser native encoder
    const rawBlob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`无法编码为 ${options.format}`))),
        options.format,
        options.format === 'image/png' ? undefined : Math.min(1, Math.max(0.5, options.quality)),
      );
    });

    checkAborted(options.signal);

    let finalBlob = rawBlob;
    let exifPreserved = false;
    let gpsStripped = false;
    let iccPreserved = false;

    const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());

    if (options.format === 'image/jpeg' && metadata) {
      const wantExif = options.preserveExif && Boolean(metadata.exifApp1Bytes);
      const wantIcc = options.preserveIcc && Boolean(metadata.iccProfileBytes);
      if (wantExif || wantIcc) {
        const patched = injectJpegMetadata(rawBytes, {
          exifApp1: wantExif ? metadata.exifApp1Bytes : null,
          stripGps: options.stripGps,
          iccProfile: wantIcc ? metadata.iccProfileBytes : null,
        });
        const ab = new ArrayBuffer(patched.byteLength);
        new Uint8Array(ab).set(patched);
        finalBlob = new Blob([ab], { type: 'image/jpeg' });
        exifPreserved = wantExif;
        gpsStripped = wantExif && options.stripGps;
        iccPreserved = wantIcc;
      }
    } else if (options.format === 'image/png' && metadata && options.preserveIcc && metadata.iccProfileBytes) {
      const patched = await injectPngIccProfile(
        rawBytes,
        metadata.iccProfileBytes,
        metadata.iccProfileName || 'Display P3',
      );
      const ab = new ArrayBuffer(patched.byteLength);
      new Uint8Array(ab).set(patched);
      finalBlob = new Blob([ab], { type: 'image/png' });
      iccPreserved = true;
    }

    const ext = options.format === 'image/png' ? 'png' : options.format === 'image/webp' ? 'webp' : 'jpg';
    const base = (metadata?.fileName || 'graded_photo').replace(/\.[^.]+$/, '');
    const fileName = `${base}_graded.${ext}`;
    const file = new File([finalBlob], fileName, { type: options.format });

    options.onProgress?.(1.0, '导出完成');

    return {
      blob: finalBlob,
      file,
      width: targetW,
      height: targetH,
      tileCount,
      durationMs: Math.round(performance.now() - startTime),
      metadataApplied: {
        exifPreserved,
        gpsStripped,
        iccPreserved,
      },
    };
  } finally {
    backend.dispose();
    glCanvas.width = 0;
    glCanvas.height = 0;
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}
