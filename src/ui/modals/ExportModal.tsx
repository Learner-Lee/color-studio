import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, Share2, ShieldCheck, X, XCircle } from 'lucide-react';
import { computeTransformedDimensions } from '../../core/color/colorMath';
import { WorkingColorSpace } from '../../core/engine/RenderBackend';
import {
  ExportBitDepth,
  ExportCancelledError,
  ExportFormat,
  exportGradedImageTiled,
  ExportResult,
} from '../../core/engine/TiledExporter';
import {
  exportGradedVideo,
  VideoExportCancelledError,
  VideoExportResult,
} from '../../core/engine/VideoExporter';
import { canNativeShareFile, shareOrDownloadFile } from '../../core/media/aiHandoff';
import { acquireFullResolutionCanvas } from '../../core/media/decoder';
import { useStudioStore } from '../../store/useStudioStore';

const SIZE_OPTIONS: Array<{ label: string; maxEdge: number | null }> = [
  { label: '原图分辨率', maxEdge: null },
  { label: '4K (4096px)', maxEdge: 4096 },
  { label: '2K (2048px)', maxEdge: 2048 },
  { label: '社交分享 (1280px)', maxEdge: 1280 },
];

const VIDEO_SIZE_OPTIONS: Array<{ label: string; maxEdge: number | null }> = [
  { label: '原片分辨率', maxEdge: null },
  { label: '4K (3840px)', maxEdge: 3840 },
  { label: '1080p (1920px)', maxEdge: 1920 },
  { label: '720p (1280px)', maxEdge: 1280 },
];

const VIDEO_FPS_OPTIONS: Array<{ label: string; fps: number | null }> = [
  { label: '原帧率', fps: null },
  { label: '60fps', fps: 60 },
  { label: '30fps', fps: 30 },
  { label: '24fps', fps: 24 },
];

const VIDEO_BITRATE_OPTIONS: Array<{ label: string; sub: string; bitrate: number }> = [
  { label: '高画质', sub: '16 Mbps', bitrate: 16_000_000 },
  { label: '标准', sub: '8 Mbps', bitrate: 8_000_000 },
  { label: '紧凑', sub: '4 Mbps', bitrate: 4_000_000 },
];

type OutputColorChoice = 'auto' | WorkingColorSpace;

const COLOR_SPACE_OPTIONS: Array<{ id: OutputColorChoice; label: string }> = [
  { id: 'auto', label: '保持原图' },
  { id: 'srgb', label: 'sRGB' },
  { id: 'display-p3', label: 'Display P3' },
  { id: 'adobe-rgb', label: 'Adobe RGB' },
];

export const ExportModal: React.FC = () => {
  const [format, setFormat] = useState<ExportFormat>('image/jpeg');
  const [bitDepth, setBitDepth] = useState<ExportBitDepth>(8);
  const [outputColorChoice, setOutputColorChoice] = useState<OutputColorChoice>('auto');
  const [quality, setQuality] = useState(94);
  const [maxEdge, setMaxEdge] = useState<number | null>(null);
  const [preserveIcc, setPreserveIcc] = useState(true);
  const [preserveExif, setPreserveExif] = useState(true);
  const [stripGps, setStripGps] = useState(true);

  // Video export options
  const [videoMaxEdge, setVideoMaxEdge] = useState<number | null>(null);
  const [videoFps, setVideoFps] = useState<number | null>(null);
  const [videoBitrate, setVideoBitrate] = useState<number>(8_000_000);
  const [preserveAudio, setPreserveAudio] = useState(true);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageText, setStageText] = useState('');
  const [result, setResult] = useState<ExportResult | null>(null);
  const [videoResult, setVideoResult] = useState<VideoExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const capabilities = useStudioStore((s) => s.capabilities);
  const videoCapabilities = useStudioStore((s) => s.videoCapabilities);
  const inputColorSpaceOverride = useStudioStore((s) => s.inputColorSpaceOverride);
  const adjustments = useStudioStore((s) => s.adjustments);
  const transform = useStudioStore((s) => s.transform);
  const activeLut = useStudioStore((s) => s.activeLut);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const pushToast = useStudioStore((s) => s.pushToast);

  const isVideo = Boolean(videoMedia);

  const effectiveSourceSpace: WorkingColorSpace = useMemo(() => {
    if (inputColorSpaceOverride) return inputColorSpaceOverride;
    const cs = media?.metadata.colorSpace;
    if (cs === 'display-p3') return 'display-p3';
    if (cs === 'adobe-rgb') return 'adobe-rgb';
    return 'srgb';
  }, [inputColorSpaceOverride, media]);

  const effectiveOutputSpace: WorkingColorSpace =
    outputColorChoice === 'auto' ? effectiveSourceSpace : outputColorChoice;

  const targetDims = useMemo(() => {
    if (videoMedia) {
      const dims = computeTransformedDimensions(
        videoMedia.originalWidth,
        videoMedia.originalHeight,
        transform,
      );
      let w = dims.outputWidth;
      let h = dims.outputHeight;
      if (videoMaxEdge && Math.max(w, h) > videoMaxEdge) {
        const s = videoMaxEdge / Math.max(w, h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      return { width: Math.max(2, w & ~1), height: Math.max(2, h & ~1) };
    }
    if (!media) return { width: 0, height: 0 };
    const dims = computeTransformedDimensions(media.originalWidth, media.originalHeight, transform);
    if (!maxEdge || Math.max(dims.outputWidth, dims.outputHeight) <= maxEdge) {
      return { width: dims.outputWidth, height: dims.outputHeight };
    }
    const s = maxEdge / Math.max(dims.outputWidth, dims.outputHeight);
    return {
      width: Math.max(1, Math.round(dims.outputWidth * s)),
      height: Math.max(1, Math.round(dims.outputHeight * s)),
    };
  }, [media, videoMedia, transform, maxEdge, videoMaxEdge]);

  const handleStartVideoExport = async () => {
    if (!videoMedia) return;
    setExporting(true);
    setProgress(0.02);
    setStageText('准备视频逐帧 GPU 渲染管线...');
    setErrorMsg(null);
    setVideoResult(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportGradedVideo(
        videoMedia.blob,
        videoMedia.metadata,
        adjustments,
        transform,
        activeLut,
        {
          maxEdge: videoMaxEdge,
          fps: videoFps,
          bitrate: videoBitrate,
          preserveAudio,
          signal: controller.signal,
          onProgress: (p, msg) => {
            setProgress(p);
            setStageText(msg);
          },
        },
      );
      setVideoResult(res);
      pushToast(
        'success',
        `视频导出完成（${res.width}×${res.height} · ${res.frameCount} 帧 · ${(res.blob.size / 1024).toFixed(0)} KB）`,
      );
    } catch (err) {
      if (err instanceof VideoExportCancelledError) {
        pushToast('info', '已取消视频导出任务');
      } else {
        const msg = err instanceof Error ? err.message : '视频导出失败';
        setErrorMsg(msg);
        pushToast('error', msg);
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const handleStartExport = async () => {
    if (videoMedia) {
      await handleStartVideoExport();
      return;
    }
    if (!media) return;
    setExporting(true);
    setProgress(0.02);
    setStageText('准备导出管线...');
    setErrorMsg(null);
    setResult(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const effectiveMeta = inputColorSpaceOverride
        ? { ...media.metadata, colorSpace: inputColorSpaceOverride }
        : media.metadata;

      const fullSource = await acquireFullResolutionCanvas(media, (stage) => {
        setStageText(stage);
      });

      let res: ExportResult;
      try {
        res = await exportGradedImageTiled(
          fullSource.canvas,
          adjustments,
          transform,
          activeLut,
          effectiveMeta,
          {
            format,
            bitDepth: format === 'image/png' ? bitDepth : 8,
            outputColorSpace: effectiveOutputSpace,
            quality: quality / 100,
            maxEdge,
            preserveExif,
            stripGps,
            preserveIcc,
            signal: controller.signal,
            onProgress: (p, msg) => {
              setProgress(p);
              setStageText(msg);
            },
          },
        );
      } finally {
        if (fullSource.shouldRelease) {
          fullSource.canvas.width = 0;
          fullSource.canvas.height = 0;
        }
      }
      setResult(res);
      pushToast(
        'success',
        `导出完成（${res.width}×${res.height} · ${res.bitDepth}-bit · ${res.outputColorSpace.toUpperCase()} · ${(res.blob.size / 1024).toFixed(0)} KB）`,
      );
    } catch (err) {
      if (err instanceof ExportCancelledError) {
        pushToast('info', '已取消导出任务');
      } else {
        const msg = err instanceof Error ? err.message : '导出失败';
        setErrorMsg(msg);
        pushToast('error', msg);
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const activeFile = videoResult?.file ?? result?.file ?? null;
  const canShare = activeFile ? canNativeShareFile(activeFile) : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => !exporting && setActiveModal('none')}
      data-testid="modal-export"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-white/15 bg-[#12141a] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-white">
              {isVideo && <Film className="h-4 w-4 text-amber-400" />}
              <span>{isVideo ? '高质量本地视频导出' : '高质量本地导出'}</span>
            </h2>
            <p className="font-mono text-[11px] text-zinc-400">
              输出尺寸：{targetDims.width} × {targetDims.height} px · 原始文件不被覆盖
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => setActiveModal('none')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
            data-testid="btn-close-export"
            aria-label="关闭导出窗口"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-4 pb-safe">
          {isVideo && videoMedia ? (
            <>
              {/* Detected Video Export Engine */}
              <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-2.5 text-[11px] text-sky-200">
                <div className="font-semibold text-sky-100">
                  导出引擎：
                  {videoCapabilities.preferredExportEngine === 'webcodecs-mp4'
                    ? 'WebCodecs H.264 逐帧编码 + 纯前端 MP4 封装'
                    : videoCapabilities.preferredExportEngine === 'mediarecorder'
                      ? 'MediaRecorder 兼容降级录制（浏览器未启用 WebCodecs）'
                      : '当前浏览器不支持本地视频编码'}
                </div>
                <p className="mt-0.5 text-[10px] text-sky-200/80">
                  纯本地 GPU 逐帧渲染，无需 SharedArrayBuffer 或上传云端；原时长{' '}
                  {videoMedia.durationSec.toFixed(1)}s · {Math.round(videoMedia.fps)}fps。
                </p>
              </div>

              {/* Video Resolution */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">输出分辨率</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {VIDEO_SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setVideoMaxEdge(opt.maxEdge);
                        setVideoResult(null);
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                        videoMaxEdge === opt.maxEdge
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Video FPS */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">输出帧率</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {VIDEO_FPS_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setVideoFps(opt.fps);
                        setVideoResult(null);
                      }}
                      className={`rounded-lg border py-1.5 text-[11px] font-medium transition-colors ${
                        videoFps === opt.fps
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Video Bitrate */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">目标码率</label>
                <div className="grid grid-cols-3 gap-2">
                  {VIDEO_BITRATE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setVideoBitrate(opt.bitrate);
                        setVideoResult(null);
                      }}
                      className={`rounded-xl border p-2 text-left transition-colors ${
                        videoBitrate === opt.bitrate
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="font-mono text-[10px] text-zinc-400">{opt.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Audio Passthrough Option */}
              <div className="space-y-1.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs">
                <label className="flex items-center justify-between text-zinc-200">
                  <span>无损保留原视频音轨</span>
                  <input
                    type="checkbox"
                    checked={preserveAudio}
                    disabled={exporting || !videoMedia.metadata.hasAudio}
                    onChange={(e) => setPreserveAudio(e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                <p className="text-[10px] text-zinc-400">
                  {videoMedia.metadata.hasAudio
                    ? videoMedia.metadata.audioPassthroughSupported
                      ? `已检出 ${videoMedia.metadata.audioCodec}（${videoMedia.metadata.audioSampleRate ?? 48000}Hz / ${videoMedia.metadata.audioChannels ?? 2}ch），将零重编码无损直通封装至 MP4。`
                      : `已检出 ${videoMedia.metadata.audioCodec ?? '音轨'}，当前 MP4 容器直通仅支持 AAC / Opus。`
                    : '源视频不含音轨，将仅导出视频轨道。'}
                </p>
              </div>
            </>
          ) : (
            <>
              {/* Photo Format Selector */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">输出格式</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['image/jpeg', 'JPEG', '通用 / 含 EXIF'],
                      ['image/png', 'PNG', '无损 / 16-bit'],
                      ['image/webp', 'WebP', '体积小'],
                    ] as const
                  ).map(([val, label, sub]) => (
                    <button
                      key={val}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setFormat(val);
                        setResult(null);
                      }}
                      className={`rounded-xl border p-2 text-left transition-colors ${
                        format === val
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                      data-testid={`export-format-${label.toLowerCase()}`}
                    >
                      <div className="text-xs font-semibold">{label}</div>
                      <div className="text-[10px] text-zinc-400">{sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 8-bit vs 16-bit PNG selector */}
              {format === 'image/png' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-300">PNG 位深精度</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        [8, '8-bit 标准 PNG', '通用兼容 · 体积适中'],
                        [16, '16-bit 高位深 PNG', 'GPU 浮点无损 · 适合二次调色'],
                      ] as const
                    ).map(([depth, label, sub]) => (
                      <button
                        key={depth}
                        type="button"
                        disabled={exporting}
                        onClick={() => {
                          setBitDepth(depth);
                          setResult(null);
                        }}
                        className={`rounded-xl border p-2 text-left transition-colors ${
                          bitDepth === depth
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                        }`}
                        data-testid={`export-bitdepth-${depth}`}
                      >
                        <div className="text-xs font-semibold">{label}</div>
                        <div className="text-[10px] text-zinc-400">{sub}</div>
                      </button>
                    ))}
                  </div>
                  {bitDepth === 16 && (
                    <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-400">
                      {capabilities.halfFloatColorBuffer
                        ? '通过 GPU RGBA32F 浮点直出编码为真 16-bit/通道 RGB PNG（48-bit），保留平滑暗部渐变；文件体积约为 8-bit PNG 的 2–3 倍。'
                        : '当前 GPU 浮点帧缓冲受限，将从高精度管线映射至 16-bit PNG 容器导出。'}
                    </p>
                  )}
                </div>
              )}

              {/* Quality Slider */}
              {format !== 'image/png' && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-zinc-300">编码质量</span>
                    <span className="font-mono text-amber-300">{quality}%</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    step={1}
                    disabled={exporting}
                    value={quality}
                    onChange={(e) => {
                      setQuality(Number(e.target.value));
                      setResult(null);
                    }}
                    className="studio-slider h-5 w-full"
                  />
                </div>
              )}

              {/* Output Color Space Selector */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-300">输出色彩空间</span>
                  <span className="font-mono text-[10px] text-zinc-400 uppercase">
                    当前：{effectiveOutputSpace}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {COLOR_SPACE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setOutputColorChoice(opt.id);
                        setResult(null);
                      }}
                      className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                        outputColorChoice === opt.id
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                      data-testid={`export-cs-${opt.id}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Resolution Selector */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">输出尺寸</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={exporting}
                      onClick={() => {
                        setMaxEdge(opt.maxEdge);
                        setResult(null);
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                        maxEdge === opt.maxEdge
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Metadata & Privacy Toggles */}
              <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-zinc-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>色彩配置与隐私选项</span>
                </div>

                <label className="flex items-center justify-between text-zinc-300">
                  <span>
                    保留原始 ICC 色彩配置
                    {media?.metadata.iccProfileName ? ` (${media.metadata.iccProfileName})` : ''}
                  </span>
                  <input
                    type="checkbox"
                    checked={preserveIcc}
                    disabled={exporting || format === 'image/webp'}
                    onChange={(e) => setPreserveIcc(e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>

                {format === 'image/jpeg' && (
                  <>
                    <label className="flex items-center justify-between text-zinc-300">
                      <span>保留拍摄 EXIF 参数（相机/光圈/快门）</span>
                      <input
                        type="checkbox"
                        checked={preserveExif}
                        disabled={exporting}
                        onChange={(e) => setPreserveExif(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>

                    <label className="flex items-center justify-between text-zinc-300">
                      <span>移除 GPS 地理位置隐私信息</span>
                      <input
                        type="checkbox"
                        checked={stripGps}
                        disabled={exporting || !preserveExif}
                        onChange={(e) => setStripGps(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                  </>
                )}
              </div>
            </>
          )}

          {/* Progress Bar */}
          {exporting && (
            <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
              <div className="flex items-center justify-between text-xs text-amber-200">
                <span className="truncate">{stageText}</span>
                <span className="ml-2 shrink-0 font-mono">{Math.round(progress * 100)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full bg-amber-400 transition-all duration-150"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancel}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 py-1.5 text-xs text-zinc-200 hover:bg-red-500/30"
                data-testid="btn-cancel-export"
              >
                <XCircle className="h-3.5 w-3.5" />
                取消导出
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          {/* Export Result Actions (Photo or Video) */}
          {videoResult ? (
            <div
              className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3"
              data-testid="export-result-box"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  视频导出完成 · {videoResult.width}×{videoResult.height} · {videoResult.frameCount} 帧 ·{' '}
                  {(videoResult.blob.size / 1024).toFixed(0)} KB
                </span>
              </div>
              <p className="text-[11px] text-emerald-200/80">
                引擎：{videoResult.exportEngine} · 耗时 {videoResult.durationMs}ms
                {videoResult.audioPreserved ? ' · 原音轨已无损保留' : ''}
              </p>
              {videoResult.audioNotice && (
                <p className="text-[10px] text-amber-200/90">{videoResult.audioNotice}</p>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {canShare && (
                  <button
                    type="button"
                    onClick={() =>
                      void shareOrDownloadFile(videoResult.file, {
                        preferShare: true,
                        title: videoResult.file.name,
                      })
                    }
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2.5 text-xs font-semibold text-black hover:bg-amber-400"
                  >
                    <Share2 className="h-4 w-4" />
                    存入相册 / 系统分享
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void shareOrDownloadFile(videoResult.file, { preferShare: false })
                  }
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold ${
                    canShare
                      ? 'border border-white/15 bg-white/10 text-white hover:bg-white/15'
                      : 'col-span-full bg-amber-500 text-black hover:bg-amber-400'
                  }`}
                  data-testid="btn-download-exported"
                >
                  <Download className="h-4 w-4" />
                  下载视频 ({videoResult.file.name})
                </button>
              </div>
            </div>
          ) : result ? (
            <div className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3" data-testid="export-result-box">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  已完成渲染 · {result.width}×{result.height} · {result.bitDepth}-bit ·{' '}
                  {result.outputColorSpace.toUpperCase()} · {(result.blob.size / 1024).toFixed(0)} KB
                </span>
              </div>
              <p className="text-[11px] text-emerald-200/80">
                分块渲染 {result.tileCount} 块（耗时 {result.durationMs}ms）
                {result.metadataApplied.iccPreserved ? ' · 已保留 ICC' : ''}
                {result.metadataApplied.exifPreserved
                  ? result.metadataApplied.gpsStripped
                    ? ' · 已保留 EXIF（已去除 GPS）'
                    : ' · 已保留 EXIF'
                  : ''}
              </p>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {canShare && (
                  <button
                    type="button"
                    onClick={() =>
                      void shareOrDownloadFile(result.file, {
                        preferShare: true,
                        title: result.file.name,
                      })
                    }
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2.5 text-xs font-semibold text-black hover:bg-amber-400"
                  >
                    <Share2 className="h-4 w-4" />
                    存入相册 / 系统分享
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void shareOrDownloadFile(result.file, { preferShare: false })
                  }
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold ${
                    canShare
                      ? 'border border-white/15 bg-white/10 text-white hover:bg-white/15'
                      : 'col-span-full bg-amber-500 text-black hover:bg-amber-400'
                  }`}
                  data-testid="btn-download-exported"
                >
                  <Download className="h-4 w-4" />
                  下载文件 ({result.file.name})
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={(!media && !videoMedia) || exporting}
              onClick={() => void handleStartExport()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-50"
              data-testid="btn-start-export"
            >
              <Download className="h-4 w-4" />
              {isVideo ? '开始逐帧 GPU 调色并导出本地视频' : '开始原分辨率本地渲染导出'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
