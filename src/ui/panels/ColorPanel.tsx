import React from 'react';
import { AlertTriangle, Film, Pipette, RotateCcw } from 'lucide-react';
import { getLogProfileMeta, INPUT_COLOR_PROFILES } from '../../core/color/logProfiles';
import { SoftProofMode } from '../../core/engine/RenderBackend';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

const SOFT_PROOF_OPTIONS: Array<{ id: SoftProofMode; label: string }> = [
  { id: 'off', label: '关闭' },
  { id: 'srgb', label: 'sRGB' },
  { id: 'display-p3', label: 'P3' },
  { id: 'adobe-rgb', label: 'Adobe RGB' },
];

export const ColorPanel: React.FC = () => {
  const color = useStudioStore((s) => s.adjustments.color);
  const inputProfile = useStudioStore((s) => s.adjustments.input_profile);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const eyedropperActive = useStudioStore((s) => s.eyedropperActive);
  const softProof = useStudioStore((s) => s.softProof);
  const showGamutWarning = useStudioStore((s) => s.showGamutWarning);
  const setColorParam = useStudioStore((s) => s.setColorParam);
  const setInputProfile = useStudioStore((s) => s.setInputProfile);
  const setEyedropperActive = useStudioStore((s) => s.setEyedropperActive);
  const setSoftProof = useStudioStore((s) => s.setSoftProof);
  const toggleGamutWarning = useStudioStore((s) => s.toggleGamutWarning);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  const activeProfileMeta = getLogProfileMeta(inputProfile);

  const resetColor = () => {
    setColorParam('temperature', 0);
    setColorParam('tint', 0);
    setColorParam('vibrance', 0);
    setColorParam('saturation', 0);
    commitHistory('重置色彩参数');
  };

  return (
    <div className="space-y-2.5" data-testid="panel-color">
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

      {/* Camera Log / HDR Input Device Transform (IDT) */}
      <div className="rounded-xl border border-white/10 bg-white/[0.025] p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Film className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-[11px] font-medium text-zinc-200">
              相机 Log / HDR 输入转换（IDT）
            </span>
          </div>
          {videoMedia && (
            <span className="font-mono text-[10px] text-amber-300/90">
              {activeProfileMeta.gamutLabel}
            </span>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1">
          {INPUT_COLOR_PROFILES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setInputProfile(p.id)}
              title={p.description}
              className={`rounded-lg border px-1 py-1 text-[10px] font-medium transition-colors ${
                inputProfile === p.id
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
              }`}
              data-testid={`input-profile-${p.id}`}
            >
              {p.shortLabel}
            </button>
          ))}
        </div>
        {activeProfileMeta.honestNotice && (
          <p className="rounded-lg bg-amber-500/10 px-2 py-1 text-[10px] leading-relaxed text-amber-200/90">
            {activeProfileMeta.honestNotice}
          </p>
        )}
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

      {/* Soft Proofing & Out-of-Gamut Warning */}
      <div className="mt-2 rounded-xl border border-white/10 bg-white/[0.025] p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-zinc-300">目标色域软打样（Soft Proofing）</span>
          {softProof !== 'off' && (
            <button
              type="button"
              onClick={toggleGamutWarning}
              className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors ${
                showGamutWarning
                  ? 'bg-fuchsia-500 text-black'
                  : 'border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
              data-testid="btn-gamut-warning"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>超色域警告</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1">
          {SOFT_PROOF_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSoftProof(opt.id)}
              className={`rounded-lg border py-1 text-[10px] font-medium transition-colors ${
                softProof === opt.id
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
              }`}
              data-testid={`soft-proof-${opt.id}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
