/// <reference lib="webworker" />

import createLibRawModule from 'libraw-wasm-nothread/dist/libraw.js';
import librawWasmUrl from 'libraw-wasm-nothread/dist/libraw.wasm?url';
import type { LibRawSettings } from 'libraw-wasm-nothread';

export interface RawWorkerRequest {
  id: number;
  buffer: ArrayBuffer;
  settings: LibRawSettings;
}

export interface RawWorkerProgress {
  id: number;
  type: 'progress';
  stage: string;
}

export interface RawWorkerSuccess {
  id: number;
  type: 'result';
  width: number;
  height: number;
  bits: number;
  rgba: Uint8ClampedArray;
  meta: {
    make?: string;
    model?: string;
    lens?: string;
    iso?: number;
    shutter?: number;
    aperture?: number;
    focalLength?: number;
    timestamp?: number;
    rawWidth?: number;
    rawHeight?: number;
  };
}

export interface RawWorkerError {
  id: number;
  type: 'error';
  message: string;
}

type RawWorkerMessage = RawWorkerProgress | RawWorkerSuccess | RawWorkerError;

let modulePromise: ReturnType<typeof createLibRawModule> | null = null;

function getLibRawModule() {
  if (!modulePromise) {
    modulePromise = createLibRawModule({
      locateFile: () => librawWasmUrl,
    });
  }
  return modulePromise;
}

self.onmessage = async (event: MessageEvent<RawWorkerRequest>) => {
  const { id, buffer, settings } = event.data;
  const post = (msg: RawWorkerMessage, transfer?: Transferable[]) => {
    if (transfer && transfer.length > 0) {
      self.postMessage(msg, transfer);
    } else {
      self.postMessage(msg);
    }
  };

  try {
    post({ id, type: 'progress', stage: '正在初始化 LibRaw WASM 解码核心...' });
    const mod = await getLibRawModule();
    const raw = new mod.LibRaw() as unknown as {
      open(bytes: Uint8Array, settings?: LibRawSettings): void;
      metadata(fullOutput?: boolean): unknown;
      imageData(): { width: number; height: number; colors: number; bits: number; data: Uint8Array | Uint16Array };
      delete?: () => void;
    };

    try {
      post({ id, type: 'progress', stage: '正在解析相机 RAW 传感器数据...' });
      const bytes = new Uint8Array(buffer);
      raw.open(bytes, settings);

      const rawMeta = raw.metadata(true) as unknown as Record<string, unknown> | undefined;

      post({ id, type: 'progress', stage: '正在执行 AHD 去马赛克与色彩矩阵还原...' });
      // Strictly calls imageData() (real dcraw_process sensor demosaic), NEVER thumbnailData()!
      const img = raw.imageData();
      if (!img || !img.data || img.width <= 0 || img.height <= 0) {
        throw new Error('LibRaw 未能从传感器数据中还原出有效像素（可能是不支持的专有压缩格式）。');
      }

      const { width, height, colors, bits, data } = img;
      const pixelCount = width * height;
      const rgba = new Uint8ClampedArray(pixelCount * 4);
      const is16Bit = bits === 16 || data instanceof Uint16Array;

      if (colors >= 3) {
        if (is16Bit) {
          const src16 = data as Uint16Array;
          for (let i = 0; i < pixelCount; i++) {
            const si = i * colors;
            const di = i * 4;
            rgba[di] = Math.min(255, Math.round((src16[si] / 65535) * 255));
            rgba[di + 1] = Math.min(255, Math.round((src16[si + 1] / 65535) * 255));
            rgba[di + 2] = Math.min(255, Math.round((src16[si + 2] / 65535) * 255));
            rgba[di + 3] = 255;
          }
        } else {
          const src8 = data as Uint8Array;
          for (let i = 0; i < pixelCount; i++) {
            const si = i * colors;
            const di = i * 4;
            rgba[di] = src8[si];
            rgba[di + 1] = src8[si + 1];
            rgba[di + 2] = src8[si + 2];
            rgba[di + 3] = 255;
          }
        }
      } else {
        // Monochrome sensor (colors === 1)
        for (let i = 0; i < pixelCount; i++) {
          const v = is16Bit
            ? Math.min(255, Math.round(((data as Uint16Array)[i] / 65535) * 255))
            : (data as Uint8Array)[i];
          const di = i * 4;
          rgba[di] = v;
          rgba[di + 1] = v;
          rgba[di + 2] = v;
          rgba[di + 3] = 255;
        }
      }

      const extractStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
      const extractNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
      const lensObj = rawMeta?.lens as Record<string, unknown> | undefined;

      post(
        {
          id,
          type: 'result',
          width,
          height,
          bits,
          rgba,
          meta: {
            make: extractStr(rawMeta?.camera_make) ?? extractStr(rawMeta?.normalized_make) ?? extractStr(rawMeta?.make),
            model: extractStr(rawMeta?.camera_model) ?? extractStr(rawMeta?.normalized_model) ?? extractStr(rawMeta?.model),
            lens: extractStr(lensObj?.Lens) ?? extractStr(rawMeta?.lens),
            iso: extractNum(rawMeta?.iso_speed),
            shutter: extractNum(rawMeta?.shutter),
            aperture: extractNum(rawMeta?.aperture),
            focalLength: extractNum(rawMeta?.focal_len),
            timestamp: extractNum(rawMeta?.timestamp),
            rawWidth: extractNum(rawMeta?.raw_width),
            rawHeight: extractNum(rawMeta?.raw_height),
          },
        },
        [rgba.buffer],
      );
    } finally {
      raw.delete?.();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    post({ id, type: 'error', message: msg });
  }
};
