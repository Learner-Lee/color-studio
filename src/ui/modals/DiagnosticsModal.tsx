import React from 'react';
import { Cpu, Film, ShieldCheck, Info, X, Palette } from 'lucide-react';
import { AI_PROVIDER_CATALOG } from '../../core/ai/providers';
import { PreferredRenderBackend, WorkingColorSpace } from '../../core/engine/RenderBackend';
import { useStudioStore } from '../../store/useStudioStore';

export const DiagnosticsModal: React.FC = () => {
  const capabilities = useStudioStore((s) => s.capabilities);
  const videoCapabilities = useStudioStore((s) => s.videoCapabilities);
  const preferredBackend = useStudioStore((s) => s.preferredBackend);
  const backendFallbackReason = useStudioStore((s) => s.backendFallbackReason);
  const inputColorSpaceOverride = useStudioStore((s) => s.inputColorSpaceOverride);
  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const aiProviderConfig = useStudioStore((s) => s.aiProviderConfig);
  const hasEncryptedAiVault = useStudioStore((s) => s.hasEncryptedAiVault);
  const aiVaultLocked = useStudioStore((s) => s.aiVaultLocked);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const setPreferredBackend = useStudioStore((s) => s.setPreferredBackend);
  const setInputColorSpaceOverride = useStudioStore((s) => s.setInputColorSpaceOverride);

  const meta = media?.metadata;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => setActiveModal('none')}
      data-testid="modal-diagnostics"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-white/15 bg-[#12141a] p-4 pb-safe shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">设备能力、色彩管理与隐私诊断</h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('none')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* GPU Capabilities & Backend Selector */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
            <div className="font-semibold text-zinc-200">本地 GPU 渲染引擎（渐进增强）</div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['auto', '自动 (WebGPU 优先)'],
                  ['webgpu', '强制 WebGPU'],
                  ['webgl2', 'WebGL 2.0'],
                ] as Array<[PreferredRenderBackend, string]>
              ).map(([pref, label]) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setPreferredBackend(pref)}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    preferredBackend === pref
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                  }`}
                  data-testid={`backend-pref-${pref}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {backendFallbackReason && (
              <div className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                {backendFallbackReason}
              </div>
            )}

            <div className="space-y-1 pt-1">
              <div className="flex justify-between text-zinc-400">
                <span>当前活动后端</span>
                <span className="font-mono text-amber-300 uppercase" data-testid="diag-active-backend">
                  {capabilities.backend} ({capabilities.halfFloatColorBuffer ? 'Float FBO' : '8-bit'})
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>GPU 渲染器</span>
                <span className="max-w-[60%] truncate font-mono text-zinc-200">{capabilities.rendererName}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>最大纹理尺寸</span>
                <span className="font-mono text-zinc-200">{capabilities.maxTextureSize} px</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Display P3 广色域画布</span>
                <span className="font-mono text-zinc-200">{capabilities.displayP3Canvas ? '支持' : '回退 sRGB'}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>WebGPU 硬件接口</span>
                <span className="font-mono text-zinc-200">{capabilities.webgpuAvailable ? '浏览器已暴露' : '未启用'}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>导出分块尺寸 / 代理上限</span>
                <span className="font-mono text-zinc-200">
                  {capabilities.recommendedTileSize}px / {capabilities.recommendedProxyMaxEdge}px
                </span>
              </div>
            </div>
          </div>

          {/* Working Input Color Space Override */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
              <Palette className="h-3.5 w-3.5 text-violet-400" />
              <span>输入工作色域解析（支持 Adobe RGB / Display P3）</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  [null, '自动检测'],
                  ['srgb', 'sRGB'],
                  ['display-p3', 'Display P3'],
                  ['adobe-rgb', 'Adobe RGB'],
                ] as Array<[WorkingColorSpace | null, string]>
              ).map(([val, label]) => (
                <button
                  key={val ?? 'auto'}
                  type="button"
                  onClick={() => setInputColorSpaceOverride(val)}
                  className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                    inputColorSpaceOverride === val
                      ? 'border-violet-400 bg-violet-500/15 text-violet-200'
                      : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[10px] leading-relaxed text-zinc-400">
              自动依据 EXIF / ICC 解析输入色域并转入线性光工作空间；若遇到未内嵌 ICC 标签的 Adobe RGB 相机直出照片，可在此手动指定。
            </p>
          </div>

          {/* Local Video Capabilities (Phase 3) */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-zinc-200">
              <Film className="h-3.5 w-3.5 text-sky-400" />
              <span>本地视频编解码能力（无 SharedArrayBuffer 依赖）</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>H.264 / HEVC 硬件解码</span>
              <span className="font-mono text-zinc-200">
                {videoCapabilities.canPlayH264 ? 'H.264 ✓' : 'H.264 ✗'} ·{' '}
                {videoCapabilities.canPlayHevc ? 'HEVC ✓' : 'HEVC 受限'}
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>WebCodecs 逐帧编码 / 解码</span>
              <span className="font-mono text-zinc-200">
                {videoCapabilities.hasWebCodecsVideoEncoder ? 'Encoder ✓' : 'Encoder ✗'} /{' '}
                {videoCapabilities.hasWebCodecsVideoDecoder ? 'Decoder ✓' : 'Decoder ✗'}
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>视频导出路径</span>
              <span className="font-mono text-sky-300">{videoCapabilities.preferredExportEngine}</span>
            </div>
          </div>

          {/* Current Video Stream Metadata */}
          {videoMedia && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
              <div className="mb-1.5 font-semibold text-zinc-200">当前视频流元信息</div>
              <div className="flex justify-between text-zinc-400">
                <span>文件名</span>
                <span className="max-w-[65%] truncate font-mono text-zinc-200">
                  {videoMedia.metadata.fileName}
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>分辨率 / 帧率 / 时长</span>
                <span className="font-mono text-zinc-200">
                  {videoMedia.originalWidth}×{videoMedia.originalHeight} · {Math.round(videoMedia.fps)}fps ·{' '}
                  {videoMedia.durationSec.toFixed(1)}s
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>容器 / 视频编码</span>
                <span className="font-mono text-zinc-200">
                  {videoMedia.metadata.container.toUpperCase()} / {videoMedia.metadata.videoCodec}
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>色彩配置 / Log 检测</span>
                <span className="font-mono text-amber-300">{videoMedia.metadata.colorSpaceLabel}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>原音轨</span>
                <span className="font-mono text-zinc-200">
                  {videoMedia.metadata.hasAudio
                    ? `${videoMedia.metadata.audioCodec ?? '音频'} (${videoMedia.metadata.audioPassthroughSupported ? '支持 MP4 无损直通' : '受限'})`
                    : '无音轨'}
                </span>
              </div>
              {videoMedia.metadata.notices.length > 0 && (
                <div className="mt-2 space-y-1 rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  {videoMedia.metadata.notices.map((n, i) => (
                    <div key={i} className="flex gap-1.5">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{n}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Current Media Metadata */}
          {meta && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
              <div className="font-semibold text-zinc-200 mb-1.5">当前照片元信息</div>
              <div className="flex justify-between text-zinc-400">
                <span>文件名</span>
                <span className="max-w-[65%] truncate font-mono text-zinc-200">{meta.fileName}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>原始分辨率 / 解码路径</span>
                <span className="font-mono text-zinc-200">
                  {meta.width} × {meta.height} · {meta.format.toUpperCase()} ({media?.decodePath})
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>识别色彩空间</span>
                <span className="font-mono text-emerald-300 uppercase">
                  {meta.colorSpace} {meta.iccProfileName ? `(${meta.iccProfileName})` : ''}
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>解码画布与内存模式</span>
                <span className="font-mono text-zinc-200">
                  {media?.canvasColorSpace === 'display-p3' ? 'Display P3 真广色域' : 'sRGB'} ·{' '}
                  {media?.originalReleasedForMemory ? '高像素按需导出省内存' : '全分辨率常驻'}
                </span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>HDR Gain Map</span>
                <span className="font-mono text-zinc-200">{meta.hasHdrGainMap ? '已检出（当前 SDR 管线）' : '无'}</span>
              </div>
              {(meta.cameraMake || meta.cameraModel) && (
                <div className="flex justify-between text-zinc-400">
                  <span>拍摄设备</span>
                  <span className="text-zinc-200">
                    {[meta.cameraMake, meta.cameraModel].filter(Boolean).join(' ')}
                  </span>
                </div>
              )}
              {(meta.focalLength || meta.aperture || meta.shutterSpeed || meta.iso) && (
                <div className="flex justify-between text-zinc-400">
                  <span>曝光参数</span>
                  <span className="font-mono text-zinc-200">
                    {[meta.focalLength, meta.aperture, meta.shutterSpeed, meta.iso ? `ISO ${meta.iso}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              )}
              {meta.notices.length > 0 && (
                <div className="mt-2 space-y-1 rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  {meta.notices.map((n, i) => (
                    <div key={i} className="flex gap-1.5">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{n}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Privacy Architecture Guarantee */}
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 space-y-1.5 text-emerald-200/90">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                <span>纯前端本地隐私承诺与 BYOK 状态</span>
              </div>
              <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                {aiProviderConfig.apiKey.trim()
                  ? `BYOK: ${AI_PROVIDER_CATALOG[aiProviderConfig.provider].shortLabel} (会话就绪)`
                  : hasEncryptedAiVault && aiVaultLocked
                    ? 'BYOK: 加密库已锁定'
                    : 'BYOK: 未启用 (0 外网请求)'}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed">
              所有图像/RAW/视频解码、GPU 调色、3D LUT、直方图、分块与视频导出及 IndexedDB 存储均在本地浏览器完成。未主动启用 BYOK 时不产生任何外网请求；即便您主动配置自有 API Key 并通过「发送前审查弹窗」确认，也仅由浏览器直连发送已剥离 EXIF/GPS 的 ≤1280px 压缩分析图，原片永不上传至任何服务器。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
