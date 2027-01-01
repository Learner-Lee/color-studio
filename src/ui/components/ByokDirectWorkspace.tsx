import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import { AI_PROVIDER_CATALOG } from '../../core/ai/providers';
import { isWebCryptoAvailable, redactApiKey } from '../../core/ai/keyVault';
import { formatBytesCompact } from '../../core/ai/payloadBuilder';
import { AiProviderId } from '../../core/ai/types';
import {
  AiPromptMode,
  REFINE_QUICK_CHIPS,
  STYLE_QUICK_CHIPS,
} from '../../core/prompt/promptEngine';
import { useStudioStore } from '../../store/useStudioStore';
import { QualityAuditCard } from './QualityAuditCard';

const BYOK_MODES: Array<{ id: AiPromptMode; label: string; desc: string }> = [
  { id: 'smart_recommend', label: '一键智能推荐', desc: '自动分析并渲染 4 套方案' },
  { id: 'custom_style', label: '指定风格', desc: '按自然语言自动生成' },
  { id: 'reference_match', label: '参考图匹配', desc: '原图+参考图协同调色' },
  { id: 'iterative_refine', label: '对话连续微调', desc: '多轮自然语言迭代优化' },
];

export const ByokDirectWorkspace: React.FC = () => {
  const aiProviderConfig = useStudioStore((s) => s.aiProviderConfig);
  const hasEncryptedAiVault = useStudioStore((s) => s.hasEncryptedAiVault);
  const aiVaultLocked = useStudioStore((s) => s.aiVaultLocked);
  const aiAutoAuditEnabled = useStudioStore((s) => s.aiAutoAuditEnabled);
  const aiAutoFixOnSevere = useStudioStore((s) => s.aiAutoFixOnSevere);
  const aiRequestPending = useStudioStore((s) => s.aiRequestPending);
  const aiChatHistory = useStudioStore((s) => s.aiChatHistory);
  const aiReferenceAttachment = useStudioStore((s) => s.aiReferenceAttachment);
  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);

  const setAiProvider = useStudioStore((s) => s.setAiProvider);
  const updateAiProviderConfig = useStudioStore((s) => s.updateAiProviderConfig);
  const saveAiKeyToEncryptedVault = useStudioStore((s) => s.saveAiKeyToEncryptedVault);
  const unlockAiKeyFromVault = useStudioStore((s) => s.unlockAiKeyFromVault);
  const clearAiKeysAndVault = useStudioStore((s) => s.clearAiKeysAndVault);
  const setAiAutoAuditEnabled = useStudioStore((s) => s.setAiAutoAuditEnabled);
  const setAiAutoFixOnSevere = useStudioStore((s) => s.setAiAutoFixOnSevere);
  const setAiReferenceFile = useStudioStore((s) => s.setAiReferenceFile);
  const prepareByokRequest = useStudioStore((s) => s.prepareByokRequest);
  const applyChatTurnRecommendation = useStudioStore((s) => s.applyChatTurnRecommendation);
  const undoChatTurn = useStudioStore((s) => s.undoChatTurn);
  const clearAiChatHistory = useStudioStore((s) => s.clearAiChatHistory);

  const [showConfig, setShowConfig] = useState(!aiProviderConfig.apiKey.trim() || aiVaultLocked);
  const [showKeyText, setShowKeyText] = useState(false);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [mode, setMode] = useState<AiPromptMode>('smart_recommend');
  const [styleRequest, setStyleRequest] = useState('');
  const [refineRequest, setRefineRequest] = useState('');
  const [includeBeforeAfter, setIncludeBeforeAfter] = useState(true);
  const [crossShotConsistency, setCrossShotConsistency] = useState(true);

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const preset = AI_PROVIDER_CATALOG[aiProviderConfig.provider];
  const hasKey = Boolean(aiProviderConfig.apiKey.trim());
  const hasSource = Boolean(media || videoMedia);
  const webCryptoOk = isWebCryptoAvailable();

  const handleSaveEncrypted = async () => {
    const ok = await saveAiKeyToEncryptedVault(vaultPassphrase);
    if (ok) setVaultPassphrase('');
  };

  const handleUnlockVault = async () => {
    const ok = await unlockAiKeyFromVault(unlockPassphrase);
    if (ok) {
      setUnlockPassphrase('');
      setShowConfig(false);
    }
  };

  const handleTriggerByok = async () => {
    const ok = await prepareByokRequest({
      mode,
      styleRequest,
      refineRequest,
      includeBeforeAfter,
      crossShotConsistency,
    });
    if (ok && mode === 'iterative_refine') {
      setRefineRequest('');
    }
  };

  return (
    <div className="space-y-3" data-testid="byok-workspace">
      {/* Zero-Backend & Explicit Privacy Notice */}
      <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200/95">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <p className="leading-relaxed">
          <strong>可选自带 Key（BYOK）：</strong>
          不内置开发者 Key，不经过任何后端。未主动点击发送前 0 外网请求；每次发送前均会弹出审查窗口，仅直连发送 ≤1280px 脱敏压缩图与文本。
        </p>
      </div>

      {/* Vault Unlock Prompt (if encrypted vault exists and is currently locked) */}
      {hasEncryptedAiVault && aiVaultLocked && (
        <div
          className="space-y-2 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3"
          data-testid="byok-vault-unlock-box"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            <span>检测到本机已加密保存的 API 密钥库，输入口令即可解锁</span>
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              value={unlockPassphrase}
              onChange={(e) => setUnlockPassphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleUnlockVault();
              }}
              placeholder="输入加密口令解锁..."
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
              data-testid="byok-vault-unlock-input"
            />
            <button
              type="button"
              onClick={() => void handleUnlockVault()}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
              data-testid="btn-byok-vault-unlock"
            >
              <Unlock className="h-3.5 w-3.5" />
              解锁
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Provider & Key Config Card */}
      <div className="rounded-xl border border-white/10 bg-white/[0.03]">
        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs"
          data-testid="btn-toggle-byok-config"
        >
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className={`h-3.5 w-3.5 shrink-0 ${hasKey ? 'text-emerald-400' : 'text-amber-400'}`} />
            <span className="truncate font-semibold text-zinc-100">
              模型与 API Key 配置（{preset.shortLabel} · {aiProviderConfig.model}）
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                hasKey
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-zinc-700/60 text-zinc-400'
              }`}
            >
              {hasKey ? redactApiKey(aiProviderConfig.apiKey) : '未配置 Key'}
            </span>
            {showConfig ? <ChevronUp className="h-3.5 w-3.5 text-zinc-400" /> : <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />}
          </div>
        </button>

        {showConfig && (
          <div className="space-y-3 border-t border-white/10 p-3 text-xs">
            {/* Provider Selector */}
            <div className="grid grid-cols-3 gap-1.5">
              {(['gemini', 'openai', 'anthropic'] as AiProviderId[]).map((pid) => {
                const p = AI_PROVIDER_CATALOG[pid];
                const active = aiProviderConfig.provider === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setAiProvider(pid)}
                    className={`rounded-lg border px-2 py-2 text-center text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                        : 'border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5'
                    }`}
                    data-testid={`byok-provider-${pid}`}
                  >
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>

            {/* API Key Input */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label className="font-medium text-zinc-300">
                  {preset.label} API Key
                </label>
                <span className="text-[10px] text-zinc-400">
                  默认仅内存会话（刷新即销毁）
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showKeyText ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={aiProviderConfig.apiKey}
                  onChange={(e) => updateAiProviderConfig({ apiKey: e.target.value })}
                  placeholder={preset.keyPlaceholder}
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/50 px-2.5 py-2 font-mono text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                  data-testid="byok-api-key-input"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyText((v) => !v)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                  aria-label={showKeyText ? '隐藏密钥' : '显示密钥'}
                >
                  {showKeyText ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {/* Model ID & Quick Chips */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-zinc-300">
                模型 ID（需支持视觉 Vision）
              </label>
              <input
                type="text"
                value={aiProviderConfig.model}
                onChange={(e) => updateAiProviderConfig({ model: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-amber-400"
                data-testid="byok-model-input"
              />
              <div className="flex flex-wrap gap-1">
                {preset.suggestedModels.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateAiProviderConfig({ model: m })}
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                      aiProviderConfig.model === m
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                        : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Base URL (supports OpenAI-compatible gateways & CORS proxies) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <label className="font-medium text-zinc-300">API Base URL（支持兼容网关/反代）</label>
                {aiProviderConfig.baseUrl !== preset.defaultBaseUrl && (
                  <button
                    type="button"
                    onClick={() => updateAiProviderConfig({ baseUrl: preset.defaultBaseUrl })}
                    className="text-[10px] text-amber-300 hover:underline"
                  >
                    恢复官方默认
                  </button>
                )}
              </div>
              <input
                type="url"
                value={aiProviderConfig.baseUrl}
                onChange={(e) => updateAiProviderConfig({ baseUrl: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 outline-none focus:border-amber-400"
                data-testid="byok-base-url-input"
              />
            </div>

            {/* Honest Browser CORS Notice */}
            <p className="rounded-lg bg-white/[0.04] px-2.5 py-2 text-[10px] leading-relaxed text-zinc-400">
              <strong className="text-zinc-200">浏览器直连与 CORS 说明：</strong>
              {preset.corsNotice}
            </p>

            {/* Optional Web Crypto PBKDF2 + AES-GCM Encrypted Vault */}
            <div className="space-y-2 rounded-lg border border-white/10 bg-black/30 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                  <Lock className="h-3 w-3 text-amber-400" />
                  <span>可选本地加密存储（PBKDF2 + AES-GCM）</span>
                </span>
                {hasEncryptedAiVault && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    已加密保存
                  </span>
                )}
              </div>
              {webCryptoOk ? (
                <div className="flex flex-wrap gap-1.5">
                  <input
                    type="password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="设置 ≥4 位加密口令..."
                    className="min-w-[140px] flex-1 rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-[11px] text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                    data-testid="byok-vault-passphrase-input"
                  />
                  <button
                    type="button"
                    disabled={!hasKey || vaultPassphrase.trim().length < 4}
                    onClick={() => void handleSaveEncrypted()}
                    className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                    data-testid="btn-byok-vault-save"
                  >
                    加密保存
                  </button>
                  <button
                    type="button"
                    onClick={clearAiKeysAndVault}
                    className="flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200 hover:bg-red-500/20"
                    data-testid="btn-byok-clear-keys"
                  >
                    <Trash2 className="h-3 w-3" />
                    清空密钥
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-zinc-400">
                  当前非安全上下文不支持 Web Crypto 加密，仅保留内存会话模式。
                </p>
              )}
            </div>

            {/* Quality Audit Settings */}
            <div className="space-y-1.5 pt-0.5 text-[11px] text-zinc-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={aiAutoAuditEnabled}
                  onChange={(e) => setAiAutoAuditEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-500"
                />
                <span>AI 返回后自动执行画质/溢出/肤色质量检测</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!aiAutoAuditEnabled}
                  checked={aiAutoFixOnSevere}
                  onChange={(e) => setAiAutoFixOnSevere(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-500 disabled:opacity-40"
                />
                <span className={!aiAutoAuditEnabled ? 'text-zinc-500' : ''}>
                  检出严重裁剪/反相曲线风险时自动执行本地软修正
                </span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* 4 Automated Modes */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {BYOK_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`rounded-xl border p-2 text-left transition-colors ${
              mode === m.id
                ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
            }`}
            data-testid={`byok-mode-${m.id}`}
          >
            <div className="text-xs font-semibold">{m.label}</div>
            <div className="mt-0.5 text-[10px] leading-tight text-zinc-400">{m.desc}</div>
          </button>
        ))}
      </div>

      {/* Mode-specific Controls */}
      {mode === 'custom_style' && (
        <div className="space-y-2">
          <input
            type="text"
            value={styleRequest}
            onChange={(e) => setStyleRequest(e.target.value)}
            placeholder="输入目标风格，例如：日系清透胶片，保持人物肤色自然，天空通透"
            className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
            data-testid="byok-style-input"
          />
          <div className="flex flex-wrap gap-1">
            {STYLE_QUICK_CHIPS.slice(0, 8).map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setStyleRequest(chip)}
                className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-zinc-300 hover:border-amber-400/50 hover:text-amber-200"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {mode === 'reference_match' && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-200">
              风格参考图（本地自动压缩 ≤1024px 并剥离 EXIF/GPS）
            </span>
            <button
              type="button"
              onClick={() => refInputRef.current?.click()}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{aiReferenceAttachment ? '更换参考图' : '选择参考图'}</span>
            </button>
            <input
              ref={refInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                if (file) void setAiReferenceFile(file);
                e.target.value = '';
              }}
              data-testid="byok-reference-file-input"
            />
          </div>

          {aiReferenceAttachment ? (
            <div
              className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-black/40 p-2"
              data-testid="byok-reference-preview"
            >
              <img
                src={aiReferenceAttachment.dataUrl}
                alt={aiReferenceAttachment.label}
                className="h-14 w-20 shrink-0 rounded object-cover"
              />
              <div className="min-w-0 flex-1 text-[11px]">
                <p className="truncate font-medium text-zinc-200">{aiReferenceAttachment.label}</p>
                <p className="mt-0.5 font-mono text-[10px] text-emerald-300">
                  {aiReferenceAttachment.width}×{aiReferenceAttachment.height} ·{' '}
                  {formatBytesCompact(aiReferenceAttachment.byteSize)} · EXIF/GPS 已剥离
                </p>
              </div>
              <button
                type="button"
                onClick={() => void setAiReferenceFile(null)}
                className="rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-red-300"
                title="移除参考图"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-400">
              选择一张你喜欢的电影截帧或摄影作品，AI 会提取其色彩关系与反差并自适应迁移到当前原片。
            </p>
          )}

          <input
            type="text"
            value={styleRequest}
            onChange={(e) => setStyleRequest(e.target.value)}
            placeholder="补充要求（可选）：例如保持人物肤色自然，降低阴影偏青强度"
            className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
          />
        </div>
      )}

      {mode === 'iterative_refine' && (
        <div className="space-y-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
              <span>多轮对话式调色微调</span>
            </div>
            {aiChatHistory.length > 0 && (
              <button
                type="button"
                onClick={clearAiChatHistory}
                className="text-[11px] text-zinc-400 hover:text-red-300"
              >
                清空记录
              </button>
            )}
          </div>

          {/* Chat Timeline */}
          {aiChatHistory.length > 0 ? (
            <div
              className="studio-scroll max-h-56 space-y-2 overflow-y-auto pr-1"
              data-testid="byok-chat-history"
            >
              {aiChatHistory.map((turn, idx) => (
                <div
                  key={turn.id}
                  className={`rounded-xl border p-2.5 text-[11px] ${
                    turn.role === 'user'
                      ? 'ml-6 border-amber-400/25 bg-amber-500/10 text-amber-100'
                      : turn.error
                        ? 'mr-4 border-red-500/30 bg-red-500/10 text-red-200'
                        : 'mr-4 border-white/10 bg-black/40 text-zinc-200'
                  }`}
                  data-testid={`chat-turn-${turn.role}-${idx}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                    <span className="font-semibold text-zinc-300">
                      {turn.role === 'user' ? '你的微调需求' : `${turn.model || 'AI 调色师'}`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {turn.attachedBeforeAfter && (
                        <span className="rounded bg-sky-500/15 px-1 text-sky-300">含对比图</span>
                      )}
                      {turn.attachedReference && (
                        <span className="rounded bg-violet-500/15 px-1 text-violet-300">含参考图</span>
                      )}
                      {turn.latencyMs && (
                        <span className="font-mono">{(turn.latencyMs / 1000).toFixed(1)}s</span>
                      )}
                    </div>
                  </div>

                  <p className="mt-1 leading-relaxed">{turn.text}</p>

                  {turn.role === 'assistant' && turn.parsedDocument && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {turn.parsedDocument.recommendations.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => void applyChatTurnRecommendation(turn.id, rec.id)}
                          className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[10px] text-zinc-100 hover:border-amber-400/50 hover:text-amber-200"
                        >
                          <Check className="h-2.5 w-2.5 text-amber-400" />
                          <span>应用：{rec.name}</span>
                        </button>
                      ))}
                      {turn.snapshotBefore && (
                        <button
                          type="button"
                          onClick={() => undoChatTurn(turn.id)}
                          className="ml-auto flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/10 hover:text-white"
                          data-testid={`btn-undo-chat-turn-${idx}`}
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          <span>撤销此轮</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg bg-black/30 px-2.5 py-2 text-[11px] text-zinc-400">
              输入你的修改意见（自动附带当前稀疏 CGP 参数），每轮微调结果都支持一键切换方案或回退撤销。
            </p>
          )}

          <label className="flex items-center gap-2 text-[11px] text-zinc-300">
            <input
              type="checkbox"
              checked={includeBeforeAfter}
              onChange={(e) => setIncludeBeforeAfter(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-500"
              data-testid="byok-toggle-before-after"
            />
            <span>自动生成并附带当前 BEFORE | AFTER 前后对比图（让 AI 看清实际渲染效果）</span>
          </label>

          <input
            type="text"
            value={refineRequest}
            onChange={(e) => setRefineRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hasKey && hasSource && !aiRequestPending) {
                void handleTriggerByok();
              }
            }}
            placeholder="例如：高光再柔和一点，天空蓝色别太冲，肤色更自然通透..."
            className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
            data-testid="byok-refine-input"
          />

          <div className="flex flex-wrap gap-1">
            {REFINE_QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setRefineRequest(chip)}
                className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-400/50 hover:text-amber-200"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {videoMedia && (
        <label className="flex items-center gap-2 rounded-xl border border-sky-400/20 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-100">
          <input
            type="checkbox"
            checked={crossShotConsistency}
            onChange={(e) => setCrossShotConsistency(e.target.checked)}
            className="h-3.5 w-3.5 accent-amber-500"
          />
          <span>视频跨镜头色彩一致性优先（自动使用关键帧 Contact Sheet 拼图分析）</span>
        </label>
      )}

      {/* Primary Action Button -> Opens Privacy Consent Gate before sending */}
      <button
        type="button"
        disabled={!hasSource || !hasKey || aiRequestPending || (mode === 'reference_match' && !aiReferenceAttachment)}
        onClick={() => void handleTriggerByok()}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 py-3 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 hover:from-amber-400 hover:to-orange-400 disabled:opacity-40"
        data-testid="btn-byok-send"
      >
        {mode === 'iterative_refine' ? <Send className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
        <span>
          {!hasSource
            ? '请先导入照片或视频'
            : !hasKey
              ? '请先在上方填写 API Key 或解锁密钥库'
              : aiRequestPending
                ? '正在准备脱敏负载...'
                : mode === 'smart_recommend'
                  ? '一键审查负载并生成 AI 推荐方案'
                  : mode === 'custom_style'
                    ? '审查负载并生成指定风格方案'
                    : mode === 'reference_match'
                      ? '审查负载并匹配参考图风格'
                      : '审查负载并发送对话微调指令'}
        </span>
      </button>

      {/* Quality Audit Card (shown right here too when active) */}
      <QualityAuditCard />
    </div>
  );
};
