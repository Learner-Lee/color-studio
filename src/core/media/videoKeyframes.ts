export interface ExtractedKeyframe {
  id: string;
  timestampSec: number;
  label: string;
  dataUrl: string;
  width: number;
  height: number;
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const secs = Math.floor(rem);
  const tenths = Math.floor((rem - secs) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function computeUniformKeyframeTimestamps(durationSec: number, count: number): number[] {
  const safeCount = Math.max(1, Math.min(9, Math.round(count)));
  if (!Number.isFinite(durationSec) || durationSec <= 0.15) {
    return [0];
  }
  if (safeCount === 1) {
    return [Math.round(durationSec * 0.5 * 100) / 100];
  }
  const start = durationSec * 0.06;
  const end = durationSec * 0.94;
  const out: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = start + ((end - start) * i) / (safeCount - 1);
    out.push(Math.round(t * 100) / 100);
  }
  return out;
}

async function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (video.duration || timeSec) - 0.02), timeSec));
  if (Math.abs(video.currentTime - clamped) < 0.015 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = setTimeout(finish, 3000);
    video.addEventListener('seeked', finish);
    video.currentTime = clamped;
  });
}

function captureVideoFrameDataUrl(
  video: HTMLVideoElement,
  maxThumbWidth: number,
): { dataUrl: string; width: number; height: number } {
  const vw = Math.max(1, video.videoWidth);
  const vh = Math.max(1, video.videoHeight);
  const scale = Math.min(1, maxThumbWidth / vw);
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(video, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), width: w, height: h };
}

/**
 * Extracts evenly spaced or explicitly specified keyframes from a video Blob/ObjectURL
 * using an isolated offscreen video element so live viewport playback is never interrupted.
 */
export async function extractVideoKeyframes(
  objectUrl: string,
  durationSec: number,
  options: {
    count?: number;
    timestamps?: number[];
    maxThumbWidth?: number;
    onProgress?: (current: number, total: number) => void;
  } = {},
): Promise<ExtractedKeyframe[]> {
  const timestamps = options.timestamps?.length
    ? options.timestamps
    : computeUniformKeyframeTimestamps(durationSec, options.count ?? 4);
  const maxThumbWidth = options.maxThumbWidth ?? 640;

  const offVideo = document.createElement('video');
  offVideo.muted = true;
  offVideo.playsInline = true;
  offVideo.preload = 'auto';
  offVideo.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('关键帧抽帧解码超时')), 12_000);
      const ok = () => {
        clearTimeout(t);
        offVideo.removeEventListener('loadeddata', ok);
        offVideo.removeEventListener('error', fail);
        resolve();
      };
      const fail = () => {
        clearTimeout(t);
        offVideo.removeEventListener('loadeddata', ok);
        offVideo.removeEventListener('error', fail);
        reject(new Error('关键帧抽取失败'));
      };
      offVideo.addEventListener('loadeddata', ok);
      offVideo.addEventListener('error', fail);
      offVideo.load();
    });

    const frames: ExtractedKeyframe[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      await seekVideoTo(offVideo, ts);
      const snap = captureVideoFrameDataUrl(offVideo, maxThumbWidth);
      frames.push({
        id: `kf_${i}_${Math.round(ts * 100)}`,
        timestampSec: ts,
        label: formatTimecode(ts),
        dataUrl: snap.dataUrl,
        width: snap.width,
        height: snap.height,
      });
      options.onProgress?.(i + 1, timestamps.length);
    }
    return frames;
  } finally {
    offVideo.pause();
    offVideo.removeAttribute('src');
    offVideo.load();
  }
}

/**
 * Captures the exact currently displayed video frame for manual keyframe addition.
 */
export function captureManualKeyframe(
  video: HTMLVideoElement,
  maxThumbWidth = 640,
): ExtractedKeyframe {
  const ts = Math.round((video.currentTime || 0) * 100) / 100;
  const snap = captureVideoFrameDataUrl(video, maxThumbWidth);
  return {
    id: `kf_manual_${Date.now().toString(36)}`,
    timestampSec: ts,
    label: formatTimecode(ts),
    dataUrl: snap.dataUrl,
    width: snap.width,
    height: snap.height,
  };
}

/**
 * Renders a studio Contact Sheet JPEG stitching all extracted video keyframes with
 * frame indices and timestamps so multimodal AI can grade cross-shot consistency accurately.
 */
export async function buildVideoContactSheet(
  keyframes: ExtractedKeyframe[],
  options: {
    fileName?: string;
    profileLabel?: string;
    maxWidth?: number;
  } = {},
): Promise<{ blob: Blob; file: File; dataUrl: string; width: number; height: number }> {
  if (keyframes.length === 0) {
    throw new Error('请至少先抽取 1 张视频关键帧');
  }

  // Load images from keyframe data URLs
  const loadedImgs = await Promise.all(
    keyframes.map(
      (kf) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error(`无法加载关键帧 ${kf.label}`));
          img.src = kf.dataUrl;
        }),
    ),
  );

  const count = loadedImgs.length;
  const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const gap = 12;
  const pad = 16;
  const headerH = 38;

  const firstAspect = loadedImgs[0].naturalWidth / Math.max(1, loadedImgs[0].naturalHeight);
  const targetTotalW = Math.min(options.maxWidth ?? 1600, cols * 540 + pad * 2 + gap * (cols - 1));
  const cellW = Math.floor((targetTotalW - pad * 2 - gap * (cols - 1)) / cols);
  const cellH = Math.max(80, Math.round(cellW / firstAspect));
  const totalW = pad * 2 + cols * cellW + (cols - 1) * gap;
  const totalH = headerH + pad + rows * cellH + (rows - 1) * gap + pad;

  const canvas = document.createElement('canvas');
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0d0f14';
  ctx.fillRect(0, 0, totalW, totalH);

  // Header bar
  ctx.fillStyle = '#f4f4f5';
  ctx.font = '600 14px system-ui, -apple-system, sans-serif';
  const title = `AI Video Keyframe Contact Sheet · ${count} Frames${
    options.profileLabel ? ` · ${options.profileLabel}` : ''
  }`;
  ctx.fillText(title, pad, 25);

  loadedImgs.forEach((img, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cellW + gap);
    const y = headerH + row * (cellH + gap);

    ctx.drawImage(img, x, y, cellW, cellH);

    // Timestamp pill badge
    const badge = `#${idx + 1} · ${keyframes[idx].label}`;
    ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
    const textW = ctx.measureText(badge).width;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(x + 8, y + 8, textW + 14, 22);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(badge, x + 15, y + 23);
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('生成关键帧拼图失败'))),
      'image/jpeg',
      0.9,
    );
  });

  const stem = (options.fileName || 'video').replace(/\.[^.]+$/, '');
  const file = new File([blob], `${stem}_keyframes_sheet.jpg`, { type: 'image/jpeg' });
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);

  return { blob, file, dataUrl, width: totalW, height: totalH };
}
