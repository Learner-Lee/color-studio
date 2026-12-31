import React, { useState } from 'react';
import { useStudioStore } from '../../store/useStudioStore';
import { ColorWheelControl } from '../components/ColorWheelControl';
import { StudioSlider } from '../components/StudioSlider';

type WheelZone = 'shadows' | 'midtones' | 'highlights' | 'global';

const ZONES: Array<{ key: WheelZone; label: string }> = [
  { key: 'shadows', label: '阴影' },
  { key: 'midtones', label: '中间调' },
  { key: 'highlights', label: '高光' },
  { key: 'global', label: '全局' },
];

export const WheelsPanel: React.FC = () => {
  const [zone, setZone] = useState<WheelZone>('shadows');
  const wheels = useStudioStore((s) => s.adjustments.color_wheels);
  const setColorWheel = useStudioStore((s) => s.setColorWheel);
  const setColorWheelMeta = useStudioStore((s) => s.setColorWheelMeta);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const currentZone = ZONES.find((z) => z.key === zone)!;

  return (
    <div className="space-y-3" data-testid="panel-wheels">
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-white/[0.04] p-1">
        {ZONES.map((z) => {
          const w = wheels[z.key];
          const modified = w.saturation > 0 || w.luminance !== 0;
          return (
            <button
              key={z.key}
              type="button"
              onClick={() => setZone(z.key)}
              className={`relative rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                zone === z.key ? 'bg-zinc-800 text-amber-300 shadow' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {z.label}
              {modified && (
                <span className="absolute top-1 right-1.5 h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </button>
          );
        })}
      </div>

      <ColorWheelControl
        label={`${currentZone.label}色轮`}
        value={wheels[zone]}
        onChange={(patch) => setColorWheel(zone, patch)}
        onCommit={() => commitHistory(`调整${currentZone.label}色轮`)}
        onInteractChange={setIsInteracting}
      />

      <div className="border-t border-white/10 pt-2">
        <StudioSlider
          label="混合平滑度 Blending"
          value={wheels.blending}
          min={0}
          max={100}
          defaultValue={50}
          unit="%"
          onChange={(v) => setColorWheelMeta({ blending: v })}
          onCommit={() => commitHistory('调整色轮混合度')}
          onInteractChange={setIsInteracting}
        />
        <StudioSlider
          label="暗亮色彩平衡 Balance"
          value={wheels.balance}
          min={-100}
          max={100}
          defaultValue={0}
          onChange={(v) => setColorWheelMeta({ balance: v })}
          onCommit={() => commitHistory('调整色轮平衡')}
          onInteractChange={setIsInteracting}
        />
      </div>
    </div>
  );
};
