import React from 'react';
import { FlipHorizontal, FlipVertical, RotateCcw, RotateCw } from 'lucide-react';
import { AspectRatioPreset } from '../../core/cgp/types';
import { computeTransformedDimensions } from '../../core/color/colorMath';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

const ASPECT_PRESETS: Array<{ value: AspectRatioPreset; label: string }> = [
  { value: 'original', label: '原比例' },
  { value: 'free', label: '自由' },
  { value: '1:1', label: '1:1' },
  { value: '4:5', label: '4:5' },
  { value: '3:4', label: '3:4' },
  { value: '4:3', label: '4:3' },
  { value: '3:2', label: '3:2' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
];

export const CropPanel: React.FC = () => {
  const media = useStudioStore((s) => s.media);
  const transform = useStudioStore((s) => s.transform);
  const rotate90 = useStudioStore((s) => s.rotate90);
  const toggleFlip = useStudioStore((s) => s.toggleFlip);
  const setStraighten = useStudioStore((s) => s.setStraighten);
  const setAspectRatio = useStudioStore((s) => s.setAspectRatio);
  const resetTransform = useStudioStore((s) => s.resetTransform);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const dims = media
    ? computeTransformedDimensions(media.originalWidth, media.originalHeight, transform)
    : null;

  return (
    <div className="space-y-3" data-testid="panel-crop">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
            轻量非破坏裁剪 / 旋转 / 拉直
          </span>
          {dims && (
            <p className="font-mono text-[10px] text-zinc-500">
              输出尺寸：{dims.outputWidth} × {dims.outputHeight} px
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={resetTransform}
          className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RotateCcw className="h-3 w-3" />
          还原几何
        </button>
      </div>

      {/* Rotate & Flip Buttons */}
      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => rotate90('ccw')}
          className="flex flex-col items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-[11px] text-zinc-200 hover:bg-white/10"
          data-testid="btn-rotate-ccw"
        >
          <RotateCcw className="h-4 w-4" />
          <span>左转 90°</span>
        </button>
        <button
          type="button"
          onClick={() => rotate90('cw')}
          className="flex flex-col items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-[11px] text-zinc-200 hover:bg-white/10"
          data-testid="btn-rotate-cw"
        >
          <RotateCw className="h-4 w-4" />
          <span>右转 90°</span>
        </button>
        <button
          type="button"
          onClick={() => toggleFlip('h')}
          className={`flex flex-col items-center gap-1 rounded-xl border py-2 text-[11px] transition-colors ${
            transform.flip_h
              ? 'border-amber-400 bg-amber-500/15 text-amber-200'
              : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/10'
          }`}
        >
          <FlipHorizontal className="h-4 w-4" />
          <span>水平翻转</span>
        </button>
        <button
          type="button"
          onClick={() => toggleFlip('v')}
          className={`flex flex-col items-center gap-1 rounded-xl border py-2 text-[11px] transition-colors ${
            transform.flip_v
              ? 'border-amber-400 bg-amber-500/15 text-amber-200'
              : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/10'
          }`}
        >
          <FlipVertical className="h-4 w-4" />
          <span>垂直翻转</span>
        </button>
      </div>

      {/* Straighten Slider (auto-inscribed so zero black corners) */}
      <StudioSlider
        label="水平拉直 Straighten（自动防黑边）"
        value={transform.straighten_deg}
        min={-45}
        max={45}
        step={0.5}
        precision={1}
        unit="°"
        onChange={setStraighten}
        onCommit={() => commitHistory('水平拉直')}
        onInteractChange={setIsInteracting}
        testId="slider-straighten"
      />

      {/* Aspect Ratio Presets */}
      <div>
        <p className="mb-1.5 text-[11px] font-medium text-zinc-400">画幅比例（画面可直接拖动裁剪框）</p>
        <div className="grid grid-cols-5 gap-1.5">
          {ASPECT_PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setAspectRatio(p.value)}
              className={`rounded-lg border py-1.5 text-[11px] font-medium transition-colors ${
                transform.aspect_ratio === p.value
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/10'
              }`}
              data-testid={`aspect-${p.value}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
