import React, { useMemo } from 'react';
import { HistogramData } from '../../core/engine/RenderBackend';

interface HistogramViewProps {
  histogram: HistogramData | null;
  showClipping: boolean;
  onToggleClipping: () => void;
  compact?: boolean;
}

function buildAreaPath(bins: Uint32Array, maxVal: number, width: number, height: number): string {
  if (maxVal <= 0) return '';
  const stepX = width / 255;
  let d = `M 0 ${height}`;
  // Downsample every 2 bins for crisp, fast SVG rendering
  for (let i = 0; i < 256; i += 2) {
    const v = Math.min(1, bins[i] / maxVal);
    const x = (i * stepX).toFixed(1);
    const y = (height - v * height * 0.94).toFixed(1);
    d += ` L ${x} ${y}`;
  }
  const lastV = Math.min(1, bins[255] / maxVal);
  d += ` L ${width} ${(height - lastV * height * 0.94).toFixed(1)} L ${width} ${height} Z`;
  return d;
}

export const HistogramView: React.FC<HistogramViewProps> = ({
  histogram,
  showClipping,
  onToggleClipping,
  compact = false,
}) => {
  const width = 256;
  const height = compact ? 52 : 76;

  const paths = useMemo(() => {
    if (!histogram) return null;
    // Ignore extreme spikes at bin 0 and 255 when normalizing vertical scale so midtones stay readable
    let peak = 1;
    for (let i = 2; i < 254; i++) {
      if (histogram.red[i] > peak) peak = histogram.red[i];
      if (histogram.green[i] > peak) peak = histogram.green[i];
      if (histogram.blue[i] > peak) peak = histogram.blue[i];
      if (histogram.luma[i] > peak) peak = histogram.luma[i];
    }
    // Soft cap if image is purely black/white
    if (peak <= 1) {
      peak = Math.max(histogram.luma[0], histogram.luma[255], 1);
    }

    return {
      r: buildAreaPath(histogram.red, peak, width, height),
      g: buildAreaPath(histogram.green, peak, width, height),
      b: buildAreaPath(histogram.blue, peak, width, height),
      y: buildAreaPath(histogram.luma, peak, width, height),
    };
  }, [histogram, height]);

  const hiPct = histogram ? (histogram.highlightClippedRatio * 100).toFixed(1) : '0.0';
  const shPct = histogram ? (histogram.shadowClippedRatio * 100).toFixed(1) : '0.0';
  const hiWarn = (histogram?.highlightClippedRatio ?? 0) > 0.015;
  const shWarn = (histogram?.shadowClippedRatio ?? 0) > 0.015;

  return (
    <div
      className={`rounded-xl border border-white/10 bg-[#0d0f14]/90 backdrop-blur-md ${
        compact ? 'p-2' : 'p-2.5'
      }`}
      data-testid="histogram-view"
    >
      <div className="mb-1 flex items-center justify-between gap-1 text-[10px] whitespace-nowrap">
        <span className="font-semibold tracking-wider text-zinc-400 uppercase">
          {compact ? 'RGB' : 'RGB / Luma 直方图'}
        </span>
        <button
          type="button"
          onClick={onToggleClipping}
          title="切换高光/阴影溢出斑马纹提示"
          className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono transition-colors ${
            showClipping
              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50'
              : 'bg-white/5 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span className={shWarn ? 'text-blue-400 font-semibold' : ''}>暗 {shPct}%</span>
          <span className="opacity-40">|</span>
          <span className={hiWarn ? 'text-red-400 font-semibold' : ''}>亮 {hiPct}%</span>
        </button>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-hidden rounded-lg bg-black/50"
        style={{ height }}
        preserveAspectRatio="none"
      >
        {/* Quarter gridlines */}
        <line x1="64" y1="0" x2="64" y2={height} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
        <line x1="128" y1="0" x2="128" y2={height} stroke="rgba(255,255,255,0.10)" strokeWidth="1" />
        <line x1="192" y1="0" x2="192" y2={height} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />

        {paths && (
          <g style={{ mixBlendMode: 'screen' }}>
            <path d={paths.r} fill="rgba(239, 68, 68, 0.48)" />
            <path d={paths.g} fill="rgba(34, 197, 94, 0.48)" />
            <path d={paths.b} fill="rgba(59, 130, 246, 0.52)" />
            <path d={paths.y} fill="none" stroke="rgba(255, 255, 255, 0.72)" strokeWidth="1.2" />
          </g>
        )}
      </svg>
    </div>
  );
};
