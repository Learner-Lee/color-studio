import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { ParsedCubeLut } from '../color/cubeLut';
import { generateBeforeAfterCollage } from '../media/aiHandoff';
import { DecodedMedia } from '../media/decoder';
import { DecodedVideoMedia } from '../media/videoDecoder';
import { buildVideoContactSheet, ExtractedKeyframe } from '../media/videoKeyframes';
import { AiAttachmentRole, AiImageAttachment } from './types';

export const MAX_BYOK_IMAGE_EDGE = 1280;
export const MAX_BYOK_ATTACHMENT_BYTES = 2.5 * 1024 * 1024; // 2.5 MB safety cap

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('读取压缩图片 Base64 失败'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取压缩图片失败'));
    reader.readAsDataURL(blob);
  });
}

function extractRawBase64(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Re-encodes any canvas to a lightweight EXIF/GPS-stripped JPEG attachment for BYOK vision APIs.
 * Drawing onto an offscreen canvas guarantees zero original EXIF, GPS, or MakerNote bytes survive.
 */
export async function encodeCanvasToPrivacyAttachment(
  source: HTMLCanvasElement | HTMLVideoElement | ImageBitmap,
  sourceWidth: number,
  sourceHeight: number,
  role: AiAttachmentRole,
  label: string,
  maxEdge = MAX_BYOK_IMAGE_EDGE,
  quality = 0.85,
): Promise<AiImageAttachment> {
  const longest = Math.max(1, sourceWidth, sourceHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const w = Math.max(1, Math.round(sourceWidth * scale));
  const h = Math.max(1, Math.round(sourceHeight * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('无法创建隐私压缩 Canvas');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);

  const blob = await new Promise<Blob>((resolve, reject) => {
    out.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('生成压缩分析图失败'))),
      'image/jpeg',
      quality,
    );
  });

  out.width = 0;
  out.height = 0;

  const dataUrl = await blobToDataUrl(blob);
  const base64Data = extractRawBase64(dataUrl);

  const att: AiImageAttachment = {
    id: `att_${role}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    role,
    label,
    mimeType: 'image/jpeg',
    base64Data,
    dataUrl,
    width: w,
    height: h,
    byteSize: blob.size,
    exifStripped: true,
  };

  verifyAttachmentPrivacy(att);
  return att;
}

/**
 * Verifies privacy & payload bounds before any BYOK network request leaves the browser.
 */
export function verifyAttachmentPrivacy(att: AiImageAttachment): void {
  if (!att.exifStripped) {
    throw new Error('隐私校验失败：拒绝发送未经 EXIF/GPS 剥离的图像附件');
  }
  if (att.mimeType !== 'image/jpeg') {
    throw new Error(`隐私校验失败：仅允许发送重编码后的 JPEG 分析图（收到 ${att.mimeType}）`);
  }
  // Allow Contact Sheets up to 1600px width (e.g. 2x2 or 3x2 grid) and before/after collages up to 1500px
  const maxAllowedEdge =
    att.role === 'video_contact_sheet' || att.role === 'before_after_collage' ? 1680 : 1400;
  if (att.width > maxAllowedEdge || att.height > maxAllowedEdge) {
    throw new Error(
      `隐私校验失败：附件尺寸 ${att.width}×${att.height} 超出分析图上限（拒绝外发原分辨率素材）`,
    );
  }
  if (att.byteSize > MAX_BYOK_ATTACHMENT_BYTES) {
    throw new Error(
      `隐私校验失败：附件体积 ${(att.byteSize / 1024 / 1024).toFixed(2)} MB 超出 2.5 MB 上限`,
    );
  }
  if (!att.base64Data || att.base64Data.length < 32) {
    throw new Error('图像附件数据为空');
  }
}

/**
 * Prepares the compressed primary visual attachment for either a photo (<=1280px JPEG)
 * or a video (multi-frame Contact Sheet JPEG). Never touches original full-res File blobs.
 */
export async function prepareSourceAiAttachment(
  media: DecodedMedia | null,
  videoMedia: DecodedVideoMedia | null,
  videoKeyframes: ExtractedKeyframe[],
  ensureVideoKeyframes?: () => Promise<ExtractedKeyframe[]>,
): Promise<AiImageAttachment> {
  if (videoMedia) {
    const frames =
      videoKeyframes.length > 0
        ? videoKeyframes
        : ensureVideoKeyframes
          ? await ensureVideoKeyframes()
          : [];

    if (frames.length > 0) {
      const sheet = await buildVideoContactSheet(frames, {
        fileName: videoMedia.metadata.fileName,
        profileLabel: videoMedia.metadata.colorSpaceLabel,
      });
      const dataUrl = await blobToDataUrl(sheet.file);
      const att: AiImageAttachment = {
        id: `att_sheet_${Date.now().toString(36)}`,
        role: 'video_contact_sheet',
        label: `视频关键帧 Contact Sheet（${frames.length} 帧）`,
        mimeType: 'image/jpeg',
        base64Data: extractRawBase64(dataUrl),
        dataUrl,
        width: sheet.width,
        height: sheet.height,
        byteSize: sheet.file.size,
        exifStripped: true,
      };
      verifyAttachmentPrivacy(att);
      return att;
    }

    // Fallback: single current frame from HTMLVideoElement
    const v = videoMedia.videoElement;
    return encodeCanvasToPrivacyAttachment(
      v,
      v.videoWidth || videoMedia.originalWidth,
      v.videoHeight || videoMedia.originalHeight,
      'video_contact_sheet',
      '当前视频帧预览（已压缩去元数据）',
      MAX_BYOK_IMAGE_EDGE,
    );
  }

  if (!media) {
    throw new Error('请先导入一张照片或一段视频');
  }

  return encodeCanvasToPrivacyAttachment(
    media.proxyCanvas,
    media.proxyCanvas.width,
    media.proxyCanvas.height,
    'source_photo',
    '原图轻量化分析预览（≤1280px · 无 EXIF/GPS）',
    MAX_BYOK_IMAGE_EDGE,
  );
}

/**
 * Compresses & strips EXIF/GPS from a user-selected style reference image file locally.
 */
export async function prepareReferenceAiAttachment(
  file: File,
  maxEdge = 1024,
): Promise<AiImageAttachment> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      return await encodeCanvasToPrivacyAttachment(
        bitmap,
        bitmap.width,
        bitmap.height,
        'reference_photo',
        `风格参考图：${file.name}（已压缩去元数据）`,
        maxEdge,
        0.84,
      );
    } finally {
      bitmap.close();
    }
  }

  // Fallback for environments without createImageBitmap
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解码参考图'));
      el.src = url;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    c.getContext('2d')!.drawImage(img, 0, 0);
    try {
      return await encodeCanvasToPrivacyAttachment(
        c,
        c.width,
        c.height,
        'reference_photo',
        `风格参考图：${file.name}（已压缩去元数据）`,
        maxEdge,
        0.84,
      );
    } finally {
      c.width = 0;
      c.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Generates a side-by-side BEFORE | AFTER JPEG attachment for conversational iterative refinement.
 */
export async function prepareBeforeAfterAiAttachment(
  media: DecodedMedia | null,
  videoMedia: DecodedVideoMedia | null,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
): Promise<AiImageAttachment> {
  let sourceCanvas: HTMLCanvasElement;
  let shouldCleanup = false;
  let fileName = 'frame';

  if (media) {
    sourceCanvas = media.proxyCanvas;
    fileName = media.metadata.fileName;
  } else if (videoMedia) {
    const v = videoMedia.videoElement;
    const w = Math.max(2, v.videoWidth || videoMedia.originalWidth);
    const h = Math.max(2, v.videoHeight || videoMedia.originalHeight);
    sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = w;
    sourceCanvas.height = h;
    sourceCanvas.getContext('2d')!.drawImage(v, 0, 0, w, h);
    shouldCleanup = true;
    fileName = videoMedia.metadata.fileName;
  } else {
    throw new Error('请先导入素材后再生成对比图');
  }

  try {
    const file = await generateBeforeAfterCollage(
      sourceCanvas,
      adjustments,
      transform,
      lut,
      fileName,
      640,
    );
    const dataUrl = await blobToDataUrl(file);
    // Measure actual collage dimensions
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve({ width: 1288, height: 674 });
      img.src = dataUrl;
    });

    const att: AiImageAttachment = {
      id: `att_ba_${Date.now().toString(36)}`,
      role: 'before_after_collage',
      label: '当前调色 BEFORE | AFTER 对比图（无 EXIF/GPS）',
      mimeType: 'image/jpeg',
      base64Data: extractRawBase64(dataUrl),
      dataUrl,
      width: dims.width,
      height: dims.height,
      byteSize: file.size,
      exifStripped: true,
    };
    verifyAttachmentPrivacy(att);
    return att;
  } finally {
    if (shouldCleanup) {
      sourceCanvas.width = 0;
      sourceCanvas.height = 0;
    }
  }
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
