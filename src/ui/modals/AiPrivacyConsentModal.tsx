import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  Send,
  ShieldCheck,
  StopCircle,
  X,
} from 'lucide-react';
import { formatBytesCompact } from '../../core/ai/payloadBuilder';
import { useStudioStore } from '../../store/useStudioStore';

export const AiPrivacyConsentModal: React.FC = () => {
  const [showPromptText, setShowPromptText] = useState(false);

  const preview = useStudioStore((s) => s.aiPendingPreview);
  const pending = useStudioStore((s) => s.aiRequestPending);
  const stage = useStudioStore((s) => s.aiRequestStage);
  const confirmAndSendByokRequest = useStudioStore((s) => s.confirmAndSendByokRequest);
  const cancelByokRequest = useStudioStore((s) => s.cancelByokRequest);

  if (!preview) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!pending) cancelByokRequest();
      }}
      data-testid="modal-ai-privacy-consent"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-amber-400/35 bg-[#12141a] shadow-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <h2 className="truncate text-sm font-semibold text-white">
              发送前数据审查与隐私确认（BYOK）
            </h2>
          </div>
          <button
            type="button"
            onClick={cancelByokRequest}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="取消并关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scroll flex-1 space-y-3 overflow-y-auto p-4 pb-safe text-xs">
          {/* Target Third-Party Endpoint */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <Globe className="h-3.5 w-3.5 text-sky-400" />
                目标第三方 AI 服务
              </span>
              <span
                className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300"
                data-testid="consent-endpoint-host"
              >
                {preview.endpointHost}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-400">
              <span>
                服务商：<strong className="text-zinc-200">{preview.providerLabel}</strong> · 模型：
                <strong className="font-mono text-amber-300">{preview.model}</strong>
              </span>
              <span className="font-mono text-zinc-300">
                总负载约 {formatBytesCompact(preview.totalBytesEstimate)}
              </span>
            </div>
            <p className="break-all rounded-lg bg-black/40 px-2 py-1 font-mono text-[10px] text-zinc-400">
              POST {preview.endpointUrl}
            </p>
            {preview.conversationTurnsIncluded > 0 && (
              <p className="text-[11px] text-zinc-400">
                附带最近 {preview.conversationTurnsIncluded} 条纯文本历史微调上下文（不重复上传历史图片）。
              </p>
            )}
          </div>

          {/* Exact Visual Attachments Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-zinc-200">
                即将发送的压缩分析图（共 {preview.attachments.length} 张，均已剥离 EXIF/GPS）
              </span>
            </div>
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              data-testid="consent-attachments-list"
            >
              {preview.attachments.map((att) => (
                <div
                  key={att.id}
                  className="overflow-hidden rounded-xl border border-white/10 bg-black/40"
                >
                  <div className="relative flex h-32 items-center justify-center bg-black/70">
                    <img
                      src={att.dataUrl}
                      alt={att.label}
                      className="max-h-full max-w-full object-contain"
                    />
                    <span className="absolute top-1.5 left-1.5 rounded bg-emerald-500/90 px-1.5 py-0.5 text-[9px] font-bold text-black">
                      EXIF/GPS 已剥离
                    </span>
                  </div>
                  <div className="p-2 text-[11px]">
                    <p className="truncate font-medium text-zinc-200">{att.label}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                      {att.width}×{att.height} · JPEG · {formatBytesCompact(att.byteSize)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Collapsible Prompt Text Preview */}
          <div className="rounded-xl border border-white/10 bg-white/[0.02]">
            <button
              type="button"
              onClick={() => setShowPromptText((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-zinc-300 hover:text-white"
            >
              <span>查看将发送的完整文本 Prompt（{preview.promptText.length} 字符）</span>
              {showPromptText ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {showPromptText && (
              <pre className="studio-scroll max-h-44 overflow-auto border-t border-white/10 bg-black/50 p-2.5 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-zinc-300">
                {preview.promptText}
              </pre>
            )}
          </div>

          {/* Explicit Privacy Guarantees */}
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 space-y-1 text-[11px] text-emerald-200/95">
            <div className="font-semibold text-emerald-300">零原图外泄保障</div>
            <ul className="list-disc space-y-0.5 pl-4">
              {preview.guarantees.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          </div>

          {/* In-flight Progress */}
          {pending && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
              <span>{stage || '正在等待第三方 AI 返回 CGP 调色方案...'}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center gap-2 border-t border-white/10 bg-black/30 px-4 py-3 pb-safe">
          {pending ? (
            <button
              type="button"
              onClick={cancelByokRequest}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 py-2.5 text-xs font-semibold text-red-200 hover:bg-red-500/25"
              data-testid="btn-consent-abort"
            >
              <StopCircle className="h-4 w-4" />
              <span>中止当前请求（Abort）</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={cancelByokRequest}
                className="flex-1 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
                data-testid="btn-consent-cancel"
              >
                取消（不发送）
              </button>
              <button
                type="button"
                onClick={() => void confirmAndSendByokRequest()}
                className="flex flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2.5 text-xs font-semibold text-black hover:bg-amber-400"
                data-testid="btn-consent-confirm"
              >
                <Send className="h-3.5 w-3.5" />
                <span>确认并发送至第三方 AI</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
