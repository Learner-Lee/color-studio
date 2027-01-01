export interface VideoRuntimeCapabilities {
  canPlayH264: boolean;
  canPlayHevc: boolean;
  canPlayVp9: boolean;
  canPlayAv1: boolean;
  hasWebCodecsVideoEncoder: boolean;
  hasWebCodecsVideoDecoder: boolean;
  hasWebCodecsAudioCodec: boolean;
  hasRequestVideoFrameCallback: boolean;
  mediaRecorderMimeType: string | null;
  preferredExportEngine: 'webcodecs-mp4' | 'mediarecorder' | 'unsupported';
  isMobile: boolean;
  recommendedMaxDurationSec: number;
  recommendedMaxExportEdge: number;
}

export interface ProbedVideoEncoderConfig {
  codec: string;
  muxerCodec: 'avc' | 'hevc';
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  hardwareAcceleration: HardwareAcceleration;
}

function detectMobileUa(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
}

/**
 * Synchronous browser playback & encoding capability snapshot for UI diagnostics and honest notices.
 */
export function probeVideoCapabilities(): VideoRuntimeCapabilities {
  const isMobile = detectMobileUa();
  let canPlayH264 = false;
  let canPlayHevc = false;
  let canPlayVp9 = false;
  let canPlayAv1 = false;
  let hasRequestVideoFrameCallback = false;

  if (typeof document !== 'undefined') {
    const v = document.createElement('video');
    canPlayH264 = Boolean(v.canPlayType('video/mp4; codecs="avc1.640028"') || v.canPlayType('video/mp4; codecs="avc1.42E01E"'));
    canPlayHevc = Boolean(
      v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') || v.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"'),
    );
    canPlayVp9 = Boolean(v.canPlayType('video/webm; codecs="vp9"'));
    canPlayAv1 = Boolean(v.canPlayType('video/mp4; codecs="av01.0.04M.08"'));
    hasRequestVideoFrameCallback = 'requestVideoFrameCallback' in v;
  }

  const hasWebCodecsVideoEncoder = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const hasWebCodecsVideoDecoder = typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
  const hasWebCodecsAudioCodec = typeof AudioDecoder !== 'undefined' && typeof AudioEncoder !== 'undefined';

  let mediaRecorderMimeType: string | null = null;
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) {
          mediaRecorderMimeType = mime;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  const preferredExportEngine: VideoRuntimeCapabilities['preferredExportEngine'] = hasWebCodecsVideoEncoder
    ? 'webcodecs-mp4'
    : mediaRecorderMimeType
      ? 'mediarecorder'
      : 'unsupported';

  return {
    canPlayH264,
    canPlayHevc,
    canPlayVp9,
    canPlayAv1,
    hasWebCodecsVideoEncoder,
    hasWebCodecsVideoDecoder,
    hasWebCodecsAudioCodec,
    hasRequestVideoFrameCallback,
    mediaRecorderMimeType,
    preferredExportEngine,
    isMobile,
    recommendedMaxDurationSec: isMobile ? 60 : 180,
    recommendedMaxExportEdge: isMobile ? 1920 : 3840,
  };
}

/**
 * Probes WebCodecs VideoEncoder for a guaranteed supported H.264 AVC profile matching the target dimensions.
 * Automatically tries Level 5.1 (4K), Level 4.2 (1080p60), Level 4.0 (1080p30), and Baseline 3.1.
 */
export async function probeSupportedH264EncoderConfig(
  rawWidth: number,
  rawHeight: number,
  bitrate: number,
  framerate: number,
): Promise<ProbedVideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  // H.264 YUV420 strictly requires even pixel dimensions >= 2
  const width = Math.max(2, rawWidth & ~1);
  const height = Math.max(2, rawHeight & ~1);
  const pixels = width * height;

  const codecCandidates =
    pixels > 2_200_000
      ? ['avc1.640033', 'avc1.640034', 'avc1.4d0033', 'avc1.420033']
      : ['avc1.640028', 'avc1.4d002a', 'avc1.64001f', 'avc1.42001f'];

  const accelPrefs: HardwareAcceleration[] = ['prefer-hardware', 'no-preference', 'prefer-software'];

  for (const hardwareAcceleration of accelPrefs) {
    for (const codec of codecCandidates) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate,
          framerate,
          hardwareAcceleration,
          avc: { format: 'avc' },
        });
        if (res.supported) {
          return {
            codec,
            muxerCodec: 'avc',
            width,
            height,
            bitrate,
            framerate,
            hardwareAcceleration,
          };
        }
      } catch {
        // try next candidate
      }
    }
  }

  return null;
}

/**
 * Checks whether WebCodecs VideoDecoder supports decoding the source MP4/MOV video track directly.
 */
export async function isWebCodecsVideoDecodeSupported(
  codec: string,
  width: number,
  height: number,
  description?: Uint8Array,
): Promise<boolean> {
  if (typeof VideoDecoder === 'undefined' || typeof VideoDecoder.isConfigSupported !== 'function') {
    return false;
  }
  try {
    const res = await VideoDecoder.isConfigSupported({
      codec,
      codedWidth: width,
      codedHeight: height,
      description,
    });
    return Boolean(res.supported);
  } catch {
    return false;
  }
}
