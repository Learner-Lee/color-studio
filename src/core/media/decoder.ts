import { inspectMediaFile, MediaMetadata, sniffImageFormat } from './metadata';
import { decodeCameraRaw } from './rawDecoder';

export interface DecodedMedia {
  originalCanvas: HTMLCanvasElement;
  proxyCanvas: HTMLCanvasElement;
  originalWidth: number;
  originalHeight: number;
  proxyWidth: number;
  proxyHeight: number;
  decodePath: 'native' | 'libheif-wasm' | 'libraw-wasm';
  metadata: MediaMetadata;
  blob: Blob;
}

const MAX_SAFE_DECODE_PIXELS = 85_000_000; // ~85MP guard for browser stability

function createScaledCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, width, height };
}

async function decodeNative(blob: Blob): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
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
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法创建 2D 上下文');
        ctx.drawImage(bitmap, 0, 0);
        return { canvas, width: w, height: h };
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
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 2D 上下文');
    ctx.drawImage(img, 0, 0);
    return { canvas, width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Lazy-loaded libheif WASM decoder for HEIC/HEIF on browsers without native HEIC support (e.g. Chrome/Firefox/Android).
 */
async function decodeHeicWithWasm(
  blob: Blob,
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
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

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 HEIC 输出 Canvas');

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
  return { canvas, width, height };
}

/**
 * Decodes JPEG, PNG, WebP, or HEIC (native Safari first, libheif WASM fallback) into
 * both an upright full-resolution canvas and a fast proxy canvas for mobile-friendly GPU editing.
 */
export async function decodeImageFile(
  blob: Blob,
  fileName: string,
  proxyMaxEdge = 1800,
  onProgress?: (stage: string) => void,
): Promise<DecodedMedia> {
  const headerSlice = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const format = sniffImageFormat(headerSlice, fileName, blob.type || '');

  let decoded: { canvas: HTMLCanvasElement; width: number; height: number };
  let decodePath: 'native' | 'libheif-wasm' | 'libraw-wasm' = 'native';
  let rawExtraMeta: Awaited<ReturnType<typeof decodeCameraRaw>> | null = null;

  if (format === 'raw') {
    rawExtraMeta = await decodeCameraRaw(blob, {
      outputColorSpace: 'srgb',
      onProgress,
    });
    decoded = {
      canvas: rawExtraMeta.canvas,
      width: rawExtraMeta.width,
      height: rawExtraMeta.height,
    };
    decodePath = 'libraw-wasm';
  } else {
    try {
      decoded = await decodeNative(blob);
    } catch (nativeErr) {
      if (format === 'heic') {
        try {
          onProgress?.('正在按需加载 libheif WASM 解码 HEIC...');
          decoded = await decodeHeicWithWasm(blob);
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

  const metadata = await inspectMediaFile(blob, fileName, decoded.width, decoded.height);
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

  // Adaptive proxy size for high-MP mobile files
  const effectiveProxyEdge = metadata.isHighRes ? Math.min(proxyMaxEdge, 1600) : proxyMaxEdge;
  const proxy = createScaledCanvas(decoded.canvas, decoded.width, decoded.height, effectiveProxyEdge);

  return {
    originalCanvas: decoded.canvas,
    proxyCanvas: proxy.canvas,
    originalWidth: decoded.width,
    originalHeight: decoded.height,
    proxyWidth: proxy.width,
    proxyHeight: proxy.height,
    decodePath,
    metadata,
    blob,
  };
}

export function releaseDecodedMedia(media: DecodedMedia | null): void {
  if (!media) return;
  try {
    media.originalCanvas.width = 0;
    media.originalCanvas.height = 0;
    media.proxyCanvas.width = 0;
    media.proxyCanvas.height = 0;
  } catch {
    // ignore cleanup errors
  }
}
