import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

export const LightPanel: React.FC = () => {
  const light = useStudioStore((s) => s.adjustments.light);
  const tone = useStudioStore((s) => s.adjustments.tone);
  const setLightParam = useStudioStore((s) => s.setLightParam);
  const setToneParam = useStudioStore((s) => s.setToneParam);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const resetLight = () => {
    setLightParam('exposure_ev', 0);
    setLightParam('contrast', 0);
    setLightParam('highlights', 0);
    setLightParam('shadows', 0);
    setLightParam('whites', 0);
    setLightParam('blacks', 0);
    setLightParam('brilliance', 0);
    setLightParam('fade', 0);
    setToneParam('filmic_shoulder', 0);
    setToneParam('shadow_toe', 0);
    setToneParam('local_contrast', 0);
    commitHistory('重置光线与电影影调参数');
  };

  return (
    <div className="space-y-1" data-testid="panel-light">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          基础光影（线性 + 色调映射）
        </span>
        <button
          type="button"
          onClick={resetLight}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
          重置
        </button>
      </div>

      <StudioSlider
        label="曝光 Exposure"
        value={light.exposure_ev}
        min={-4}
        max={4}
        step={0.05}
        precision={2}
        unit="EV"
        onChange={(v) => setLightParam('exposure_ev', v)}
        onCommit={() => commitHistory('调整曝光')}
        onInteractChange={setIsInteracting}
        testId="slider-exposure"
      />
      <StudioSlider
        label="对比度 Contrast"
        value={light.contrast}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('contrast', v)}
        onCommit={() => commitHistory('调整对比度')}
        onInteractChange={setIsInteracting}
        testId="slider-contrast"
      />
      <StudioSlider
        label="高光 Highlights"
        value={light.highlights}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('highlights', v)}
        onCommit={() => commitHistory('调整高光')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="阴影 Shadows"
        value={light.shadows}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('shadows', v)}
        onCommit={() => commitHistory('调整阴影')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="白色色阶 Whites"
        value={light.whites}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('whites', v)}
        onCommit={() => commitHistory('调整白色色阶')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="黑色色阶 Blacks"
        value={light.blacks}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('blacks', v)}
        onCommit={() => commitHistory('调整黑色色阶')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="鲜明度 Brilliance"
        value={light.brilliance}
        min={-100}
        max={100}
        onChange={(v) => setLightParam('brilliance', v)}
        onCommit={() => commitHistory('调整鲜明度')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="褪色 Fade（黑位抬升）"
        value={light.fade}
        min={0}
        max={100}
        onChange={(v) => setLightParam('fade', v)}
        onCommit={() => commitHistory('调整褪色')}
        onInteractChange={setIsInteracting}
      />

      <div className="my-2 border-t border-white/10 pt-2">
        <span className="text-[10px] font-semibold tracking-wider text-amber-300/90 uppercase">
          LUMA 光学影调（抗 Smart HDR 平坦感）
        </span>
      </div>

      <StudioSlider
        label="电影高光滚降 Filmic Shoulder"
        value={tone?.filmic_shoulder ?? 0}
        min={0}
        max={100}
        onChange={(v) => setToneParam('filmic_shoulder', v)}
        onCommit={() => commitHistory('调整 Filmic 高光滚降')}
        onInteractChange={setIsInteracting}
        testId="slider-filmic-shoulder"
      />
      <StudioSlider
        label="暗部黑位扎根 Shadow Toe"
        value={tone?.shadow_toe ?? 0}
        min={0}
        max={100}
        onChange={(v) => setToneParam('shadow_toe', v)}
        onCommit={() => commitHistory('调整 Shadow Toe 暗部扎根')}
        onInteractChange={setIsInteracting}
        testId="slider-shadow-toe"
      />
      <StudioSlider
        label="立体局部对比 Local Contrast"
        value={tone?.local_contrast ?? 0}
        min={-100}
        max={100}
        onChange={(v) => setToneParam('local_contrast', v)}
        onCommit={() => commitHistory('调整立体局部对比')}
        onInteractChange={setIsInteracting}
        testId="slider-local-contrast"
      />
    </div>
  );
};
