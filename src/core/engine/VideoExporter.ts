import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { createFile } from 'mp4box';
import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { computeTransformedDimensions } from '../color/colorMath';
import { ParsedCubeLut } from '../color/cubeLut';
import {
  isWebCodecsVideoDecodeSupported,
  probeSupportedH264EncoderConfig,
  probeVideoCapabilities,
} from '../media/videoCapabilities';
import { extractCodecDescriptionBytes, VideoMetadata } from '../media/videoMetadata';
import { WebGL2Backend } from './webgl2/WebGL2Backend';

export type VideoExportEngineKind =
  | 'webcodecs-demux-mp4'
  | 'webcodecs-seek-mp4'
  | 'mediarecorder-fallback';

export interface VideoExportOptions {
  /** Max output edge in px (null = keep original resolution, e.g. 3840 / 1920 / 1280) */
  maxEdge: number | null;
  /** Target FPS (null = keep source FPS) */
  fps: number | null;
  /** Target video bitrate in bits/sec (e.g. 8_000_000 for 8 Mbps) */
  bitrate: number;
  /** Preserve original audio track losslessly when container/codec allows */
  preserveAudio: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: number, message: string) => void;
}

export interface VideoExportResult {
  blob: Blob;
  file: File;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  durationSec: number;
  durationMs: number;
  audioPreserved: boolean;
  audioNotice?: string;
  exportEngine: VideoExportEngineKind;
  mimeType: string;
}

export class VideoExportCancelledError extends Error {
  constructor() {
    super('视频导出已取消');
    this.name = 'VideoExportCancelledError';
  }
}

interface RawVideoSample {
  data: Uint8Array;
  isSync: boolean;
  timestampUs: number;
  durationUs: number;
}

interface RawAudioSample {
  data: Uint8Array;
  timestampUs: number;
  durationUs: number;
}

interface DemuxedTracks {
  videoCodec: string;
  videoWidth: number;
  videoHeight: number;
  videoDescription?: Uint8Array;
  videoSamples: RawVideoSample[];
  audio?: {
    muxerCodec: 'aac' | 'opus';
    codec: string;
    sampleRate: number;
    channels: number;
    description?: Uint8Array;
    samples: RawAudioSample[];
  };
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new VideoExportCancelledError();
  }
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function computeEvenVideoDimensions(
  srcW: number,
  srcH: number,
  transform: TransformAdjustments,
  maxEdge: number | null,
): { width: number; height: number } {
  const dims = computeTransformedDimensions(srcW, srcH, transform);
  let w = dims.outputWidth;
  let h = dims.outputHeight;
  if (maxEdge && Math.max(w, h) > maxEdge) {
    const scale = maxEdge / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  return {
    width: Math.max(2, w & ~1),
    height: Math.max(2, h & ~1),
  };
}

/**
 * Pure-JS MP4 / MOV demuxer via mp4box (zero SharedArrayBuffer).
 * Extracts raw compressed video packets (for WebCodecs VideoDecoder) and
 * raw compressed AAC/Opus audio packets (for 100% lossless MP4 audio passthrough).
 */
async function demuxMp4Tracks(
  blob: Blob,
  extractVideo: boolean,
  extractAudio: boolean,
  signal?: AbortSignal,
): Promise<DemuxedTracks | null> {
  try {
    checkAborted(signal);
    const ab = await blob.arrayBuffer();
    checkAborted(signal);

    const mp4 = createFile();
    let vTrackId: number | null = null;
    let aTrackId: number | null = null;
    let videoCodec = '';
    let videoWidth = 0;
    let videoHeight = 0;
    let videoDescription: Uint8Array | undefined;

    let audioMeta: DemuxedTracks['audio'] | undefined;
    const videoSamples: RawVideoSample[] = [];
    const audioSamples: RawAudioSample[] = [];
    let failed = false;

    mp4.onError = () => {
      failed = true;
    };

    mp4.onReady = (info) => {
      const vt = info.videoTracks?.[0];
      if (vt) {
        vTrackId = vt.id;
        videoCodec = vt.codec;
        videoWidth = vt.video?.width ?? 0;
        videoHeight = vt.video?.height ?? 0;
        videoDescription = extractCodecDescriptionBytes(mp4, vt.id);
        if (extractVideo) {
          mp4.setExtractionOptions(vt.id, null, { nbSamples: 500 });
        }
      }

      const at = info.audioTracks?.[0];
      if (at && extractAudio) {
        const lower = at.codec.toLowerCase();
        const muxerCodec: 'aac' | 'opus' | null = lower.startsWith('mp4a')
          ? 'aac'
          : lower.startsWith('opus')
            ? 'opus'
            : null;
        if (muxerCodec) {
          aTrackId = at.id;
          audioMeta = {
            muxerCodec,
            codec: at.codec,
            sampleRate: at.audio?.sample_rate || 48000,
            channels: at.audio?.channel_count || 2,
            description: extractCodecDescriptionBytes(mp4, at.id),
            samples: audioSamples,
          };
          mp4.setExtractionOptions(at.id, null, { nbSamples: 500 });
        }
      }

      if ((extractVideo && vTrackId !== null) || aTrackId !== null) {
        mp4.start();
      }
    };

    mp4.onSamples = (id, _user, samples) => {
      if (id === vTrackId) {
        for (const s of samples) {
          if (!s.data) continue;
          const ts = Math.round((s.cts * 1_000_000) / Math.max(1, s.timescale));
          const dur = Math.max(1, Math.round((s.duration * 1_000_000) / Math.max(1, s.timescale)));
          videoSamples.push({
            data: new Uint8Array(s.data),
            isSync: Boolean(s.is_sync),
            timestampUs: ts,
            durationUs: dur,
          });
        }
        if (samples.length > 0) {
          mp4.releaseUsedSamples(id, samples[samples.length - 1].number);
        }
      } else if (id === aTrackId) {
        for (const s of samples) {
          if (!s.data) continue;
          const ts = Math.round((s.cts * 1_000_000) / Math.max(1, s.timescale));
          const dur = Math.max(1, Math.round((s.duration * 1_000_000) / Math.max(1, s.timescale)));
          audioSamples.push({
            data: new Uint8Array(s.data),
            timestampUs: ts,
            durationUs: dur,
          });
        }
        if (samples.length > 0) {
          mp4.releaseUsedSamples(id, samples[samples.length - 1].number);
        }
      }
    };

    // Feed in 4MB slices so very large buffers stay responsive
    const chunkSize = 4 * 1024 * 1024;
    for (let offset = 0; offset < ab.byteLength; offset += chunkSize) {
      checkAborted(signal);
      const slice = ab.slice(offset, Math.min(ab.byteLength, offset + chunkSize));
      mp4.appendBuffer(Object.assign(slice, { fileStart: offset }));
    }
    mp4.flush();

    if (failed || vTrackId === null) return null;

    return {
      videoCodec,
      videoWidth,
      videoHeight,
      videoDescription,
      videoSamples,
      audio: audioMeta && audioMeta.samples.length > 0 ? audioMeta : undefined,
    };
  } catch (err) {
    if (err instanceof VideoExportCancelledError) throw err;
    return null;
  }
}

async function seekOffscreenVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const safeMax = Math.max(0, (video.duration || timeSec) - 0.005);
  const target = Math.max(0, Math.min(safeMax, timeSec));
  if (Math.abs(video.currentTime - target) < 0.002 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = setTimeout(finish, 2500);
    video.addEventListener('seeked', finish);
    video.currentTime = target;
  });
}

function buildOutputVideoFileName(origName: string, ext: 'mp4' | 'webm'): string {
  const stem = origName.replace(/\.[^.]+$/, '') || 'video';
  return `${stem}_graded.${ext}`;
}

/**
 * Fallback real-time exporter using Canvas captureStream + MediaRecorder when WebCodecs
 * VideoEncoder is unavailable in the user's browser.
 */
async function exportViaMediaRecorderFallback(
  blob: Blob,
  metadata: VideoMetadata,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
  options: VideoExportOptions,
  targetW: number,
  targetH: number,
  targetFps: number,
  mimeType: string,
): Promise<VideoExportResult> {
  const startTime = performance.now();
  const objectUrl = URL.createObjectURL(blob);
  const offVideo = document.createElement('video');
  offVideo.src = objectUrl;
  offVideo.playsInline = true;
  offVideo.muted = !options.preserveAudio;
  offVideo.preload = 'auto';

  const glCanvas = document.createElement('canvas');
  glCanvas.width = targetW;
  glCanvas.height = targetH;
  const backend = new WebGL2Backend(glCanvas);
  backend.setLut(lut);

  let audioCtx: AudioContext | null = null;
  let audioPreserved = false;

  try {
    await new Promise<void>((resolve, reject) => {
      offVideo.onloadeddata = () => resolve();
      offVideo.onerror = () => reject(new Error('降级录制模式无法加载源视频'));
      offVideo.load();
    });

    const videoStream = glCanvas.captureStream(targetFps);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

    if (options.preserveAudio && metadata.hasAudio && typeof AudioContext !== 'undefined') {
      try {
        audioCtx = new AudioContext();
        const srcNode = audioCtx.createMediaElementSource(offVideo);
        const dest = audioCtx.createMediaStreamDestination();
        srcNode.connect(dest);
        const aTrack = dest.stream.getAudioTracks()[0];
        if (aTrack) {
          tracks.push(aTrack);
          audioPreserved = true;
        }
      } catch {
        audioPreserved = false;
      }
    }

    const combined = new MediaStream(tracks);
    const recorder = new MediaRecorder(combined, {
      mimeType,
      videoBitsPerSecond: options.bitrate,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stoppedPromise = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    let frameCount = 0;
    const duration = offVideo.duration || metadata.durationSec || 1;
    let rafId = 0;

    const renderLoop = () => {
      if (options.signal?.aborted) {
        offVideo.pause();
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      if (offVideo.readyState >= 2) {
        backend.setSourceImage(offVideo, offVideo.videoWidth, offVideo.videoHeight, 'srgb');
        backend.renderPreview(adjustments, transform, { compareMode: 'none', showClipping: false });
        frameCount++;
        const p = Math.min(0.97, offVideo.currentTime / Math.max(0.1, duration));
        options.onProgress?.(p, `兼容录制模式渲染中 (${Math.round(p * 100)}%)...`);
      }
      if (!offVideo.ended && !offVideo.paused) {
        rafId = requestAnimationFrame(renderLoop);
      }
    };

    recorder.start(250);
    await offVideo.play();
    rafId = requestAnimationFrame(renderLoop);

    await new Promise<void>((resolve, reject) => {
      const onEnd = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        offVideo.pause();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new VideoExportCancelledError());
      };
      const cleanup = () => {
        cancelAnimationFrame(rafId);
        offVideo.removeEventListener('ended', onEnd);
        options.signal?.removeEventListener('abort', onAbort);
      };
      offVideo.addEventListener('ended', onEnd);
      options.signal?.addEventListener('abort', onAbort);
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stoppedPromise;

    const outExt: 'mp4' | 'webm' = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const outBlob = new Blob(chunks, { type: mimeType });
    const outFile = new File([outBlob], buildOutputVideoFileName(metadata.fileName, outExt), {
      type: mimeType,
    });

    return {
      blob: outBlob,
      file: outFile,
      width: targetW,
      height: targetH,
      fps: targetFps,
      frameCount,
      durationSec: duration,
      durationMs: Math.round(performance.now() - startTime),
      audioPreserved,
      audioNotice: audioPreserved
        ? '已通过兼容录制通道保留音轨。'
        : '当前浏览器不支持 WebCodecs 硬件编码，已使用 MediaRecorder 兼容降级导出。',
      exportEngine: 'mediarecorder-fallback',
      mimeType,
    };
  } finally {
    offVideo.pause();
    offVideo.removeAttribute('src');
    offVideo.load();
    URL.revokeObjectURL(objectUrl);
    await audioCtx?.close().catch(() => undefined);
    backend.dispose();
  }
}

/**
 * Local frame-by-frame GPU video color grading exporter:
 * 1. Primary path: WebCodecs VideoEncoder + pure-JS mp4box demux + mp4-muxer MP4 container
 *    with zero-reencode lossless AAC/Opus audio passthrough (zero SharedArrayBuffer required).
 * 2. Automatic seek-stepped WebCodecs path if source codec cannot be demux-decoded directly.
 * 3. Honest MediaRecorder fallback when WebCodecs VideoEncoder is unavailable in the browser.
 */
export async function exportGradedVideo(
  sourceBlob: Blob,
  metadata: VideoMetadata,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
  options: VideoExportOptions,
): Promise<VideoExportResult> {
  const startTime = performance.now();
  checkAborted(options.signal);

  const srcW = metadata.width || 1280;
  const srcH = metadata.height || 720;
  const { width: targetW, height: targetH } = computeEvenVideoDimensions(srcW, srcH, transform, options.maxEdge);
  const targetFps = Math.max(1, Math.min(60, Math.round(options.fps ?? metadata.fps ?? 30)));

  options.onProgress?.(0.02, `检测本地视频编码器 (${targetW}×${targetH} @ ${targetFps}fps)...`);

  const encCfg = await probeSupportedH264EncoderConfig(targetW, targetH, options.bitrate, targetFps);
  if (!encCfg) {
    const caps = probeVideoCapabilities();
    if (caps.mediaRecorderMimeType) {
      options.onProgress?.(0.05, '浏览器未提供 WebCodecs H.264 编码器，切换至 MediaRecorder 兼容模式...');
      return exportViaMediaRecorderFallback(
        sourceBlob,
        metadata,
        adjustments,
        transform,
        lut,
        options,
        targetW,
        targetH,
        targetFps,
        caps.mediaRecorderMimeType,
      );
    }
    throw new Error(
      '当前浏览器既不支持 WebCodecs H.264 编码，也未暴露可用的 MediaRecorder 编码器，无法在本地导出视频（建议使用最新版 Chrome / Safari / Edge）。',
    );
  }

  // Demux source MP4/MOV tracks for lossless audio passthrough and optional fast WebCodecs VideoDecoder path
  options.onProgress?.(0.05, '正在解析 MP4/MOV 音视频轨道（纯本地零上传）...');
  const isIsoBmff = metadata.container === 'mp4' || metadata.container === 'mov';
  const demuxed = isIsoBmff
    ? await demuxMp4Tracks(sourceBlob, true, options.preserveAudio, options.signal)
    : null;
  checkAborted(options.signal);

  const canDemuxDecodeVideo = Boolean(
    demuxed &&
      demuxed.videoSamples.length > 0 &&
      (await isWebCodecsVideoDecodeSupported(
        demuxed.videoCodec,
        demuxed.videoWidth || srcW,
        demuxed.videoHeight || srcH,
        demuxed.videoDescription,
      )),
  );

  const audioTrack = options.preserveAudio ? demuxed?.audio : undefined;
  let audioPreserved = false;
  let audioNotice: string | undefined;
  if (options.preserveAudio && metadata.hasAudio && !audioTrack) {
    audioNotice = `源视频音轨（${metadata.audioCodec ?? '未知格式'}）无法直通至 MP4 容器，本次导出仅保留视频轨道。`;
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: encCfg.muxerCodec,
      width: encCfg.width,
      height: encCfg.height,
      frameRate: targetFps,
    },
    audio: audioTrack
      ? {
          codec: audioTrack.muxerCodec,
          numberOfChannels: audioTrack.channels,
          sampleRate: audioTrack.sampleRate,
        }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'cross-track-offset',
  });

  // Mux lossless original audio track right away (raw compressed AAC/Opus frames)
  if (audioTrack && audioTrack.samples.length > 0) {
    const decoderConfig: AudioDecoderConfig = {
      codec: audioTrack.codec,
      numberOfChannels: audioTrack.channels,
      sampleRate: audioTrack.sampleRate,
      ...(audioTrack.description ? { description: audioTrack.description } : {}),
    };
    for (let i = 0; i < audioTrack.samples.length; i++) {
      const s = audioTrack.samples[i];
      muxer.addAudioChunkRaw(
        s.data,
        'key',
        s.timestampUs,
        s.durationUs,
        i === 0 ? { decoderConfig } : undefined,
      );
    }
    audioPreserved = true;
  }

  const glCanvas = document.createElement('canvas');
  glCanvas.width = encCfg.width;
  glCanvas.height = encCfg.height;
  const backend = new WebGL2Backend(glCanvas);
  backend.setLut(lut);

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: encCfg.codec,
    width: encCfg.width,
    height: encCfg.height,
    bitrate: encCfg.bitrate,
    framerate: encCfg.framerate,
    hardwareAcceleration: encCfg.hardwareAcceleration,
    avc: { format: 'avc' },
  });

  let encodedFrameCount = 0;
  let exportEngine: VideoExportEngineKind = 'webcodecs-seek-mp4';
  const keyFrameInterval = Math.max(15, targetFps * 2);
  const frameDurationUs = Math.round(1_000_000 / targetFps);

  try {
    if (canDemuxDecodeVideo && demuxed) {
      // =====================================================================
      // PATH A: Fast exact frame-by-frame WebCodecs VideoDecoder -> GPU -> VideoEncoder
      // =====================================================================
      exportEngine = 'webcodecs-demux-mp4';
      const totalSamples = demuxed.videoSamples.length;
      const pendingFrames: VideoFrame[] = [];
      let decoderError: Error | null = null;
      const downsampleFps = Boolean(options.fps && metadata.fps > options.fps * 1.15);
      const minStepUs = downsampleFps ? Math.round((1_000_000 / targetFps) * 0.92) : 0;
      let lastEncodedTsUs = -1e15;

      const decoder = new VideoDecoder({
        output: (frame) => {
          pendingFrames.push(frame);
        },
        error: (err) => {
          decoderError = err instanceof Error ? err : new Error(String(err));
        },
      });

      const drainFrames = async () => {
        while (pendingFrames.length > 0) {
          const frame = pendingFrames.shift()!;
          try {
            if (options.signal?.aborted || encoderError || decoderError) continue;
            if (downsampleFps && frame.timestamp - lastEncodedTsUs < minStepUs) continue;

            // Backpressure guard to keep mobile GPU/encoder queue bounded
            while (encoder.encodeQueueSize > 6 && !encoderError && !options.signal?.aborted) {
              await yieldTick();
            }
            if (options.signal?.aborted || encoderError) continue;

            const fw = frame.displayWidth || frame.codedWidth || srcW;
            const fh = frame.displayHeight || frame.codedHeight || srcH;
            backend.setSourceImage(frame, fw, fh, 'srgb');
            backend.renderPreview(adjustments, transform, {
              compareMode: 'none',
              showClipping: false,
            });

            const outFrame = new VideoFrame(glCanvas, {
              timestamp: frame.timestamp,
              duration: downsampleFps ? frameDurationUs : (frame.duration ?? frameDurationUs),
            });
            try {
              encoder.encode(outFrame, { keyFrame: encodedFrameCount % keyFrameInterval === 0 });
              encodedFrameCount++;
              lastEncodedTsUs = frame.timestamp;
            } finally {
              outFrame.close();
            }

            if (encodedFrameCount % 3 === 0 || encodedFrameCount === totalSamples) {
              const prog = 0.08 + 0.86 * Math.min(1, encodedFrameCount / Math.max(1, totalSamples));
              options.onProgress?.(
                prog,
                `GPU 逐帧调色编码中 (${encodedFrameCount}/${totalSamples} 帧)...`,
              );
            }
          } finally {
            frame.close();
          }
        }
      };

      try {
        decoder.configure({
          codec: demuxed.videoCodec,
          codedWidth: demuxed.videoWidth || srcW,
          codedHeight: demuxed.videoHeight || srcH,
          description: demuxed.videoDescription,
        });

        for (let i = 0; i < totalSamples; i++) {
          checkAborted(options.signal);
          if (encoderError) throw encoderError;
          if (decoderError) throw decoderError;

          const s = demuxed.videoSamples[i];
          decoder.decode(
            new EncodedVideoChunk({
              type: s.isSync ? 'key' : 'delta',
              timestamp: s.timestampUs,
              duration: s.durationUs,
              data: s.data,
            }),
          );

          if (pendingFrames.length > 0 || decoder.decodeQueueSize > 6) {
            await yieldTick();
            await drainFrames();
          }
        }

        await decoder.flush();
        await drainFrames();
      } finally {
        while (pendingFrames.length > 0) {
          pendingFrames.shift()?.close();
        }
        if (decoder.state !== 'closed') {
          decoder.close();
        }
      }
    } else {
      // =====================================================================
      // PATH B: Universal Seek-Stepped HTMLVideoElement -> GPU -> WebCodecs VideoEncoder
      // =====================================================================
      exportEngine = 'webcodecs-seek-mp4';
      const objectUrl = URL.createObjectURL(sourceBlob);
      const offVideo = document.createElement('video');
      offVideo.muted = true;
      offVideo.playsInline = true;
      offVideo.preload = 'auto';
      offVideo.src = objectUrl;

      try {
        await new Promise<void>((resolve, reject) => {
          offVideo.onloadeddata = () => resolve();
          offVideo.onerror = () => reject(new Error('无法加载源视频用于逐帧导出'));
          offVideo.load();
        });

        const duration = Number.isFinite(offVideo.duration) && offVideo.duration > 0
          ? offVideo.duration
          : Math.max(0.1, metadata.durationSec);
        const totalFrames = Math.max(1, Math.round(duration * targetFps));

        for (let i = 0; i < totalFrames; i++) {
          checkAborted(options.signal);
          if (encoderError) throw encoderError;

          while (encoder.encodeQueueSize > 6 && !encoderError && !options.signal?.aborted) {
            await yieldTick();
          }

          const timeSec = i / targetFps;
          await seekOffscreenVideo(offVideo, timeSec);
          backend.setSourceImage(offVideo, offVideo.videoWidth || srcW, offVideo.videoHeight || srcH, 'srgb');
          backend.renderPreview(adjustments, transform, {
            compareMode: 'none',
            showClipping: false,
          });

          const outFrame = new VideoFrame(glCanvas, {
            timestamp: Math.round(timeSec * 1_000_000),
            duration: frameDurationUs,
          });
          try {
            encoder.encode(outFrame, { keyFrame: i % keyFrameInterval === 0 });
            encodedFrameCount++;
          } finally {
            outFrame.close();
          }

          if (i % 2 === 0 || i === totalFrames - 1) {
            const prog = 0.08 + 0.86 * ((i + 1) / totalFrames);
            options.onProgress?.(prog, `GPU 逐帧调色编码中 (${i + 1}/${totalFrames} 帧)...`);
            await yieldTick();
          }
        }
      } finally {
        offVideo.pause();
        offVideo.removeAttribute('src');
        offVideo.load();
        URL.revokeObjectURL(objectUrl);
      }
    }

    checkAborted(options.signal);
    if (encoderError) throw encoderError;

    options.onProgress?.(0.96, '正在封装 MP4 容器与音视频索引...');
    await encoder.flush();
    muxer.finalize();

    const outBlob = new Blob([target.buffer], { type: 'video/mp4' });
    const outFile = new File([outBlob], buildOutputVideoFileName(metadata.fileName, 'mp4'), {
      type: 'video/mp4',
    });

    options.onProgress?.(1.0, '视频导出完成');

    return {
      blob: outBlob,
      file: outFile,
      width: encCfg.width,
      height: encCfg.height,
      fps: targetFps,
      frameCount: encodedFrameCount,
      durationSec: metadata.durationSec || encodedFrameCount / targetFps,
      durationMs: Math.round(performance.now() - startTime),
      audioPreserved,
      audioNotice,
      exportEngine,
      mimeType: 'video/mp4',
    };
  } finally {
    if (encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // ignore
      }
    }
    backend.dispose();
  }
}
