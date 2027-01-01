import type { LibRawSettings } from 'libraw-wasm-nothread';
import type {
  RawWorkerError,
  RawWorkerProgress,
  RawWorkerRequest,
  RawWorkerSuccess,
} from './rawDecode.worker';

export interface RawDecodeOptions {
  /** 1 = sRGB, 2 = Adobe RGB (1998) */
  outputColorSpace?: 'srgb' | 'adobe-rgb';
  halfSize?: boolean;
  onProgress?: (stage: string) => void;
}

export interface RawDecodeOutput {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  outputColorSpace: 'srgb' | 'adobe-rgb';
  halfSizeUsed: boolean;
  meta: RawWorkerSuccess['meta'];
}

let reqSeq = 1;

function runWorkerOnce(
  buffer: ArrayBuffer,
  settings: LibRawSettings,
  onProgress?: (stage: string) => void,
): Promise<RawWorkerSuccess> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./rawDecode.worker.ts', import.meta.url), {
      type: 'module',
    });
    const id = reqSeq++;

    const cleanup = () => {
      worker.terminate();
    };

    worker.onmessage = (event: MessageEvent<RawWorkerProgress | RawWorkerSuccess | RawWorkerError>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.stage);
      } else if (msg.type === 'result') {
        cleanup();
        resolve(msg);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'LibRaw Web Worker 执行异常'));
    };

    const req: RawWorkerRequest = { id, buffer, settings };
    worker.postMessage(req, [buffer]);
  });
}

/**
 * Decodes camera RAW / DNG / Apple ProRAW / ARW / CR2 / CR3 / NEF / RAF / RW2
 * via genuine LibRaw 0.22.1 WASM inside an isolated Web Worker (never uses embedded JPEG thumbnails).
 * Automatically releases the Worker & WASM heap immediately after decode.
 */
export async function decodeCameraRaw(
  blob: Blob,
  options: RawDecodeOptions = {},
): Promise<RawDecodeOutput> {
  if (typeof Worker === 'undefined') {
    throw new Error('当前运行环境不支持 Web Worker，无法启动 LibRaw WASM 解码器。');
  }

  const targetSpace = options.outputColorSpace ?? 'srgb';
  const baseSettings: LibRawSettings = {
    useCameraWb: true,
    useCameraMatrix: 1,
    highlight: 2, // Blend highlight recovery
    userQual: 3, // AHD demosaic
    outputColor: targetSpace === 'adobe-rgb' ? 2 : 1,
    outputBps: 8,
    halfSize: Boolean(options.halfSize),
    userFlip: -1, // Honor camera orientation tag
    noAutoBright: false,
  };

  let res: RawWorkerSuccess;
  let halfSizeUsed = Boolean(options.halfSize);

  try {
    const buf = await blob.arrayBuffer();
    res = await runWorkerOnce(buf, baseSettings, options.onProgress);
  } catch (err) {
    // If full-resolution decode OOMs on mobile high-MP RAW, retry honestly at halfSize (still real sensor demosaic!)
    const msg = err instanceof Error ? err.message : String(err);
    if (!halfSizeUsed && /memory|oom|allocation|abort/i.test(msg)) {
      options.onProgress?.('检测到内存受限，正切换至半尺寸真实 RAW 传感器解码...');
      halfSizeUsed = true;
      const buf2 = await blob.arrayBuffer();
      res = await runWorkerOnce(buf2, { ...baseSettings, halfSize: true }, options.onProgress);
    } else {
      throw new Error(
        `LibRaw WASM 真实 RAW 解码失败：${msg}（本应用绝不使用内嵌缩略图冒充处理；若为最新机型无损压缩 CR3/HE-NEF，可先转为标准 DNG）。`,
      );
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = res.width;
  canvas.height = res.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 RAW 输出画布上下文');
  const copy = new Uint8ClampedArray(res.rgba.byteLength);
  copy.set(res.rgba);
  ctx.putImageData(new ImageData(copy, res.width, res.height), 0, 0);

  return {
    canvas,
    width: res.width,
    height: res.height,
    outputColorSpace: targetSpace,
    halfSizeUsed,
    meta: res.meta,
  };
}
