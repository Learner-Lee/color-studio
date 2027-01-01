import { createFile, DataStream } from 'mp4box';
import { InputColorProfile } from '../cgp/types';

export type VideoContainerFormat = 'mp4' | 'mov' | 'webm' | 'unknown';
export type VideoCodecFamily = 'h264' | 'hevc' | 'prores' | 'vp9' | 'av1' | 'unknown';

export interface VideoMetadata {
  fileName: string;
  fileSize: number;
  mimeType: string;
  container: VideoContainerFormat;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  durationSec: number;
  fps: number;
  nbVideoSamples: number;
  bitrateKbps: number;
  videoCodec: string;
  videoCodecFamily: VideoCodecFamily;
  hasAudio: boolean;
  audioCodec: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
  audioPassthroughSupported: boolean;
  colorPrimaries: number | null; // ISO/IEC 23091-2: 1=BT.709, 9=BT.2020, 12=P3
  transferCharacteristics: number | null; // 1=BT.709, 13=sRGB, 16=PQ(ST2084), 18=HLG
  matrixCoefficients: number | null;
  detectedProfile: InputColorProfile;
  colorSpaceLabel: string;
  is4k: boolean;
  isHdr: boolean;
  notices: string[];
}

export const SUPPORTED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm'];

const VIDEO_EXT_SET = new Set(['mp4', 'mov', 'm4v', 'webm']);

export function isVideoFile(fileName: string, mimeType = ''): boolean {
  if (mimeType.startsWith('video/')) return true;
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXT_SET.has(ext);
}

export function sniffVideoContainer(bytes: Uint8Array, fileName: string, mimeType = ''): VideoContainerFormat {
  // EBML magic for WebM/MKV: 0x1A 0x45 0xDF 0xA3
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'webm';
  }
  // ISO BMFF ftyp box at bytes 4..7
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'qt  ') return 'mov';
    return 'mp4';
  }
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'mov') return 'mov';
  if (ext === 'mp4' || ext === 'm4v') return 'mp4';
  if (ext === 'webm' || mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('quicktime')) return 'mov';
  if (mimeType.includes('mp4')) return 'mp4';
  return 'unknown';
}

export function classifyVideoCodecFamily(codec: string): VideoCodecFamily {
  const c = codec.toLowerCase();
  if (c.startsWith('avc') || c.includes('h264')) return 'h264';
  if (c.startsWith('hvc') || c.startsWith('hev') || c.includes('h265') || c.includes('hevc')) return 'hevc';
  if (c.startsWith('ap') && (c.startsWith('apch') || c.startsWith('apcn') || c.startsWith('apcs') || c.startsWith('apco') || c.startsWith('ap4h') || c.startsWith('ap4x'))) {
    return 'prores';
  }
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'vp9';
  if (c.startsWith('av01') || c.startsWith('av1')) return 'av1';
  return 'unknown';
}

/**
 * Infers camera Log or HDR input color profile from container `colr` (nclx) transfer tags
 * and filename / camera naming conventions.
 */
export function inferVideoInputProfile(params: {
  fileName: string;
  transferCharacteristics: number | null;
  colorPrimaries: number | null;
  brands?: string[];
  codec?: string;
}): InputColorProfile {
  const name = params.fileName.toLowerCase();

  // Explicit filename/camera-log hints (many cameras record Log in Rec.709/Rec.2020 tags without custom transfer code)
  if (/apple[\s_-]?log/i.test(name)) return 'apple_log';
  if (/s[\s_-]?log3|slog3/i.test(name)) return 's_log3';
  if (/c[\s_-]?log3|clog3/i.test(name)) return 'c_log3';
  if (/d[\s_-]?log[\s_-]?m|dlogm|dlog[\s_-]?m/i.test(name)) return 'd_log_m';

  // Official ISO/IEC 23091-2 CICP Transfer Characteristics
  if (params.transferCharacteristics === 18) return 'hlg';
  if (params.transferCharacteristics === 16) return 'pq';
  if (params.transferCharacteristics === 1 && params.colorPrimaries === 1) return 'rec709';

  return 'standard';
}

function extractRotationFromMatrix(matrix?: Int32Array | number[]): 0 | 90 | 180 | 270 {
  if (!matrix || matrix.length < 6) return 0;
  // ISO BMFF tkhd matrix stores 16.16 fixed-point [a, b, u, c, d, v, ...]
  const a = matrix[0] / 65536;
  const b = matrix[1] / 65536;
  const angle = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  const norm = ((angle % 360) + 360) % 360;
  if (norm === 90) return 90;
  if (norm === 180) return 180;
  if (norm === 270) return 270;
  return 0;
}

export interface Mp4BoxInspection {
  videoTrackId: number | null;
  audioTrackId: number | null;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  durationSec: number;
  fps: number;
  nbVideoSamples: number;
  bitrateKbps: number;
  videoCodec: string;
  videoDescription?: Uint8Array;
  hasAudio: boolean;
  audioCodec: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
  audioDescription?: Uint8Array;
  audioPassthroughSupported: boolean;
  colorPrimaries: number | null;
  transferCharacteristics: number | null;
  matrixCoefficients: number | null;
  brands: string[];
}

/**
 * Extracts avcC / hvcC / esds / dOps codec configuration bytes from an mp4box track entry
 * for WebCodecs VideoDecoder and lossless mp4-muxer audio passthrough.
 */
export function extractCodecDescriptionBytes(mp4boxFile: ReturnType<typeof createFile>, trackId: number): Uint8Array | undefined {
  try {
    const trak = mp4boxFile.getTrackById(trackId) as unknown as {
      mdia?: { minf?: { stbl?: { stsd?: { entries?: Array<Record<string, unknown>> } } } };
    };
    const entry = trak?.mdia?.minf?.stbl?.stsd?.entries?.[0];
    if (!entry) return undefined;

    for (const boxName of ['avcC', 'hvcC', 'vpcC', 'av1C']) {
      const box = entry[boxName] as { write?: (stream: InstanceType<typeof DataStream>) => void } | undefined;
      if (box && typeof box.write === 'function') {
        const stream = new DataStream(undefined, 0, 1 /* BIG_ENDIAN */);
        box.write(stream);
        // Strip 8-byte box size + type header
        const full = new Uint8Array(stream.buffer, 0, stream.getPosition());
        return full.length > 8 ? full.slice(8) : undefined;
      }
    }

    // AudioSpecificConfig inside esds box (AAC mp4a)
    const esds = entry.esds as {
      esd?: {
        descs?: Array<{
          descs?: Array<{ data?: Uint8Array }>;
        }>;
      };
    } | undefined;
    const decConfig = esds?.esd?.descs?.[0];
    const decSpecific = decConfig?.descs?.[0];
    if (decSpecific?.data && decSpecific.data.length > 0) {
      return new Uint8Array(decSpecific.data);
    }
  } catch {
    // ignore box extraction errors
  }
  return undefined;
}

/**
 * Fast ISO BMFF (MP4 / MOV) container inspection via pure-JS mp4box.
 * Reads header/moov metadata without decoding pixels or requiring SharedArrayBuffer.
 */
export async function parseMp4BoxMetadata(blob: Blob): Promise<Mp4BoxInspection | null> {
  try {
    const mp4 = createFile();
    let readyInfo: ReturnType<typeof mp4.getInfo> | null = null;
    let failed = false;

    mp4.onReady = (info) => {
      readyInfo = info;
    };
    mp4.onError = () => {
      failed = true;
    };

    // For files <= 48MB read directly; for larger files probe head (4MB) + tail (4MB) where moov lives
    const size = blob.size;
    if (size <= 48 * 1024 * 1024) {
      const ab = await blob.arrayBuffer();
      const buf = Object.assign(ab, { fileStart: 0 });
      mp4.appendBuffer(buf);
      mp4.flush();
    } else {
      const headLen = Math.min(size, 4 * 1024 * 1024);
      const headAb = await blob.slice(0, headLen).arrayBuffer();
      mp4.appendBuffer(Object.assign(headAb, { fileStart: 0 }));
      if (!readyInfo && !failed && size > headLen) {
        const tailStart = Math.max(headLen, size - 4 * 1024 * 1024);
        const tailAb = await blob.slice(tailStart, size).arrayBuffer();
        mp4.appendBuffer(Object.assign(tailAb, { fileStart: tailStart }));
      }
      mp4.flush();
    }

    if (failed || !readyInfo) return null;
    const info = readyInfo as {
      duration: number;
      timescale: number;
      brands?: string[];
      videoTracks: Array<{
        id: number;
        codec: string;
        duration: number;
        timescale: number;
        nb_samples: number;
        bitrate: number;
        matrix?: Int32Array;
        video: { width: number; height: number };
      }>;
      audioTracks: Array<{
        id: number;
        codec: string;
        audio: { sample_rate: number; channel_count: number };
      }>;
    };

    const vTrack = info.videoTracks?.[0] ?? null;
    const aTrack = info.audioTracks?.[0] ?? null;

    let colorPrimaries: number | null = null;
    let transferCharacteristics: number | null = null;
    let matrixCoefficients: number | null = null;

    if (vTrack) {
      try {
        const trak = mp4.getTrackById(vTrack.id) as unknown as {
          mdia?: {
            minf?: {
              stbl?: {
                stsd?: {
                  entries?: Array<{
                    colr?: {
                      colour_primaries?: number;
                      transfer_characteristics?: number;
                      matrix_coefficients?: number;
                    };
                  }>;
                };
              };
            };
          };
        };
        const colr = trak?.mdia?.minf?.stbl?.stsd?.entries?.[0]?.colr;
        if (colr) {
          colorPrimaries = typeof colr.colour_primaries === 'number' ? colr.colour_primaries : null;
          transferCharacteristics =
            typeof colr.transfer_characteristics === 'number' ? colr.transfer_characteristics : null;
          matrixCoefficients =
            typeof colr.matrix_coefficients === 'number' ? colr.matrix_coefficients : null;
        }
      } catch {
        // ignore colr box absence
      }
    }

    const durationSec =
      vTrack && vTrack.timescale > 0
        ? vTrack.duration / vTrack.timescale
        : info.timescale > 0
          ? info.duration / info.timescale
          : 0;
    const nbSamples = vTrack?.nb_samples ?? 0;
    const fps = durationSec > 0 && nbSamples > 0 ? Math.min(240, Math.max(1, nbSamples / durationSec)) : 30;

    const audioCodecLower = (aTrack?.codec ?? '').toLowerCase();
    const audioPassthroughSupported = Boolean(
      aTrack && (audioCodecLower.startsWith('mp4a') || audioCodecLower.startsWith('opus')),
    );

    return {
      videoTrackId: vTrack?.id ?? null,
      audioTrackId: aTrack?.id ?? null,
      width: vTrack?.video?.width ?? 0,
      height: vTrack?.video?.height ?? 0,
      rotation: extractRotationFromMatrix(vTrack?.matrix),
      durationSec,
      fps,
      nbVideoSamples: nbSamples,
      bitrateKbps: vTrack?.bitrate ? Math.round(vTrack.bitrate / 1000) : 0,
      videoCodec: vTrack?.codec ?? 'unknown',
      videoDescription: vTrack ? extractCodecDescriptionBytes(mp4, vTrack.id) : undefined,
      hasAudio: Boolean(aTrack),
      audioCodec: aTrack?.codec ?? null,
      audioSampleRate: aTrack?.audio?.sample_rate ?? null,
      audioChannels: aTrack?.audio?.channel_count ?? null,
      audioDescription: aTrack ? extractCodecDescriptionBytes(mp4, aTrack.id) : undefined,
      audioPassthroughSupported,
      colorPrimaries,
      transferCharacteristics,
      matrixCoefficients,
      brands: info.brands ?? [],
    };
  } catch {
    return null;
  }
}

export function describeColorSpaceLabel(
  primaries: number | null,
  transfer: number | null,
  profile: InputColorProfile,
): string {
  if (profile === 'apple_log') return 'Apple Log (Rec.2020)';
  if (profile === 's_log3') return 'Sony S-Log3';
  if (profile === 'c_log3') return 'Canon C-Log3';
  if (profile === 'd_log_m') return 'DJI D-Log M';
  if (transfer === 18) return 'HLG · Rec.2020 HDR';
  if (transfer === 16) return 'PQ / HDR10 · Rec.2020';
  if (primaries === 12) return 'Display P3';
  if (primaries === 9) return 'Rec.2020';
  if (primaries === 1 || transfer === 1) return 'Rec.709';
  return 'sRGB / Rec.709';
}

export async function inspectVideoFile(
  blob: Blob,
  fileName: string,
  decodedDims?: { width: number; height: number; durationSec: number },
): Promise<VideoMetadata> {
  const headerSlice = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const container = sniffVideoContainer(headerSlice, fileName, blob.type || '');
  const box = container === 'mp4' || container === 'mov' ? await parseMp4BoxMetadata(blob) : null;

  const width = decodedDims?.width || box?.width || 0;
  const height = decodedDims?.height || box?.height || 0;
  const durationSec = decodedDims?.durationSec || box?.durationSec || 0;
  const fps = box?.fps ? Math.round(box.fps * 100) / 100 : 30;
  const videoCodec = box?.videoCodec || (container === 'webm' ? 'vp8/vp9' : 'unknown');
  const videoCodecFamily = classifyVideoCodecFamily(videoCodec);
  const detectedProfile = inferVideoInputProfile({
    fileName,
    transferCharacteristics: box?.transferCharacteristics ?? null,
    colorPrimaries: box?.colorPrimaries ?? null,
    brands: box?.brands,
    codec: videoCodec,
  });

  const is4k = Math.max(width, height) >= 3840;
  const isHdr = detectedProfile === 'hlg' || detectedProfile === 'pq';
  const notices: string[] = [];

  if (videoCodecFamily === 'prores') {
    notices.push(
      '检测到 Apple ProRes 编码：大多数桌面/移动浏览器不支持原生 ProRes 硬件解码（仅部分 macOS Safari 受限支持）；若无法播放请先转码为 H.264 / HEVC MP4。',
    );
  }
  if (isHdr) {
    notices.push(
      `检测到 ${detectedProfile.toUpperCase()} HDR 色彩配置：已自动启用精确 BT.2100 → Rec.709 SDR Tone Mapping 管线预览与导出，原始 HDR 视频不会被修改。`,
    );
  }
  if (detectedProfile !== 'standard' && detectedProfile !== 'rec709' && !isHdr) {
    notices.push(`已识别相机对数配置（${detectedProfile}），自动挂载对应 GPU Log IDT 色彩还原。`);
  }
  if (is4k) {
    notices.push('4K 高分辨率视频：预览将直连 GPU 硬件纹理，移动端导出建议优先选 1080p 或分片段处理以控制发热与内存。');
  }
  if (durationSec > 90) {
    notices.push(`视频时长 ${Math.round(durationSec)}s 较长：本地逐帧重编码耗时与浏览器内存占用较高，导出时支持随时取消。`);
  }
  if (box?.hasAudio && !box.audioPassthroughSupported) {
    notices.push(`原视频音轨编码为 ${box.audioCodec ?? '非标准格式'}，MP4 无损直通仅支持 AAC/Opus，导出时可能无法保留该格式音轨。`);
  }

  return {
    fileName,
    fileSize: blob.size,
    mimeType: blob.type || (container === 'mov' ? 'video/quicktime' : container === 'webm' ? 'video/webm' : 'video/mp4'),
    container,
    width,
    height,
    rotation: box?.rotation ?? 0,
    durationSec,
    fps,
    nbVideoSamples: box?.nbVideoSamples ?? Math.max(1, Math.round(durationSec * fps)),
    bitrateKbps: box?.bitrateKbps ?? (durationSec > 0 ? Math.round((blob.size * 8) / (durationSec * 1000)) : 0),
    videoCodec,
    videoCodecFamily,
    hasAudio: box?.hasAudio ?? false,
    audioCodec: box?.audioCodec ?? null,
    audioSampleRate: box?.audioSampleRate ?? null,
    audioChannels: box?.audioChannels ?? null,
    audioPassthroughSupported: box?.audioPassthroughSupported ?? false,
    colorPrimaries: box?.colorPrimaries ?? null,
    transferCharacteristics: box?.transferCharacteristics ?? null,
    matrixCoefficients: box?.matrixCoefficients ?? null,
    detectedProfile,
    colorSpaceLabel: describeColorSpaceLabel(
      box?.colorPrimaries ?? null,
      box?.transferCharacteristics ?? null,
      detectedProfile,
    ),
    is4k,
    isHdr,
    notices,
  };
}
