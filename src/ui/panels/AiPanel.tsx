import React, { useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
} from 'lucide-react';
import { encodeRecipeToHash } from '../../core/cgp/shareCodec';
import { BUILT_IN_STYLE_PRESETS } from '../../core/cgp/presets';
import { AI_PROVIDER_CATALOG } from '../../core/ai/providers';
import { useStudioStore } from '../../store/useStudioStore';
import { StudioSlider } from '../components/StudioSlider';
import { QualityAuditCard } from '../components/QualityAuditCard';

export const AiPanel: React.FC = () => {
  const [showAnalysis, setShowAnalysis] = useState(false);

  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const hasSource = Boolean(media || videoMedia);
  const cgpDocument = useStudioStore((s) => s.cgpDocument);
  const activeRecommendationId = useStudioStore((s) => s.activeRecommendationId);
  const activeBuiltInPresetId = useStudioStore((s) => s.activeBuiltInPresetId);
  const compareRecommendationId = useStudioStore((s) => s.compareRecommendationId);
  const compareMode = useStudioStore((s) => s.compareMode);
  const recommendationThumbs = useStudioStore((s) => s.recommendationThumbs);
  const adjustments = useStudioStore((s) => s.adjustments);
  const parseWarnings = useStudioStore((s) => s.parseWarnings);

  const selectRecommendation = useStudioStore((s) => s.selectRecommendation);
  const applyBuiltInStylePreset = useStudioStore((s) => s.applyBuiltInStylePreset);
  const setCompareRecommendation = useStudioStore((s) => s.setCompareRecommendation);
  const setCompareMode = useStudioStore((s) => s.setCompareMode);
  const setMasterStrength = useStudioStore((s) => s.setMasterStrength);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setIsInteracting = useStudioStore((s) => s.setIsInteracting);
  const openAiModal = useStudioStore((s) => s.openAiModal);
  const runQualityAuditNow = useStudioStore((s) => s.runQualityAuditNow);
  const aiProviderConfig = useStudioStore((s) => s.aiProviderConfig);
  const hasEncryptedAiVault = useStudioStore((s) => s.hasEncryptedAiVault);
  const aiVaultLocked = useStudioStore((s) => s.aiVaultLocked);
  const resetAllAdjustments = useStudioStore((s) => s.resetAllAdjustments);
  const saveCurrentAsPreset = useStudioStore((s) => s.saveCurrentAsPreset);
  const pushToast = useStudioStore((s) => s.pushToast);

  const hasByokKey = Boolean(aiProviderConfig.apiKey.trim());
  const byokProviderName = AI_PROVIDER_CATALOG[aiProviderConfig.provider].shortLabel;

  const activeRec =
    cgpDocument?.recommendations.find((r) => r.id === activeRecommendationId) ?? null;
  const activePreset =
    BUILT_IN_STYLE_PRESETS.find((p) => p.id === activeBuiltInPresetId) ?? null;

  const handleCopyShareLink = async () => {
    const label = activeRec?.name || activePreset?.name || 'AI 调色配方';
    const hash = encodeRecipeToHash(adjustments, label);
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
      pushToast('success', '已复制无后端配方分享链接（仅包含稀疏参数，不含照片）');
    } catch {
      window.location.hash = hash;
      pushToast('info', '配方已写入当前网址 Hash，可直接复制地址栏分享');
    }
  };

  return (
    <div className="space-y-3" data-testid="panel-ai">
      {/* Primary AI Workflow CTA (Default Zero-Key Manual Flow) */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => openAiModal('prompt')}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-3.5 py-2.5 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 active:scale-[0.99] transition-transform"
          data-testid="btn-open-ai-modal"
        >
          <Sparkles className="h-4 w-4" />
          <span>复制 AI Prompt / 导入 JSON 方案</span>
        </button>

        <button
          type="button"
          onClick={handleCopyShareLink}
          title="分享调色配方链接 (#cgp)"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white"
        >
          <Share2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            const name = activeRec?.name || activePreset?.name || '我的调色预设';
            void saveCurrentAsPreset(name);
          }}
          title="存为本地预设"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white"
        >
          <BookmarkPlus className="h-4 w-4" />
        </button>
      </div>

      {/* Optional Phase 4 BYOK Automation & Quality Audit Quick Actions */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => openAiModal('byok')}
          className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-medium transition-colors ${
            hasByokKey
              ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15'
              : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
          }`}
          data-testid="btn-open-byok-modal"
        >
          {hasEncryptedAiVault && aiVaultLocked ? (
            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <Bot className={`h-3.5 w-3.5 shrink-0 ${hasByokKey ? 'text-emerald-400' : 'text-amber-400'}`} />
          )}
          <span className="truncate">
            {hasByokKey
              ? `BYOK 直连 (${byokProviderName}) · 对话微调`
              : hasEncryptedAiVault && aiVaultLocked
                ? 'BYOK 直连（已加密锁定）'
                : 'BYOK 自带 Key 自动调色 / 对话'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => runQualityAuditNow()}
          title="执行本地参数与直方图画质检测"
          className="flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.07] hover:text-white"
          data-testid="btn-run-quality-audit"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
          <span>质检</span>
        </button>
      </div>

      {/* Live Post-AI / Manual Quality Audit Card */}
      <QualityAuditCard />

      {/* External AI Recommendations (when imported from Gemini / ChatGPT / Claude) */}
      {cgpDocument && cgpDocument.recommendations.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-amber-300">
              AI 定制方案（基于当前原图实时 GPU 渲染）
            </span>
            <button
              type="button"
              onClick={resetAllAdjustments}
              className="flex items-center gap-1 text-zinc-400 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              原图
            </button>
          </div>

          <div
            className="studio-scroll-none flex gap-2.5 overflow-x-auto pb-1"
            data-testid="ai-recommendations-strip"
          >
            {cgpDocument.recommendations.map((rec) => {
              const isActive = rec.id === activeRecommendationId;
              const isCompareB = compareMode === 'split_ab' && rec.id === compareRecommendationId;
              const thumb = recommendationThumbs[rec.id];

              return (
                <div
                  key={rec.id}
                  className={`group relative w-28 shrink-0 overflow-hidden rounded-xl border transition-all ${
                    isActive
                      ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400/50'
                      : isCompareB
                        ? 'border-sky-400 bg-sky-500/10'
                        : 'border-white/10 bg-zinc-900/80 hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void selectRecommendation(rec.id)}
                    title={isActive ? '再次点击恢复原图' : `应用方案：${rec.name}`}
                    className="block w-full text-left"
                    data-testid={`rec-card-${rec.id}`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-zinc-950">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={rec.name}
                          className="h-full w-full object-cover"
                          draggable={false}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] text-zinc-500">
                          {hasSource ? (
                            <div className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-amber-400" />
                          ) : (
                            '待导入素材'
                          )}
                        </div>
                      )}

                      {rec.recommended && (
                        <span className="absolute top-1 left-1 rounded bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-black">
                          主推
                        </span>
                      )}
                      {isActive && (
                        <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-black">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      )}
                      {isCompareB && (
                        <span className="absolute bottom-1 left-1 rounded bg-sky-500 px-1 py-0.5 text-[9px] font-bold text-black">
                          对比 B
                        </span>
                      )}
                    </div>

                    <div className="p-1.5">
                      <p className="truncate text-[11px] font-semibold text-zinc-100">{rec.name}</p>
                      <p className="mt-0.5 truncate text-[10px] text-zinc-400">
                        {rec.tags[0] || rec.reason}
                      </p>
                    </div>
                  </button>

                  {!isActive && cgpDocument.recommendations.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isCompareB) {
                          setCompareMode('none');
                        } else {
                          void setCompareRecommendation(rec.id);
                        }
                      }}
                      title="设为分屏对比方案 B"
                      className={`absolute right-1 bottom-1 flex h-5 w-5 items-center justify-center rounded-md text-[10px] transition-colors ${
                        isCompareB
                          ? 'bg-sky-400 text-black'
                          : 'bg-black/60 text-zinc-300 opacity-80 hover:bg-sky-500 hover:text-black'
                      }`}
                    >
                      <SplitSquareHorizontal className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {activeRec && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5 text-xs">
              <span className="font-semibold text-amber-300">{activeRec.name}</span>
              <p className="mt-0.5 leading-relaxed text-zinc-300">{activeRec.reason}</p>
              {activeRec.cautions.length > 0 && (
                <div className="mt-2 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200/90">
                  <span className="font-semibold">细节提示：</span>
                  {activeRec.cautions.join('；')}
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-white/[0.02]">
            <button
              type="button"
              onClick={() => setShowAnalysis((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs text-zinc-300 hover:text-white"
            >
              <span className="font-medium">
                AI 画面诊断：{cgpDocument.analysis.scene}
              </span>
              {showAnalysis ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {showAnalysis && (
              <div className="space-y-1.5 border-t border-white/10 px-3 py-2.5 text-[11px] text-zinc-400">
                <p><strong className="text-zinc-200">主体：</strong>{cgpDocument.analysis.subject}</p>
                <p><strong className="text-zinc-200">光线：</strong>{cgpDocument.analysis.lighting}</p>
                <p><strong className="text-zinc-200">曝光：</strong>{cgpDocument.analysis.exposure_assessment}</p>
                {cgpDocument.analysis.issues.length > 0 && (
                  <p>
                    <strong className="text-zinc-200">原片问题：</strong>
                    {cgpDocument.analysis.issues.join(' / ')}
                  </p>
                )}
                {cgpDocument.analysis.aesthetic_notes && (
                  <p><strong className="text-zinc-200">审美方向：</strong>{cgpDocument.analysis.aesthetic_notes}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Master Style Strength 0-100% */}
      <StudioSlider
        label="风格整体强度"
        value={adjustments.master_strength}
        min={0}
        max={100}
        step={1}
        defaultValue={100}
        unit="%"
        onChange={setMasterStrength}
        onCommit={() => commitHistory('调整风格强度')}
        onInteractChange={setIsInteracting}
        testId="slider-master-strength"
      />

      {/* Parse warnings notice if any */}
      {parseWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>已自动兼容规范化 {parseWarnings.length} 项参数</span>
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-200/80">
            {parseWarnings.slice(0, 3).map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Built-in Pure-Parameter Style Presets (zero built-in images, directly applies params to imported photo) */}
      <div className="space-y-2 border-t border-white/10 pt-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-zinc-400">
            内置风格参数预设（点击应用 · 再点恢复原图）
          </span>
          <button
            type="button"
            onClick={resetAllAdjustments}
            className="flex items-center gap-1 text-zinc-400 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            重置
          </button>
        </div>

        <div className="studio-scroll-none flex gap-2 overflow-x-auto pb-1">
          {BUILT_IN_STYLE_PRESETS.map((preset) => {
            const isActive = activeBuiltInPresetId === preset.id;
            const thumb = recommendationThumbs[`preset:${preset.id}`];

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => void applyBuiltInStylePreset(preset.id)}
                title={isActive ? '再次点击恢复原图' : `套用预设：${preset.name}`}
                className={`w-24 shrink-0 overflow-hidden rounded-xl border text-left transition-all ${
                  isActive
                    ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400/50'
                    : 'border-white/10 bg-white/[0.03] hover:border-white/25'
                }`}
                data-testid={`style-preset-${preset.id}`}
              >
                {hasSource && (
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-zinc-950">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={preset.name}
                        className="h-full w-full object-cover"
                        draggable={false}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-700 border-t-amber-400" />
                      </div>
                    )}
                    {isActive && (
                      <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-black">
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                  </div>
                )}
                <div className="p-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-semibold text-zinc-100">
                      {preset.name}
                    </span>
                    {!hasSource && isActive && <Check className="h-3 w-3 shrink-0 text-amber-400" />}
                  </div>
                  <div className="truncate text-[9px] text-zinc-500">{preset.tag}</div>
                </div>
              </button>
            );
          })}
        </div>

        {activePreset && (
          <p className="rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-zinc-400">
            <span className="font-medium text-amber-300">{activePreset.name}：</span>
            {activePreset.description}
          </p>
        )}
      </div>
    </div>
  );
};
