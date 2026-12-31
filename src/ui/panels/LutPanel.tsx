import React, { useRef, useState } from 'react';
import { Check, Upload } from 'lucide-react';
import { LutInputSpace } from '../../core/cgp/types';
import { lutRegistry } from '../../store/lutRegistry';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';

export const LutPanel: React.FC = () => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importSpace, setImportSpace] = useState<LutInputSpace>('srgb');

  const activeLutAdj = useStudioStore((s) => s.adjustments.lut);
  const lutCatalogVersion = useStudioStore((s) => s.lutCatalogVersion);
  const selectLut = useStudioStore((s) => s.selectLut);
  const setLutStrength = useStudioStore((s) => s.setLutStrength);
  const importCustomLutFile = useStudioStore((s) => s.importCustomLutFile);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);

  // Read catalog (reactive to lutCatalogVersion)
  void lutCatalogVersion;
  const catalog = lutRegistry.getCatalog();

  return (
    <div className="space-y-3" data-testid="panel-lut">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
            3D LUT（四面体插值 · sRGB/Rec.709 域）
          </p>
          <p className="text-[10px] text-zinc-500">
            管线位置：基础光影/曲线之后 → 3D LUT → 锐化/颗粒
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
          data-testid="btn-import-lut"
        >
          <Upload className="h-3.5 w-3.5" />
          导入 .cube
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".cube"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void importCustomLutFile(file, importSpace);
              e.target.value = '';
            }
          }}
        />
      </div>

      {/* Input Space selector for custom .cube */}
      <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[11px]">
        <span className="text-zinc-400">导入 .cube 输入色彩空间</span>
        <select
          value={importSpace}
          onChange={(e) => setImportSpace(e.target.value as LutInputSpace)}
          className="rounded bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200 outline-none ring-1 ring-white/10"
        >
          <option value="srgb">sRGB [0, 1]</option>
          <option value="rec709">Rec.709 [0, 1]</option>
        </select>
      </div>

      {/* LUT Cards */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => void selectLut(null)}
          className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors ${
            !activeLutAdj
              ? 'border-amber-400 bg-amber-500/10 text-amber-200'
              : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
          }`}
        >
          <div>
            <div className="text-xs font-semibold">不使用 LUT</div>
            <div className="text-[10px] text-zinc-500">纯参数调色管线</div>
          </div>
          {!activeLutAdj && <Check className="h-4 w-4 text-amber-400" />}
        </button>

        {catalog.map((item) => {
          const isSelected = activeLutAdj?.id === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => void selectLut(item.id, activeLutAdj?.strength ?? 85)}
              className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors ${
                isSelected
                  ? 'border-amber-400 bg-amber-500/10 text-amber-200'
                  : 'border-white/10 bg-white/[0.03] text-zinc-200 hover:bg-white/[0.07]'
              }`}
              data-testid={`lut-item-${item.id}`}
            >
              <div className="min-w-0 pr-2">
                <div className="truncate text-xs font-semibold">{item.name}</div>
                <div className="truncate text-[10px] text-zinc-500">{item.description}</div>
              </div>
              {isSelected && <Check className="h-4 w-4 shrink-0 text-amber-400" />}
            </button>
          );
        })}
      </div>

      {activeLutAdj && (
        <StudioSlider
          label={`LUT 强度 · ${activeLutAdj.name}`}
          value={activeLutAdj.strength}
          min={0}
          max={100}
          defaultValue={100}
          unit="%"
          onChange={setLutStrength}
          onCommit={() => commitHistory('调整 LUT 强度')}
          onInteractChange={setIsInteracting}
        />
      )}
    </div>
  );
};
