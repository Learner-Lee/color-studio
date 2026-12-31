import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { CurveChannelKey, CurvePoint } from '../../core/cgp/types';
import { useStudioStore } from '../../store/useStudioStore';
import { CurveEditor } from '../components/CurveEditor';

const CHANNELS: Array<{ key: CurveChannelKey; label: string; colorClass: string }> = [
  { key: 'rgb', label: 'RGB 主曲线', colorClass: 'text-white' },
  { key: 'red', label: '红 R', colorClass: 'text-red-400' },
  { key: 'green', label: '绿 G', colorClass: 'text-emerald-400' },
  { key: 'blue', label: '蓝 B', colorClass: 'text-sky-400' },
];

const CURVE_PRESETS: Array<{ name: string; points: CurvePoint[] }> = [
  {
    name: '线性',
    points: [
      [0, 0],
      [1, 1],
    ],
  },
  {
    name: '柔和胶片 S',
    points: [
      [0, 0.03],
      [0.25, 0.23],
      [0.5, 0.51],
      [0.75, 0.78],
      [1, 0.98],
    ],
  },
  {
    name: '强对比 S',
    points: [
      [0, 0],
      [0.22, 0.16],
      [0.5, 0.5],
      [0.78, 0.85],
      [1, 1],
    ],
  },
  {
    name: '哑光褪色',
    points: [
      [0, 0.08],
      [0.28, 0.28],
      [0.72, 0.74],
      [1, 0.96],
    ],
  },
];

export const CurvesPanel: React.FC = () => {
  const [channel, setChannel] = useState<CurveChannelKey>('rgb');
  const curves = useStudioStore((s) => s.adjustments.curves);
  const histogram = useStudioStore((s) => s.histogram);
  const setCurvePoints = useStudioStore((s) => s.setCurvePoints);
  const resetCurveChannel = useStudioStore((s) => s.resetCurveChannel);
  const commitHistory = useStudioStore((s) => s.commitHistory);

  return (
    <div className="space-y-3" data-testid="panel-curves">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 gap-1 rounded-xl bg-white/[0.04] p-1">
          {CHANNELS.map((ch) => (
            <button
              key={ch.key}
              type="button"
              onClick={() => setChannel(ch.key)}
              className={`flex-1 rounded-lg py-1 text-[11px] font-semibold transition-colors ${
                channel === ch.key
                  ? `bg-zinc-800 ${ch.colorClass} shadow`
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => resetCurveChannel(channel)}
          title="重置当前通道曲线"
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      <CurveEditor
        channel={channel}
        points={curves[channel]}
        histogram={histogram}
        onChange={(pts) => setCurvePoints(channel, pts)}
        onCommit={() => commitHistory(`调整 ${channel.toUpperCase()} 曲线`)}
      />

      <div className="grid grid-cols-4 gap-1.5">
        {CURVE_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            onClick={() => {
              setCurvePoints(channel, preset.points);
              commitHistory(`应用曲线预设：${preset.name}`);
            }}
            className="rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/10"
          >
            {preset.name}
          </button>
        ))}
      </div>
    </div>
  );
};
