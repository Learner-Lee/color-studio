import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { HslColorKey } from '../../core/cgp/types';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

const HSL_BANDS: Array<{ key: HslColorKey; label: string; dot: string }> = [
  { key: 'red', label: '红', dot: '#ef4444' },
  { key: 'orange', label: '橙', dot: '#f97316' },
  { key: 'yellow', label: '黄', dot: '#eab308' },
  { key: 'green', label: '绿', dot: '#22c55e' },
  { key: 'aqua', label: '青', dot: '#06b6d4' },
  { key: 'blue', label: '蓝', dot: '#3b82f6' },
  { key: 'purple', label: '紫', dot: '#a855f7' },
  { key: 'magenta', label: '洋红', dot: '#ec4899' },
];

export const HslPanel: React.FC = () => {
  const [selected, setSelected] = useState<HslColorKey>('orange');
  const hsl = useStudioStore((s) => s.adjustments.hsl);
  const setHslParam = useStudioStore((s) => s.setHslParam);
  const resetHslBand = useStudioStore((s) => s.resetHslBand);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const band = hsl[selected];
  const currentMeta = HSL_BANDS.find((b) => b.key === selected)!;

  return (
    <div className="space-y-3" data-testid="panel-hsl">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          HSL 8 色独立混合器
        </span>
        <button
          type="button"
          onClick={() => resetHslBand(selected)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
          重置{currentMeta.label}色
        </button>
      </div>

      {/* 8 Color Swatches */}
      <div className="grid grid-cols-8 gap-1.5">
        {HSL_BANDS.map((item) => {
          const val = hsl[item.key];
          const dirty = val.hue !== 0 || val.saturation !== 0 || val.lightness !== 0;
          const active = item.key === selected;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setSelected(item.key)}
              className={`relative flex flex-col items-center gap-1 rounded-xl border py-1.5 transition-all ${
                active
                  ? 'border-white/50 bg-white/10 scale-105'
                  : 'border-white/5 bg-white/[0.03] hover:bg-white/[0.07]'
              }`}
              data-testid={`hsl-swatch-${item.key}`}
            >
              <span
                className="h-4 w-4 rounded-full shadow ring-1 ring-black/40"
                style={{ backgroundColor: item.dot }}
              />
              <span className="text-[10px] text-zinc-300">{item.label}</span>
              {dirty && (
                <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </button>
          );
        })}
      </div>

      <div className="space-y-1">
        <StudioSlider
          label={`${currentMeta.label} · 色相 Hue`}
          value={band.hue}
          min={-100}
          max={100}
          onChange={(v) => setHslParam(selected, 'hue', v)}
          onCommit={() => commitHistory(`调整 HSL ${currentMeta.label}色相`)}
          onInteractChange={setIsInteracting}
        />
        <StudioSlider
          label={`${currentMeta.label} · 饱和度 Saturation`}
          value={band.saturation}
          min={-100}
          max={100}
          onChange={(v) => setHslParam(selected, 'saturation', v)}
          onCommit={() => commitHistory(`调整 HSL ${currentMeta.label}饱和度`)}
          onInteractChange={setIsInteracting}
        />
        <StudioSlider
          label={`${currentMeta.label} · 明度 Lightness`}
          value={band.lightness}
          min={-100}
          max={100}
          onChange={(v) => setHslParam(selected, 'lightness', v)}
          onCommit={() => commitHistory(`调整 HSL ${currentMeta.label}明度`)}
          onInteractChange={setIsInteracting}
        />
      </div>
    </div>
  );
};
