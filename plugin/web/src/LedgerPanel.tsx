import { AlertTriangle, Trash } from './icons';
import type { CleanupPreview, UncleanedRunSummary } from './types';

// 账本那一半的移植。差别只有一处：确认按钮真正会打到后端的
// `ledger.cleanup`，后端在超过阈值且未确认时返回错误而不是执行。
interface LedgerPanelProps {
  runs: UncleanedRunSummary[];
  preview: CleanupPreview | null;
  maxThreshold: number;
  busy: boolean;
  onPreview: (runId: string) => Promise<void>;
  onConfirm: (runId: string) => Promise<void>;
  onDismiss: () => void;
}

export function LedgerPanel({
  runs,
  preview,
  maxThreshold,
  busy,
  onPreview,
  onConfirm,
  onDismiss,
}: LedgerPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div>
        <h2 className="font-display text-base font-semibold text-slate-900">
          未清理血缘账本全局管理（Fail 保留现场 / 中断残留）
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          所有前置造数与衍生数据均带动态隔离键，问题排查完成后可在此统一预演影响行数并安全清理 · 保护阈值{' '}
          {maxThreshold} 条
        </p>
      </div>

      {preview && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5 text-xs">
          <div className="font-semibold text-amber-900">
            批次 {preview.runId} 预演：预计影响 {preview.totalAffectedRows} 行
            {preview.requiresConfirmation && (
              <span className="ml-2 inline-flex items-center gap-1 text-red-700">
                <AlertTriangle className="w-3.5 h-3.5" />
                超过阈值，需人工确认
              </span>
            )}
          </div>
          <pre className="font-mono bg-white border border-amber-200 rounded p-2.5 text-slate-800 overflow-x-auto">
            {preview.sqlPreviews.join('\n')}
          </pre>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onConfirm(preview.runId)}
              className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
            >
              确认逆序执行清理
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {runs.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500">当前没有未清理的测试数据库残留记录。</div>
      ) : (
        <div className="space-y-3">
          {runs.map((run) => (
            <div key={run.runId} className="border border-slate-200 rounded-lg p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900">{run.scenarioTitle}</div>
                  <div className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">
                    {run.runId} · {run.envName} · {run.uncleanedCount} 条待清理记录 · {run.createdAt}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onPreview(run.runId)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Trash className="w-3.5 h-3.5" />
                  预演并清理残留
                </button>
              </div>
              <div className="text-xs font-mono text-slate-600 space-y-1 pt-2 border-t border-slate-200">
                {run.entries
                  .filter((e) => !e.cleaned)
                  .map((e) => (
                    <div key={e.id}>
                      [{e.phase}] {e.connName}.{e.tableName} PK={JSON.stringify(e.pkJson)} → {e.teardownAct}
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
