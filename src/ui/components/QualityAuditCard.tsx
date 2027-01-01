import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';

export const QualityAuditCard: React.FC = () => {
  const report = useStudioStore((s) => s.activeQualityAudit);
  const hasApiKey = useStudioStore((s) => Boolean(s.aiProviderConfig.apiKey.trim()));
  const aiRequestPending = useStudioStore((s) => s.aiRequestPending);
  const runQualityAuditNow = useStudioStore((s) => s.runQualityAuditNow);
  const applyQualityAutoFix = useStudioStore((s) => s.applyQualityAutoFix);
  const prepareByokRequest = useStudioStore((s) => s.prepareByokRequest);
  const dismissQualityAudit = useStudioStore((s) => s.dismissQualityAudit);

  if (!report) return null;

  const hasFixable = report.issues.some((i) => i.canAutoFix);
  const borderClass =
    report.grade === 'risk'
      ? 'border-red-500/35 bg-red-500/10'
      : report.grade === 'caution'
        ? 'border-amber-500/35 bg-amber-500/10'
        : 'border-emerald-500/30 bg-emerald-500/10';

  const badgeClass =
    report.grade === 'risk'
      ? 'bg-red-500 text-white'
      : report.grade === 'caution'
        ? 'bg-amber-400 text-black'
        : 'bg-emerald-400 text-black';

  const gradeLabel =
    report.grade === 'risk' ? '高风险' : report.grade === 'caution' ? '可优化' : '质检通过';

  return (
    <div
      className={`rounded-xl border p-2.5 text-[11px] space-y-2 ${borderClass}`}
      data-testid="quality-audit-card"
      data-grade={report.grade}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {report.grade === 'pass' ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : report.grade === 'caution' ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-400" />
          )}
          <span className="truncate font-semibold text-zinc-100">画质与参数自动质检</span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${badgeClass}`}
            data-testid="quality-audit-score"
          >
            {gradeLabel} · {report.score}分
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => runQualityAuditNow()}
            title="重新执行质检"
            className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={dismissQualityAudit}
            title="收起质检报告"
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      <p className="text-zinc-200/90 leading-relaxed">{report.summary}</p>

      {report.issues.length > 0 && (
        <ul className="space-y-1.5" data-testid="quality-audit-issues">
          {report.issues.map((issue) => (
            <li
              key={issue.id}
              className="rounded-lg bg-black/35 px-2 py-1.5 text-[10px] leading-relaxed"
            >
              <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
                <span
                  className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                    issue.severity === 'error'
                      ? 'bg-red-400'
                      : issue.severity === 'warning'
                        ? 'bg-amber-400'
                        : 'bg-sky-400'
                  }`}
                />
                <span>{issue.title}</span>
              </div>
              <p className="mt-0.5 text-zinc-400">{issue.detail}</p>
            </li>
          ))}
        </ul>
      )}

      {hasFixable && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={applyQualityAutoFix}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400"
            data-testid="btn-quality-autofix-local"
          >
            <Wrench className="h-3 w-3" />
            <span>一键本地软修正</span>
          </button>

          {hasApiKey && (
            <button
              type="button"
              disabled={aiRequestPending}
              onClick={() => void prepareByokRequest({ mode: 'quality_autofix' })}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
              data-testid="btn-quality-autofix-ai"
            >
              <Sparkles className="h-3 w-3" />
              <span>AI 自动纠偏重生成</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
