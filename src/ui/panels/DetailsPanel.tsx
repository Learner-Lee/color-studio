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
    setDetailsParam('clarity', 0);
    setDetailsParam('texture', 0);
    setDetailsParam('dehaze', 0);
    setDetailsParam('denoise', 0);
    setDetailsParam('vignette', 0);
    setDetailsParam('grain', 0);
    setDetailsParam('grain_size', 35);
    commitHistory('重置细节与空间滤镜');
  };

  return (
    <div className="space-y-1.5" data-testid="panel-details">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          细节、多 Pass 空间滤镜与质感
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
        label="清晰度 Clarity（中频局部对比）"
        value={details.clarity}
        min={-100}
        max={100}
        onChange={(v) => setDetailsParam('clarity', v)}
        onCommit={() => commitHistory('调整清晰度')}
        onInteractChange={setIsInteracting}
        testId="slider-clarity"
      />
      <StudioSlider
        label="纹理 Texture（高频微细节）"
        value={details.texture}
        min={-100}
        max={100}
        onChange={(v) => setDetailsParam('texture', v)}
        onCommit={() => commitHistory('调整纹理')}
        onInteractChange={setIsInteracting}
        testId="slider-texture"
      />
      <StudioSlider
        label="去雾 Dehaze（暗通道大气去雾）"
        value={details.dehaze}
        min={-100}
        max={100}
        onChange={(v) => setDetailsParam('dehaze', v)}
        onCommit={() => commitHistory('调整去雾')}
        onInteractChange={setIsInteracting}
        testId="slider-dehaze"
      />
      <StudioSlider
        label="降噪 Denoise（保边双边滤波）"
        value={details.denoise}
        min={0}
        max={100}
        onChange={(v) => setDetailsParam('denoise', v)}
        onCommit={() => commitHistory('调整降噪')}
        onInteractChange={setIsInteracting}
        testId="slider-denoise"
      />

      <div className="my-2 border-t border-white/10" />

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
    </div>
  );
};
