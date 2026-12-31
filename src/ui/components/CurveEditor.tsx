import React, { useMemo, useRef, useState } from 'react';
import { CurveChannelKey, CurvePoint } from '../../core/cgp/types';
import { buildMonotoneSpline, evaluateMonotoneSpline } from '../../core/color/spline';
import { HistogramData } from '../../core/engine/RenderBackend';

interface CurveEditorProps {
  channel: CurveChannelKey;
  points: CurvePoint[];
  histogram: HistogramData | null;
  onChange: (points: CurvePoint[]) => void;
  onCommit: () => void;
}

const CHANNEL_COLORS: Record<CurveChannelKey, string> = {
  rgb: '#f4f4f5',
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
};

export const CurveEditor: React.FC<CurveEditorProps> = ({
  channel,
  points,
  histogram,
  onChange,
  onCommit,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const size = 240;

  const curvePath = useMemo(() => {
    const spline = buildMonotoneSpline(points);
    const steps = 80;
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const y = evaluateMonotoneSpline(spline, x);
      const sx = (x * size).toFixed(1);
      const sy = ((1 - y) * size).toFixed(1);
      d += i === 0 ? `M ${sx} ${sy}` : ` L ${sx} ${sy}`;
    }
    return d;
  }, [points]);

  const histPath = useMemo(() => {
    if (!histogram) return '';
    const bins =
      channel === 'red'
        ? histogram.red
        : channel === 'green'
          ? histogram.green
          : channel === 'blue'
            ? histogram.blue
            : histogram.luma;
    let peak = 1;
    for (let i = 2; i < 254; i++) {
      if (bins[i] > peak) peak = bins[i];
    }
    let d = `M 0 ${size}`;
    for (let i = 0; i < 256; i += 4) {
      const v = Math.min(1, bins[i] / peak);
      d += ` L ${((i / 255) * size).toFixed(1)} ${(size - v * size * 0.65).toFixed(1)}`;
    }
    return `${d} L ${size} ${size} Z`;
  }, [histogram, channel]);

  const toNormalized = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, 1 - (clientY - rect.top) / rect.height));
    return [x, y];
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.preventDefault();
    const [nx, ny] = toNormalized(e.clientX, e.clientY);

    // Check hit against existing control points (generous touch radius)
    let hitIdx = -1;
    let bestDist = 0.085;
    points.forEach(([px, py], i) => {
      const d = Math.hypot(px - nx, py - ny);
      if (d < bestDist) {
        bestDist = d;
        hitIdx = i;
      }
    });

    if (hitIdx >= 0) {
      setActiveIdx(hitIdx);
      svgRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    // Add new control point if under limit (12)
    if (points.length < 12) {
      const newPt: CurvePoint = [Number(nx.toFixed(3)), Number(ny.toFixed(3))];
      const next: CurvePoint[] = [...points, newPt].sort(
        (a, b) => a[0] - b[0],
      );
      const insertedIdx = next.findIndex(
        ([px, py]) => Math.abs(px - nx) < 0.005 && Math.abs(py - ny) < 0.005,
      );
      onChange(next);
      setActiveIdx(insertedIdx >= 0 ? insertedIdx : null);
      svgRef.current?.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeIdx === null) return;
    const [nx, ny] = toNormalized(e.clientX, e.clientY);
    const next = points.map((p) => [p[0], p[1]] as CurvePoint);

    // Keep endpoints ordered cleanly between neighbors
    const prevX = activeIdx > 0 ? next[activeIdx - 1][0] + 0.02 : 0;
    const nextX = activeIdx < next.length - 1 ? next[activeIdx + 1][0] - 0.02 : 1;
    const clampedX = Math.min(nextX, Math.max(prevX, nx));
    next[activeIdx] = [Number(clampedX.toFixed(3)), Number(ny.toFixed(3))];
    onChange(next);
  };

  const handlePointerUp = () => {
    if (activeIdx !== null) {
      setActiveIdx(null);
      onCommit();
    }
  };

  const removePoint = (idx: number) => {
    if (idx <= 0 || idx >= points.length - 1 || points.length <= 2) return;
    const next = points.filter((_, i) => i !== idx);
    onChange(next);
    onCommit();
  };

  const stroke = CHANNEL_COLORS[channel];

  return (
    <div className="flex flex-col items-center">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${size} ${size}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full max-w-[260px] aspect-square touch-none rounded-xl border border-white/10 bg-[#0b0c10] shadow-inner cursor-crosshair"
        data-testid={`curve-editor-${channel}`}
      >
        {/* Subtle histogram backdrop */}
        {histPath && <path d={histPath} fill="rgba(255,255,255,0.06)" />}

        {/* 4x4 grid */}
        {[0.25, 0.5, 0.75].map((g) => (
          <React.Fragment key={g}>
            <line
              x1={g * size}
              y1={0}
              x2={g * size}
              y2={size}
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1"
            />
            <line
              x1={0}
              y1={g * size}
              x2={size}
              y2={g * size}
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1"
            />
          </React.Fragment>
        ))}

        {/* Identity diagonal reference */}
        <line
          x1={0}
          y1={size}
          x2={size}
          y2={0}
          stroke="rgba(255,255,255,0.16)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />

        {/* Monotone spline curve */}
        <path d={curvePath} fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" />

        {/* Control points */}
        {points.map(([px, py], idx) => (
          <g
            key={idx}
            onDoubleClick={(e) => {
              e.stopPropagation();
              removePoint(idx);
            }}
          >
            <circle
              cx={px * size}
              cy={(1 - py) * size}
              r={activeIdx === idx ? 7.5 : 5.5}
              fill={activeIdx === idx ? '#f59e0b' : '#18181b'}
              stroke={stroke}
              strokeWidth="2"
            />
          </g>
        ))}
      </svg>
      <p className="mt-1.5 text-[11px] text-zinc-500">
        点击添加控制点 · 拖动调节 · 双击中间控制点删除
      </p>
    </div>
  );
};
