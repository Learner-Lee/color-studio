import React from 'react';
import { Pipette, RotateCcw } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

export const ColorPanel: React.FC = () => {
  const color = useStudioStore((s) => s.adjustments.color);
  const eyedropperActive = useStudioStore((s) => s.eyedropperActive);
  const setColorParam = useStudioStore((s) => s.setColorParam);
  const setEyedropperActive = useStudioStore((s) => s.setEyedropperActive);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const resetColor = () => {
    setColorParam('temperature', 0);
    setColorParam('tint', 0);
    setColorParam('vibrance', 0);
    setColorParam('saturation', 0);
    commitHistory('重置色彩参数');
  };

  return (
    <div className="space-y-2" data-testid="panel-color">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          白平衡与感知色彩（OKLab）
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEyedropperActive(!eyedropperActive)}
            className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              eyedropperActive
                ? 'bg-sky-500 text-black'
                : 'border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
            data-testid="btn-wb-eyedropper"
          >
            <Pipette className="h-3.5 w-3.5" />
            <span>白平衡吸管</span>
          </button>
          <button
            type="button"
            onClick={resetColor}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      <StudioSlider
        label="色温 Temperature"
        value={color.temperature}
        min={-100}
        max={100}
        gradientTrack="linear-gradient(90deg, #3b82f6 0%, #52525b 50%, #f59e0b 100%)"
        onChange={(v) => setColorParam('temperature', v)}
        onCommit={() => commitHistory('调整色温')}
        onInteractChange={setIsInteracting}
        testId="slider-temperature"
      />
      <StudioSlider
        label="色调 Tint"
        value={color.tint}
        min={-100}
        max={100}
        gradientTrack="linear-gradient(90deg, #22c55e 0%, #52525b 50%, #ec4899 100%)"
        onChange={(v) => setColorParam('tint', v)}
        onCommit={() => commitHistory('调整色调')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="自然饱和度 Vibrance（肤色保护）"
        value={color.vibrance}
        min={-100}
        max={100}
        onChange={(v) => setColorParam('vibrance', v)}
        onCommit={() => commitHistory('调整自然饱和度')}
        onInteractChange={setIsInteracting}
      />
      <StudioSlider
        label="饱和度 Saturation"
        value={color.saturation}
        min={-100}
        max={100}
        onChange={(v) => setColorParam('saturation', v)}
        onCommit={() => commitHistory('调整饱和度')}
        onInteractChange={setIsInteracting}
        testId="slider-saturation"
      />
    </div>
  );
};
