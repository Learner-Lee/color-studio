import { inspectMediaFile, MediaMetadata, sniffImageFormat } from './metadata';
import { decodeCameraRaw } from './rawDecoder';

export interface DecodedMedia {
  /** Null when original photo > 12MP (memory-protected mode); re-decoded on demand during export. */
  originalCanvas: HTMLCanvasElement | null;
  proxyCanvas: HTMLCanvasElement;
  originalWidth: number;
  originalHeight: number;
  proxyWidth: number;
  proxyHeight: number;
  decodePath: 'native' | 'libheif-wasm' | 'libraw-wasm';
  /** Actual 2D canvas color space backing the decoded pixel buffer ('display-p3' preserves wide gamut!). */
  canvasColorSpace: 'display-p3' | 'srgb';
  /** True when >12MP full-res canvas was released immediately after proxy creation to prevent iOS OOM. */
  originalReleasedForMemory: boolean;
  metadata: MediaMetadata;
  blob: Blob;
}

const MAX_SAFE_DECODE_PIXELS = 85_000_000; // ~85MP guard for browser stability
export const RESIDENT_ORIGINAL_MAX_PIXELS = 12_000_000; // >12MP (24MP/48MP iPhone) uses on-demand export decode

let cachedP32dSupport: boolean | null = null;

/**
 * Probes whether the current browser supports wide-gamut Display P3 2D canvases
 * so iPhone Display P3 photos never silently clip to sRGB before entering the GPU.
 */
export function supportsDisplayP3Canvas2D(): boolean {
  if (cachedP32dSupport !== null) return cachedP32dSupport;
  if (typeof document === 'undefined') {
    cachedP32dSupport = false;
    return false;
  }
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const ctx = c.getContext('2d', { colorSpace: 'display-p3' }) as
      | (CanvasRenderingContext2D & {
          getContextAttributes?: () => { colorSpace?: string };
        })
      | null;
    cachedP32dSupport = Boolean(ctx && ctx.getContextAttributes?.().colorSpace === 'display-p3');
    c.width = 0;
    c.height = 0;
  } catch {
    cachedP32dSupport = false;
  }
  return cachedP32dSupport;
}

function createCanvas2D(
  width: number,
  height: number,
  wantDisplayP3: boolean,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; actualSpace: 'display-p3' | 'srgb' } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const useP3 = wantDisplayP3 && supportsDisplayP3Canvas2D();
  const ctx = canvas.getContext('2d', {
    colorSpace: useP3 ? 'display-p3' : 'srgb',
    willReadFrequently: false,
  }) as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return { canvas, ctx, actualSpace: useP3 ? 'display-p3' : 'srgb' };
}

function createScaledCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxEdge: number,
  wantDisplayP3: boolean,
): { canvas: HTMLCanvasElement; width: number; height: number; actualSpace: 'display-p3' | 'srgb' } {
  const longest = Math.max(srcW, srcH);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const { canvas, ctx, actualSpace } = createCanvas2D(width, height, wantDisplayP3);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, width, height, actualSpace };
}

async function decodeNative(
  blob: Blob,
  wantDisplayP3: boolean,
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; actualSpace: 'display-p3' | 'srgb' }> {
  // Modern browsers (including iOS Safari 15+ and Chrome) apply EXIF orientation automatically via imageOrientation: 'from-image'
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      try {
        const w = bitmap.width;
        const h = bitmap.height;
        if (w * h > MAX_SAFE_DECODE_PIXELS) {
          throw new Error(`图片像素超过浏览器安全上限（${w}×${h}）`);
        }
        const { canvas, ctx, actualSpace } = createCanvas2D(w, h, wantDisplayP3);
        ctx.drawImage(bitmap, 0, 0);
        return { canvas, width: w, height: h, actualSpace };
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to <img> element decode
    }
  }

  // Fallback via HTMLImageElement (also honors EXIF orientation on modern Safari/Chrome)
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('浏览器原生解码失败'));
      el.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) throw new Error('解码得到的图片尺寸无效');
    if (w * h > MAX_SAFE_DECODE_PIXELS) {
      throw new Error(`图片像素超过浏览器安全上限（${w}×${h}）`);
    }
    const { canvas, ctx, actualSpace } = createCanvas2D(w, h, wantDisplayP3);
    ctx.drawImage(img, 0, 0);
    return { canvas, width: w, height: h, actualSpace };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Lazy-loaded libheif WASM decoder for HEIC/HEIF on browsers without native HEIC support (e.g. Chrome/Firefox/Android).
 */
async function decodeHeicWithWasm(
  blob: Blob,
  wantDisplayP3: boolean,
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; actualSpace: 'display-p3' | 'srgb' }> {
  const mod = await import('libheif-js/wasm-bundle');
  const libheif = (mod.default ?? mod) as {
    HeifDecoder: new () => {
      decode: (data: Uint8Array) => Array<{
        get_width: () => number;
        get_height: () => number;
        display: (
          imgData: { data: Uint8ClampedArray; width: number; height: number },
          cb: (result: unknown) => void,
        ) => void;
      }>;
    };
  };

  const buffer = await blob.arrayBuffer();
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(new Uint8Array(buffer));
  if (!images || images.length === 0) {
    throw new Error('libheif WASM 未能从 HEIC 文件中解析出图像帧。');
  }

  const primary = images[0];
  const width = primary.get_width();
  const height = primary.get_height();
  if (width <= 0 || height <= 0) {
    throw new Error('HEIC 图像尺寸无效。');
  }

  const { canvas, ctx, actualSpace } = createCanvas2D(width, height, wantDisplayP3);
  const imageData = ctx.createImageData(width, height);
  await new Promise<void>((resolve, reject) => {
    primary.display(imageData, (displayData) => {
      if (!displayData) {
        reject(new Error('HEIC 像素渲染失败'));
        return;
      }
      resolve();
    });
  });

  ctx.putImageData(imageData, 0, 0);
  return { canvas, width, height, actualSpace };
}

/**
 * Decodes JPEG, PNG, WebP, HEIC, or Camera RAW with pre-decode ICC sniffing so Display P3
 * photos keep wide-gamut pixels intact, and automatically releases >12MP full-res canvases
 * after proxy generation to prevent iPhone Safari 24MP/48MP OOM crashes.
 */
export async function decodeImageFile(
  blob: Blob,
  fileName: string,
  proxyMaxEdge = 1800,
  onProgress?: (stage: string) => void,
): Promise<DecodedMedia> {
  const headerSlice = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const format = sniffImageFormat(headerSlice, fileName, blob.type || '');

  // Pre-inspect ICC/metadata BEFORE drawing to 2D canvas so Display P3 photos decode into a P3 canvas!
  const preMeta = await inspectMediaFile(blob, fileName, 0, 0);
  const wantDisplayP3 = preMeta.colorSpace === 'display-p3';

  let decoded: {
    canvas: HTMLCanvasElement;
    width: number;
    height: number;
    actualSpace: 'display-p3' | 'srgb';
  };
  let decodePath: 'native' | 'libheif-wasm' | 'libraw-wasm' = 'native';
  let rawExtraMeta: Awaited<ReturnType<typeof decodeCameraRaw>> | null = null;

  if (format === 'raw') {
    rawExtraMeta = await decodeCameraRaw(blob, {
      outputColorSpace: preMeta.colorSpace === 'adobe-rgb' ? 'adobe-rgb' : 'srgb',
      onProgress,
    });
    decoded = {
      canvas: rawExtraMeta.canvas,
      width: rawExtraMeta.width,
      height: rawExtraMeta.height,
      actualSpace: 'srgb',
    };
    decodePath = 'libraw-wasm';
  } else {
    try {
      decoded = await decodeNative(blob, wantDisplayP3);
    } catch (nativeErr) {
      if (format === 'heic') {
        try {
          onProgress?.('正在按需加载 libheif WASM 解码 HEIC...');
          decoded = await decodeHeicWithWasm(blob, wantDisplayP3);
          decodePath = 'libheif-wasm';
        } catch (wasmErr) {
          const msg = wasmErr instanceof Error ? wasmErr.message : String(wasmErr);
          throw new Error(`HEIC 解码失败（原生与 libheif WASM 均未成功）：${msg}`);
        }
      } else {
        const msg = nativeErr instanceof Error ? nativeErr.message : '不支持的格式或文件已损坏';
        throw new Error(`图片解码失败（${fileName}）：${msg}`);
      }
    }
  }

  const megapixels = Math.round(((decoded.width * decoded.height) / 1_000_000) * 10) / 10;
  const metadata: MediaMetadata = {
    ...preMeta,
    width: decoded.width,
    height: decoded.height,
    isHighRes: decoded.width * decoded.height > 16_000_000,
    notices: [...preMeta.notices],
  };

  if (wantDisplayP3 && decoded.actualSpace === 'display-p3') {
    metadata.notices.unshift('已启用 Display P3 广色域端到端解码与渲染管线（未裁剪至 sRGB）。');
  }

  if (decodePath === 'libheif-wasm') {
    metadata.notices.unshift('已通过本地 libheif WASM 引擎完成 HEIC 解码（纯前端，未上传文件）。');
  } else if (decodePath === 'libraw-wasm' && rawExtraMeta) {
    metadata.format = 'raw';
    metadata.colorSpace = rawExtraMeta.outputColorSpace;
    metadata.cameraMake = metadata.cameraMake || rawExtraMeta.meta.make;
    metadata.cameraModel = metadata.cameraModel || rawExtraMeta.meta.model;
    metadata.lensModel = metadata.lensModel || rawExtraMeta.meta.lens;
    metadata.iso = metadata.iso || (rawExtraMeta.meta.iso ? Math.round(rawExtraMeta.meta.iso) : undefined);
    if (!metadata.aperture && rawExtraMeta.meta.aperture) {
      metadata.aperture = `f/${Number(rawExtraMeta.meta.aperture.toFixed(1))}`;
    }
    if (!metadata.focalLength && rawExtraMeta.meta.focalLength) {
      metadata.focalLength = `${Math.round(rawExtraMeta.meta.focalLength)}mm`;
    }
    if (!metadata.shutterSpeed && rawExtraMeta.meta.shutter) {
      const sh = rawExtraMeta.meta.shutter;
      metadata.shutterSpeed = sh >= 1 ? `${Number(sh.toFixed(1))}s` : `1/${Math.round(1 / sh)}s`;
    }
    metadata.notices.unshift(
      rawExtraMeta.halfSizeUsed
        ? '已通过 LibRaw WASM Web Worker 完成真实 RAW 传感器半尺寸去马赛克解码（内存保护模式，未使用内嵌预览图）。'
        : '已通过 LibRaw WASM Web Worker 完成全分辨率真实 RAW 传感器 AHD 去马赛克解码（纯前端，未使用内嵌 JPEG 预览图）。',
    );
  }

  // Adaptive proxy size for high-MP mobile files (preserving Display P3 canvas color space!)
  const effectiveProxyEdge = metadata.isHighRes ? Math.min(proxyMaxEdge, 1600) : proxyMaxEdge;
  const proxy = createScaledCanvas(
    decoded.canvas,
    decoded.width,
    decoded.height,
    effectiveProxyEdge,
    decoded.actualSpace === 'display-p3',
  );

  // Memory protection for 24MP / 48MP mobile photos (>12MP):
  // Release the huge uncompressed RGBA canvas immediately and re-decode from blob on export!
  const shouldReleaseOriginal = decoded.width * decoded.height > RESIDENT_ORIGINAL_MAX_PIXELS;
  let residentOriginal: HTMLCanvasElement | null = decoded.canvas;
  if (shouldReleaseOriginal) {
    decoded.canvas.width = 0;
    decoded.canvas.height = 0;
    residentOriginal = null;
    metadata.notices.push(
      `已启用高像素内存保护（${megapixels}MP）：编辑期仅驻留代理画布，导出时按需全分辨率分块解码并即时释放内存。`,
    );
  }

  return {
    originalCanvas: residentOriginal,
    proxyCanvas: proxy.canvas,
    originalWidth: decoded.width,
    originalHeight: decoded.height,
    proxyWidth: proxy.width,
    proxyHeight: proxy.height,
    decodePath,
    canvasColorSpace: proxy.actualSpace,
    originalReleasedForMemory: shouldReleaseOriginal,
    metadata,
    blob,
  };
}

/**
 * Returns a full-resolution canvas for tiled export.
 * If the >12MP full-res canvas was released for mobile RAM safety, re-decodes on demand from the original Blob
 * and marks `shouldRelease: true` so the caller frees it immediately after export completes.
 */
export async function acquireFullResolutionCanvas(
  media: DecodedMedia,
  onProgress?: (stage: string) => void,
): Promise<{ canvas: HTMLCanvasElement; shouldRelease: boolean }> {
  if (media.originalCanvas && media.originalCanvas.width > 0 && media.originalCanvas.height > 0) {
    return { canvas: media.originalCanvas, shouldRelease: false };
  }

  onProgress?.(`正在按需解码全分辨率原图（${media.originalWidth}×${media.originalHeight}）...`);
  const wantDisplayP3 = media.canvasColorSpace === 'display-p3' || media.metadata.colorSpace === 'display-p3';

  if (media.decodePath === 'libraw-wasm') {
    const raw = await decodeCameraRaw(media.blob, {
      outputColorSpace: media.metadata.colorSpace === 'adobe-rgb' ? 'adobe-rgb' : 'srgb',
      onProgress,
    });
    return { canvas: raw.canvas, shouldRelease: true };
  }

  if (media.decodePath === 'libheif-wasm') {
    const heic = await decodeHeicWithWasm(media.blob, wantDisplayP3);
    return { canvas: heic.canvas, shouldRelease: true };
  }

  const native = await decodeNative(media.blob, wantDisplayP3);
  return { canvas: native.canvas, shouldRelease: true };
}

export function releaseDecodedMedia(media: DecodedMedia | null): void {
  if (!media) return;
  try {
    if (media.originalCanvas) {
      media.originalCanvas.width = 0;
      media.originalCanvas.height = 0;
    }
    media.proxyCanvas.width = 0;
    media.proxyCanvas.height = 0;
  } catch {
    // ignore cleanup errors
  }
}
