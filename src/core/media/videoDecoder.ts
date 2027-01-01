import { inspectVideoFile, VideoMetadata } from './videoMetadata';

export interface DecodedVideoMedia {
  kind: 'video';
  file: File;
  blob: Blob;
  objectUrl: string;
  videoElement: HTMLVideoElement;
  posterCanvas: HTMLCanvasElement;
  originalWidth: number;
  originalHeight: number;
  durationSec: number;
  fps: number;
  metadata: VideoMetadata;
}

function captureFrameCanvas(video: HTMLVideoElement, maxEdge = 1280): HTMLCanvasElement {
  const vw = Math.max(1, video.videoWidth);
  const vh = Math.max(1, video.videoHeight);
  const scale = Math.min(1, maxEdge / Math.max(vw, vh));
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(video, 0, 0, w, h);
  }
  return canvas;
}

/**
 * Loads a local MP4 / MOV / WebM video file via ObjectURL into a playsInline HTMLVideoElement
 * for zero-upload real-time GPU frame grading, while inspecting exact container codecs & Log/HDR tags.
 */
export async function decodeVideoFile(
  file: File,
  onProgress?: (stage: string) => void,
): Promise<DecodedVideoMedia> {
  onProgress?.('正在解析视频容器编码与色彩配置...');
  const preMeta = await inspectVideoFile(file, file.name);

  if (preMeta.videoCodecFamily === 'prores') {
    // Still attempt browser playback (macOS Safari can decode some ProRes), but surface crisp error if browser rejects
    onProgress?.('检测到 Apple ProRes，正在尝试浏览器本地解码...');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = false;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = objectUrl;

  try {
    onProgress?.('正在加载视频首帧至 GPU...');
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('视频解码超时：浏览器可能不支持此视频编码格式（例如 HEVC/ProRes 在部分浏览器受限）。'));
      }, 18_000);

      const onLoadedData = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        const code = video.error?.code;
        const codecHint =
          preMeta.videoCodecFamily === 'prores'
            ? '当前浏览器不支持 Apple ProRes 解码，建议先转码为 H.264 / HEVC MP4。'
            : preMeta.videoCodecFamily === 'hevc'
              ? '当前浏览器未启用 HEVC (H.265) 硬件解码，建议在 Safari 或支持 HEVC 的设备上打开，或转为 H.264 MP4。'
              : `视频解码失败（MediaError code=${code ?? 'unknown'}），请检查文件是否完整或编码是否受浏览器支持。`;
        reject(new Error(codecHint));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        video.removeEventListener('loadeddata', onLoadedData);
        video.removeEventListener('error', onError);
      };

      video.addEventListener('loadeddata', onLoadedData);
      video.addEventListener('error', onError);
      video.load();
    });

    const width = video.videoWidth || preMeta.width;
    const height = video.videoHeight || preMeta.height;
    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : preMeta.durationSec;

    if (width <= 0 || height <= 0) {
      throw new Error('未能从该文件中解码出有效视频画面（可能仅包含音轨或编码不受支持）。');
    }

    // Ensure frame 0 is truly painted into decoder surface
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener('canplay', done);
          resolve();
        };
        video.addEventListener('canplay', done);
        setTimeout(done, 400);
      });
    }

    const posterCanvas = captureFrameCanvas(video, 1280);
    const fullMeta = await inspectVideoFile(file, file.name, { width, height, durationSec });

    return {
      kind: 'video',
      file,
      blob: file,
      objectUrl,
      videoElement: video,
      posterCanvas,
      originalWidth: width,
      originalHeight: height,
      durationSec,
      fps: fullMeta.fps,
      metadata: fullMeta,
    };
  } catch (err) {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function releaseDecodedVideo(videoMedia: DecodedVideoMedia | null): void {
  if (!videoMedia) return;
  try {
    videoMedia.videoElement.pause();
    videoMedia.videoElement.removeAttribute('src');
    videoMedia.videoElement.load();
    URL.revokeObjectURL(videoMedia.objectUrl);
    videoMedia.posterCanvas.width = 0;
    videoMedia.posterCanvas.height = 0;
  } catch {
    // ignore cleanup errors
  }
}
