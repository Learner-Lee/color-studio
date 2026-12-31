import React, { useRef, useState } from 'react';
import { ColorWheelValue } from '../../core/cgp/types';
import { StudioSlider } from './StudioSlider';

interface ColorWheelControlProps {
  label: string;
  value: ColorWheelValue;
  onChange: (patch: Partial<ColorWheelValue>) => void;
  onCommit: () => void;
  onInteractChange?: (active: boolean) => void;
}

export const ColorWheelControl: React.FC<ColorWheelControlProps> = ({
  label,
  value,
  onChange,
  onCommit,
  onInteractChange,
}) => {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2;
    const dx = (clientX - cx) / radius;
    const dy = (clientY - cy) / radius;

    const dist = Math.min(1, Math.hypot(dx, dy));
    // Standard color wheel angle: 0° = Red (right), 120° = Green, 240° = Blue
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (deg < 0) deg += 360;

    onChange({
      hue: Math.round(deg),
      saturation: Math.round(dist * 100),
    });
  };

  const rad = (value.hue * Math.PI) / 180;
  const rPct = (value.saturation / 100) * 48;
  const handleLeft = 50 + Math.cos(rad) * rPct;
  const handleTop = 50 + Math.sin(rad) * rPct;

  const resetWheel = () => {
    onChange({ hue: 0, saturation: 0, luminance: 0 });
    onCommit();
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full items-center justify-between text-xs">
        <span className="font-medium text-zinc-200">{label}</span>
        <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
          <span>
            H {Math.round(value.hue)}° · S {Math.round(value.saturation)}%
          </span>
          {(value.saturation > 0 || value.luminance !== 0) && (
            <button
              type="button"
              onClick={resetWheel}
              className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:bg-white/20"
            >
              重置
            </button>
          )}
        </div>
      </div>

      {/* Interactive Hue/Saturation Disk */}
      <div
        ref={wheelRef}
        onPointerDown={(e) => {
          e.preventDefault();
          setDragging(true);
          onInteractChange?.(true);
          wheelRef.current?.setPointerCapture(e.pointerId);
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          if (!dragging) return;
          setDragging(false);
          onInteractChange?.(false);
          onCommit();
        }}
        onDoubleClick={resetWheel}
        className="relative h-44 w-44 touch-none rounded-full border border-white/15 shadow-lg cursor-crosshair"
        style={{
          background:
            'radial-gradient(circle, rgba(24,24,28,0.94) 0%, rgba(24,24,28,0.22) 55%, rgba(24,24,28,0) 100%), conic-gradient(from 90deg, #ff2a2a, #ffea2a, #2aff2a, #2affff, #2a2aff, #ff2aff, #ff2a2a)',
        }}
      >
        {/* Crosshair */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/15" />
        <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/15" />
        <div className="pointer-events-none absolute inset-[25%] rounded-full border border-white/10" />

        {/* Active vector line */}
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100">
          <line
            x1="50"
            y1="50"
            x2={handleLeft}
            y2={handleTop}
            stroke="rgba(255,255,255,0.65)"
            strokeWidth="1.2"
          />
        </svg>

        {/* Thumb */}
        <div
          className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-md"
          style={{
            left: `${handleLeft}%`,
            top: `${handleTop}%`,
            backgroundColor:
              value.saturation > 1
                ? `hsl(${value.hue}, ${Math.min(100, value.saturation + 15)}%, 55%)`
                : '#27272a',
          }}
        />
      </div>

      {/* Luminance slider */}
      <div className="w-full">
        <StudioSlider
          label="明度偏移"
          value={value.luminance}
          min={-100}
          max={100}
          step={1}
          defaultValue={0}
          onChange={(v) => onChange({ luminance: v })}
          onCommit={onCommit}
          onInteractChange={onInteractChange}
        />
      </div>
    </div>
  );
};
