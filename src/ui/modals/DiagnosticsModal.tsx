import React from 'react';
import { Cpu, ShieldCheck, Info, X } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';

export const DiagnosticsModal: React.FC = () => {
  const capabilities = useStudioStore((s) => s.capabilities);
  const media = useStudioStore((s) => s.media);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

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
            <h2 className="text-sm font-semibold text-white">设备能力、色彩空间与隐私诊断</h2>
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
          {/* GPU Capabilities */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
            <div className="font-semibold text-zinc-200 mb-1.5">本地 GPU 渲染引擎</div>
            <div className="flex justify-between text-zinc-400">
              <span>活动后端</span>
              <span className="font-mono text-amber-300 uppercase">{capabilities.backend} (RGBA32F LUT)</span>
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
              <span>WebGPU（Phase 2 渐进增强）</span>
              <span className="font-mono text-zinc-200">{capabilities.webgpuAvailable ? '浏览器已暴露' : '未启用'}</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>导出分块尺寸 / 代理上限</span>
              <span className="font-mono text-zinc-200">
                {capabilities.recommendedTileSize}px / {capabilities.recommendedProxyMaxEdge}px
              </span>
            </div>
          </div>

          {/* Current Media Metadata */}
          {meta && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
              <div className="font-semibold text-zinc-200 mb-1.5">当前照片元信息</div>
              <div className="flex justify-between text-zinc-400">
                <span>文件名</span>
                <span className="max-w-[65%] truncate font-mono text-zinc-200">{meta.fileName}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>原始分辨率 / 格式</span>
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
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 space-y-1 text-emerald-200/90">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              <span>纯前端本地隐私承诺</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              所有图像解码、GPU 调色、3D LUT 运算、直方图、分块导出与 IndexedDB 存储均在您的设备浏览器本地完成。本应用不设业务后端、不上传您的照片、不接入追踪统计，且支持 PWA 离线运行。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
