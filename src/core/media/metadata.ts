import exifr from 'exifr';

export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'raw' | 'unknown';
export type DetectedColorSpace = 'srgb' | 'display-p3' | 'adobe-rgb' | 'unknown';

export interface MediaMetadata {
  fileName: string;
  fileSize: number;
  mimeType: string;
  format: DetectedImageFormat;
  width: number;
  height: number;
  orientation: number;
  colorSpace: DetectedColorSpace;
  iccProfileName: string | null;
  iccProfileBytes: Uint8Array | null;
  exifApp1Bytes: Uint8Array | null;
  hasHdrGainMap: boolean;
  hasGps: boolean;
  isHighRes: boolean;
  cameraMake?: string;
  cameraModel?: string;
  lensModel?: string;
  focalLength?: string;
  aperture?: string;
  shutterSpeed?: string;
  iso?: number;
  dateTimeOriginal?: string;
  notices: string[];
}

const RAW_EXTENSIONS = new Set([
  'dng',
  'arw',
  'cr2',
  'cr3',
  'nef',
  'nrw',
  'raf',
  'rw2',
  'orf',
  'pef',
  'srw',
  'iiq',
  '3fr',
  'erf',
  'kdc',
  'mos',
  'mrw',
  'sr2',
  'srf',
  'x3f',
]);

export const SUPPORTED_IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
  '.dng',
  '.arw',
  '.cr2',
  '.cr3',
  '.nef',
  '.raf',
  '.rw2',
  '.orf',
  '.pef',
  '.srw',
];

export function sniffImageFormat(bytes: Uint8Array, fileName: string, mimeType: string): DetectedImageFormat {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (RAW_EXTENSIONS.has(ext)) return 'raw';

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'crx ') return 'raw'; // Canon CR3 ISOBMFF
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'].includes(brand)) {
      return 'heic';
    }
  }
  // Fujifilm RAF magic "FUJIFILMCCD-RAW"
  if (bytes.length >= 15 && String.fromCharCode(...bytes.subarray(0, 8)) === 'FUJIFILM') {
    return 'raw';
  }
  if (ext === 'heic' || ext === 'heif' || /heic|heif/i.test(mimeType)) return 'heic';
  if (ext === 'jpg' || ext === 'jpeg' || mimeType === 'image/jpeg') return 'jpeg';
  if (ext === 'png' || mimeType === 'image/png') return 'png';
  if (ext === 'webp' || mimeType === 'image/webp') return 'webp';
  return 'unknown';
}

/**
 * Extracts raw APP1 EXIF segment and reassembled APP2 ICC_PROFILE bytes from a JPEG stream.
 */
export function extractJpegSegments(bytes: Uint8Array): {
  exifApp1: Uint8Array | null;
  iccProfile: Uint8Array | null;
  hasGainMapMarker: boolean;
} {
  let exifApp1: Uint8Array | null = null;
  const iccChunks = new Map<number, Uint8Array>();
  let iccTotalChunks = 0;
  let hasGainMapMarker = false;

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { exifApp1, iccProfile: null, hasGainMapMarker };
  }

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    // Skip padding 0xFF bytes
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];

    // SOS (0xDA) or EOI (0xD9) -> stop scanning metadata headers
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) break;

    const payloadStart = offset + 2;
    const payloadEnd = offset + segLen;
    const payload = bytes.subarray(payloadStart, payloadEnd);

    // APP1 (0xE1): EXIF or XMP
    if (marker === 0xe1 && payload.length >= 6) {
      if (
        !exifApp1 &&
        payload[0] === 0x45 && // E
        payload[1] === 0x78 && // x
        payload[2] === 0x69 && // i
        payload[3] === 0x66 && // f
        payload[4] === 0x00 &&
        payload[5] === 0x00
      ) {
        exifApp1 = new Uint8Array(payload);
      } else {
        // Check XMP for HDR Gain Map namespace (hdrgm / apple gainmap / ISO 21496-1)
        const xmpText = decodeAsciiSafe(payload.subarray(0, Math.min(payload.length, 4096)));
        if (/hdrgm:|GainMap|HDRGainMap|urn:iso:std:iso:ts:21496/i.test(xmpText)) {
          hasGainMapMarker = true;
        }
      }
    }

    // APP2 (0xE2): ICC_PROFILE or MPF
    if (marker === 0xe2 && payload.length > 14) {
      const sig = decodeAsciiSafe(payload.subarray(0, 12));
      if (sig === 'ICC_PROFILE\0') {
        const seqNo = payload[12];
        const total = payload[13];
        if (seqNo >= 1 && total >= 1 && seqNo <= total) {
          iccTotalChunks = total;
          iccChunks.set(seqNo, payload.subarray(14));
        }
      }
    }

    offset = payloadEnd;
  }

  let iccProfile: Uint8Array | null = null;
  if (iccTotalChunks > 0 && iccChunks.size === iccTotalChunks) {
    let totalBytes = 0;
    for (let i = 1; i <= iccTotalChunks; i++) {
      totalBytes += iccChunks.get(i)?.length ?? 0;
    }
    iccProfile = new Uint8Array(totalBytes);
    let pos = 0;
    for (let i = 1; i <= iccTotalChunks; i++) {
      const chunk = iccChunks.get(i)!;
      iccProfile.set(chunk, pos);
      pos += chunk.length;
    }
  }

  return { exifApp1, iccProfile, hasGainMapMarker };
}

function decodeAsciiSafe(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

function detectHeicGainMap(bytes: Uint8Array): boolean {
  // Scan first 64KB of ISOBMFF box structure for Apple / ISO 21496-1 gain map auxiliary URN
  const slice = bytes.subarray(0, Math.min(bytes.length, 65536));
  const text = decodeAsciiSafe(slice);
  return /hdrgainmap|urn:iso:std:iso:ts:21496|tmap/i.test(text);
}

function classifyColorSpace(iccName: string | null, exifColorSpace?: unknown): DetectedColorSpace {
  const combined = `${iccName ?? ''} ${String(exifColorSpace ?? '')}`.toLowerCase();
  if (/display\s*p3|dci-p3|apple.*p3|\bp3\b/.test(combined)) return 'display-p3';
  if (/adobe\s*rgb/.test(combined)) return 'adobe-rgb';
  if (/srgb|61966/.test(combined)) return 'srgb';
  if (exifColorSpace === 1) return 'srgb';
  return 'srgb';
}

function formatExposureTime(val: unknown): string | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return undefined;
  if (val >= 1) return `${Number(val.toFixed(1))}s`;
  const denom = Math.round(1 / val);
  return `1/${denom}s`;
}

export async function inspectMediaFile(
  file: Blob,
  fileName: string,
  decodedWidth: number,
  decodedHeight: number,
): Promise<MediaMetadata> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const mimeType = file.type || '';
  const format = sniffImageFormat(bytes, fileName, mimeType);
  const notices: string[] = [];

  let exifApp1Bytes: Uint8Array | null = null;
  let iccProfileBytes: Uint8Array | null = null;
  let hasHdrGainMap = false;

  if (format === 'jpeg') {
    const segs = extractJpegSegments(bytes);
    exifApp1Bytes = segs.exifApp1;
    iccProfileBytes = segs.iccProfile;
    hasHdrGainMap = segs.hasGainMapMarker;
  } else if (format === 'heic') {
    hasHdrGainMap = detectHeicGainMap(bytes);
  }

  let parsed: Record<string, unknown> = {};
  try {
    const raw = await exifr.parse(buffer, {
      tiff: true,
      exif: true,
      gps: true,
      icc: true,
      xmp: false,
      jfif: false,
      ihdr: false,
      mergeOutput: true,
      translateValues: false,
    });
    if (raw && typeof raw === 'object') {
      parsed = raw as Record<string, unknown>;
    }
  } catch {
    // Non-fatal: some PNG/WebP or stripped JPEGs have no EXIF
  }

  const iccProfileName =
    typeof parsed.ProfileDescription === 'string'
      ? parsed.ProfileDescription.trim()
      : iccProfileBytes
        ? inferIccNameFromBytes(iccProfileBytes)
        : null;

  const colorSpace = classifyColorSpace(iccProfileName, parsed.ColorSpace);
  const hasGps = Boolean(
    parsed.latitude !== undefined ||
      parsed.longitude !== undefined ||
      parsed.GPSLatitude !== undefined,
  );
  const orientation = typeof parsed.Orientation === 'number' ? parsed.Orientation : 1;
  const isHighRes = decodedWidth * decodedHeight >= 16_000_000;

  if (colorSpace === 'display-p3') {
    notices.push('检测到 Display P3 广色域：支持广色域预览并在导出 JPEG/PNG 时保留原始 ICC 配置。');
  } else if (colorSpace === 'adobe-rgb') {
    notices.push('检测到 Adobe RGB 色域：当前以工作色彩空间预览，导出保留原始 ICC 配置。');
  }
  if (hasHdrGainMap) {
    notices.push('检测到 HDR 增益图（Gain Map）：当前 Phase 1 使用 SDR 浮点管线调色，原始文件不受影响。');
  }
  if (isHighRes) {
    notices.push(
      `高分辨率素材（${decodedWidth}×${decodedHeight}）：预览自动启用代理加速，导出使用原分辨率分块渲染。`,
    );
  }
  if (hasGps) {
    notices.push('检测到 GPS 位置信息：导出时可一键勾选移除地理位置保护隐私。');
  }

  return {
    fileName,
    fileSize: file.size,
    mimeType: mimeType || `image/${format === 'unknown' ? 'jpeg' : format}`,
    format,
    width: decodedWidth,
    height: decodedHeight,
    orientation,
    colorSpace,
    iccProfileName,
    iccProfileBytes,
    exifApp1Bytes,
    hasHdrGainMap,
    hasGps,
    isHighRes,
    cameraMake: typeof parsed.Make === 'string' ? parsed.Make.trim() : undefined,
    cameraModel: typeof parsed.Model === 'string' ? parsed.Model.trim() : undefined,
    lensModel: typeof parsed.LensModel === 'string' ? parsed.LensModel.trim() : undefined,
    focalLength:
      typeof parsed.FocalLength === 'number' ? `${Math.round(parsed.FocalLength)}mm` : undefined,
    aperture:
      typeof parsed.FNumber === 'number' ? `f/${Number(parsed.FNumber.toFixed(1))}` : undefined,
    shutterSpeed: formatExposureTime(parsed.ExposureTime),
    iso: typeof parsed.ISO === 'number' ? Math.round(parsed.ISO) : undefined,
    dateTimeOriginal:
      parsed.DateTimeOriginal instanceof Date
        ? parsed.DateTimeOriginal.toISOString().slice(0, 19).replace('T', ' ')
        : typeof parsed.DateTimeOriginal === 'string'
          ? parsed.DateTimeOriginal
          : undefined,
    notices,
  };
}

function inferIccNameFromBytes(bytes: Uint8Array): string | null {
  const ascii = decodeAsciiSafe(bytes.subarray(0, Math.min(bytes.length, 2048)));
  if (/Display P3/i.test(ascii)) return 'Display P3';
  if (/Adobe RGB/i.test(ascii)) return 'Adobe RGB (1998)';
  if (/sRGB/i.test(ascii)) return 'sRGB IEC61966-2.1';
  return null;
}
