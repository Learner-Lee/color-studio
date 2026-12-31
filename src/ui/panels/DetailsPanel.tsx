import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

export const DetailsPanel: React.FC = () => {
  const details = useStudioStore((s) => s.adjustments.details);
  const setDetailsParam = useStudioStore((s) => s.setDetailsParam);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const resetDetails = () => {
    setDetailsParam('sharpness', 0);
    setDetailsParam('vignette', 0);
    setDetailsParam('grain', 0);
    setDetailsParam('grain_size', 35);
    commitHistory('重置细节与质感');
  };

  return (
    <div className="space-y-1.5" data-testid="panel-details">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          细节与胶片质感
        </span>
        <button
          type="button"
          onClick={resetDetails}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
          重置
        </button>
      </div>

      <StudioSlider
        label="锐化 Sharpness（亮度反锐化）"
        value={details.sharpness}
        min={0}
        max={100}
        onChange={(v) => setDetailsParam('sharpness', v)}
        onCommit={() => commitHistory('调整锐化')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="暗角 Vignette（负暗正亮）"
        value={details.vignette}
        min={-100}
        max={100}
        onChange={(v) => setDetailsParam('vignette', v)}
        onCommit={() => commitHistory('调整暗角')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="胶片颗粒 Grain（尺度无关）"
        value={details.grain}
        min={0}
        max={100}
        onChange={(v) => setDetailsParam('grain', v)}
        onCommit={() => commitHistory('调整胶片颗粒')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="颗粒粗细 Grain Size"
        value={details.grain_size}
        min={0}
        max={100}
        defaultValue={35}
        onChange={(v) => setDetailsParam('grain_size', v)}
        onCommit={() => commitHistory('调整颗粒粗细')}
        onInteractChange={setIsInteracting}
      />

      <p className="rounded-lg bg-white/[0.03] px-2.5 py-2 text-[11px] leading-relaxed text-zinc-500">
        清晰度（Clarity）、纹理（Texture）、去雾（Dehaze）与双边降噪将在 Phase 2 多 Pass 空间卷积管线中上线，避免伪造低质量滤镜。
      </p>
    </div>
  );
};
