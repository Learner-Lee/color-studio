import React, { useState } from 'react';

export interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  precision?: number;
  gradientTrack?: string;
  onChange: (value: number) => void;
  onCommit?: () => void;
  onInteractChange?: (active: boolean) => void;
  testId?: string;
}

export const StudioSlider: React.FC<StudioSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  unit = '',
  precision = 0,
  gradientTrack,
  onChange,
  onCommit,
  onInteractChange,
  testId,
}) => {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');

  const isModified = Math.abs(value - defaultValue) > 1e-4;
  const range = Math.max(1e-6, max - min);
  const pct = ((value - min) / range) * 100;
  const zeroPct = min < 0 && max > 0 ? ((0 - min) / range) * 100 : 0;

  const fillLeft = min < 0 && max > 0 ? Math.min(zeroPct, pct) : 0;
  const fillWidth = min < 0 && max > 0 ? Math.abs(pct - zeroPct) : pct;

  const formatted =
    (value > 0 && min < 0 ? '+' : '') +
    (precision > 0 ? value.toFixed(precision) : Math.round(value).toString()) +
    (unit ? ` ${unit}` : '');

  const handleReset = () => {
    if (!isModified) return;
    onChange(defaultValue);
    onCommit?.();
  };

  const commitDraft = () => {
    setEditing(false);
    const parsed = Number(draftText);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(max, Math.max(min, parsed));
      onChange(clamped);
      onCommit?.();
    }
  };

  return (
    <div className="select-none py-1.5" data-testid={testId}>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <button
          type="button"
          onDoubleClick={handleReset}
          title="双击恢复默认值"
          className="flex items-center gap-1.5 text-left font-medium text-zinc-300 hover:text-white transition-colors"
        >
          <span>{label}</span>
          {isModified && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
        </button>

        {editing ? (
          <input
            type="number"
            inputMode="decimal"
            step={step}
            min={min}
            max={max}
            autoFocus
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDraft();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="w-16 rounded bg-zinc-800 px-1.5 py-0.5 text-right font-mono text-xs text-amber-300 outline-none ring-1 ring-amber-500/60"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraftText(precision > 0 ? value.toFixed(precision) : String(Math.round(value)));
              setEditing(true);
            }}
            title="点击精确输入数值"
            className={`min-w-[3.2rem] rounded px-1.5 py-0.5 text-right font-mono text-xs transition-colors ${
              isModified ? 'text-amber-300 bg-amber-500/10' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {formatted}
          </button>
        )}
      </div>

      <div className="relative flex h-6 items-center" onDoubleClick={handleReset}>
        {/* Track background */}
        <div
          className="pointer-events-none relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
          style={gradientTrack ? { background: gradientTrack } : undefined}
        >
          {!gradientTrack && (
            <div
              className="absolute top-0 bottom-0 bg-amber-400/90"
              style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
            />
          )}
          {min < 0 && max > 0 && (
            <div
              className="absolute top-0 bottom-0 w-[1.5px] bg-white/40"
              style={{ left: `${zeroPct}%` }}
            />
          )}
        </div>

        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerDown={() => onInteractChange?.(true)}
          onPointerUp={() => {
            onInteractChange?.(false);
            onCommit?.();
          }}
          onPointerCancel={() => onInteractChange?.(false)}
          onKeyUp={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              onCommit?.();
            }
          }}
          className="studio-slider absolute inset-0 h-full w-full"
        />
      </div>
    </div>
  );
};
