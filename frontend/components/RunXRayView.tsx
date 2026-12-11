import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PauseCircle,
  Play,
  ShieldCheck,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  CleanupPreview,
  QaServiceBundle,
  RunMode,
  RunProgressEvent,
  RunReport,
  ScenarioOption,
  StepStatus,
} from '../services/interfaces/qa.service';

interface RunXRayViewProps {
  services: QaServiceBundle;
  selectedScenarioId: string;
  onSelectScenarioId: (id: string) => void;
  envName: string;
  onLedgerChanged: () => void;
  pendingQuickRun: boolean;
  onClearQuickRun: () => void;
}

type DetailTab = 'db' | 'anchors' | 'logs';

function renderStepStatusLabel(status: StepStatus) {
  switch (status) {
    case 'passed':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          已通过
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
          失败
        </span>
      );
    case 'paused_for_takeover':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
          <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
          断点待接管
        </span>
      );
    case 'preserved':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          已保留现场
        </span>
      );
    case 'running':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          执行中
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          待执行
        </span>
      );
  }
}

export function RunXRayView({
  services,
  selectedScenarioId,
  onSelectScenarioId,
  envName,
  onLedgerChanged,
  pendingQuickRun,
  onClearQuickRun,
}: RunXRayViewProps) {
  const [scenarios, setScenarios] = useState<ScenarioOption[]>([]);
  const [report, setReport] = useState<RunReport | null>(null);
  const [mode, setMode] = useState<RunMode>('debug');
  const [pauseBeforeVerify, setPauseBeforeVerify] = useState(true);
  const [activeTab, setActiveTab] = useState<DetailTab>('db');
  const [liveEvents, setLiveEvents] = useState<RunProgressEvent[]>([]);
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreview | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void services.run.listScenarios().then((list) => {
      if (active) setScenarios(list);
    });
    return () => {
      active = false;
    };
  }, [services]);

  useEffect(() => {
    if (pendingQuickRun) return;
    let active = true;
    setLoading(true);
    setCleanupPreview(null);
    setCleanupNotice(null);
    void services.run.getLatestReport(selectedScenarioId).then((rep) => {
      if (active) {
        setReport(rep);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [services, selectedScenarioId, pendingQuickRun]);

  const handleStartRun = async () => {
    setLoading(false);
    setCleanupPreview(null);
    setCleanupNotice(null);
    setLiveEvents([]);
    const { runId } = await services.run.startScenario({
      scenarioId: selectedScenarioId,
      envName,
      mode,
      pauseBeforeVerify,
    });
    const initial = await services.run.getRunReport(runId);
    setReport(initial);

    const unsub = services.run.subscribeRunProgress(runId, (ev) => {
      setLiveEvents((prev) => [...prev, ev]);
      void services.run.getRunReport(runId).then((updated) => {
        setReport(updated);
        if (updated.status === 'pass' || updated.status === 'fail' || updated.status === 'aborted') {
          onLedgerChanged();
          unsub();
        }
      });
    });
  };

  useEffect(() => {
    if (pendingQuickRun) {
      onClearQuickRun();
      void handleStartRun();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuickRun]);

  const handleResume = async (action: 'continue' | 'abort') => {
    if (!report) return;
    await services.run.resumePausedRun(report.runId, action);
  };

  const handlePreviewCleanup = async () => {
    if (!report) return;
    const prev = await services.ledger.previewCleanup(report.runId);
    setCleanupPreview(prev);
  };

  const handleConfirmCleanup = async () => {
    if (!report) return;
    const res = await services.ledger.executeCleanup(report.runId, true);
    setCleanupPreview(null);
    setCleanupNotice(`已完成 ${res.cleanedCount} 条账本残留数据的安全逆序清理与归档`);
    const updated = await services.run.getRunReport(report.runId);
    setReport(updated);
    onLedgerChanged();
  };

  const uncleanedCount = report ? report.ledgerEntries.filter((e) => !e.cleaned).length : 0;

  return (
    <div className="space-y-5">
      {/* 工具控制条 */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium text-slate-500 whitespace-nowrap" htmlFor="scenario-select">
            场景剧本
          </label>
          <select
            id="scenario-select"
            value={selectedScenarioId}
            onChange={(e) => onSelectScenarioId(e.target.value)}
            className="text-sm font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {scenarios.map((s) => (
              <option key={s.scenarioId} value={s.scenarioId}>
                {s.title} ({s.domain})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="运行模式">
            <button
              type="button"
              onClick={() => setMode('debug')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'debug' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              单调调试 (有头)
            </button>
            <button
              type="button"
              onClick={() => setMode('nightly_batch')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'nightly_batch'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              夜间批跑 (无头)
            </button>
          </div>

          {mode === 'debug' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={pauseBeforeVerify}
                onChange={(e) => setPauseBeforeVerify(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              在页面提交后断点暂停（支持人工接管）
            </label>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleStartRun()}
          disabled={report?.status === 'running' || report?.status === 'paused'}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{mode === 'debug' ? '开始单调执行' : '模拟夜间无头执行'}</span>
        </button>
      </div>

      {/* 断点接管条 */}
      {report?.status === 'paused' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <PauseCircle className="w-5 h-5 text-amber-700 shrink-0" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-amber-900">
                已在“老系统页面提交”后暂停等待人工接管
              </div>
              <div className="text-xs text-amber-800 mt-0.5">
                你可在有头浏览器中手动核对弹出窗口或输入图形验证码，完成后交回控制器进入跨库异步轮询。
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleResume('continue')}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
            >
              接管完成 · 继续核验库表
            </button>
            <button
              type="button"
              onClick={() => void handleResume('abort')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              中止运行
            </button>
          </div>
        </div>
      )}

      {loading || !report ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="h-5 w-48 bg-slate-100 rounded animate-pulse" />
          <div className="h-20 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : (
        <>
          {/* 四段式 X 光片时间线 */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  四段式全链路 X 光片
                </h2>
                <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                  <span className="font-mono text-slate-700">{report.runId}</span>
                  <span aria-hidden="true">·</span>
                  <span>环境 {report.envName}</span>
                  <span aria-hidden="true">·</span>
                  <span>开始于 {report.startedAt}</span>
                </div>
              </div>
              <div className="text-xs font-medium tabular-nums">
                {report.status === 'fail' && (
                  <span className="text-red-700 inline-flex items-center gap-1">
                    <XCircle className="w-4 h-4" aria-hidden="true" />
                    场景失败 · 现场已保留
                  </span>
                )}
                {report.status === 'pass' && (
                  <span className="text-green-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    全部核验通过
                  </span>
                )}
                {report.status === 'running' && (
                  <span className="text-blue-700 inline-flex items-center gap-1">
                    <Clock className="w-4 h-4" aria-hidden="true" />
                    正在执行链路...
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {report.steps.map((st, idx) => (
                <div
                  key={st.stepId}
                  className={`p-3.5 rounded-lg border ${
                    st.status === 'failed'
                      ? 'border-red-200 bg-red-50/50'
                      : st.status === 'paused_for_takeover'
                        ? 'border-amber-200 bg-amber-50/60'
                        : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-500 tabular-nums">
                      0{idx + 1}. {st.stage.toUpperCase()}
                    </span>
                    {renderStepStatusLabel(st.status)}
                  </div>
                  <div className="text-sm font-medium text-slate-900 mt-2">{st.title}</div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{st.detail}</p>
                  {st.durationMs !== undefined && (
                    <div className="text-xs font-mono text-slate-500 mt-2 tabular-nums">
                      耗时 {(st.durationMs / 1000).toFixed(2)}s
                    </div>
                  )}
                </div>
              ))}
            </div>

            {liveEvents.length > 0 && (
              <div className="pt-3 border-t border-slate-200 text-xs font-mono text-slate-600 space-y-1 max-h-28 overflow-y-auto tabular-nums">
                {liveEvents.map((ev, i) => (
                  <div key={`${ev.stepId}-${i}`} className="flex items-center gap-2">
                    <span className="text-slate-400 shrink-0">{ev.timestamp}</span>
                    <span className="text-slate-700">[{ev.stage}]</span>
                    <span className="truncate">{ev.message}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 主分栏：左侧证据明细，右侧 Oracle 定界 + Run Ledger */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* 左侧 7 列：库表核验、网络锚点、日志表原文 */}
            <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'db'}
                    onClick={() => setActiveTab('db')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'db' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    跨库 SQL 核验行 ({report.dbChecks.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'anchors'}
                    onClick={() => setActiveTab('anchors')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'anchors'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    网络与弹窗锚点 ({report.capturedAnchors.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'logs'}
                    onClick={() => setActiveTab('logs')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'logs'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    日志表原文 ({report.logEntries.length})
                  </button>
                </div>
                <span className="text-xs text-slate-500 whitespace-nowrap">通过 hepta-dbcli 只读通道采集</span>
              </div>

              {activeTab === 'db' && (
                <div className="space-y-5">
                  {report.dbChecks.map((check) => {
                    const cols = check.rows.length > 0 ? Object.keys(check.rows[0]) : [];
                    return (
                      <div key={check.stepId} className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-medium text-slate-900">
                            {check.connection}.{check.tableName}
                            <span className="text-xs font-normal text-slate-500 ml-2 tabular-nums">
                              {check.dialect} · 轮询 {check.pollAttempts} 次
                            </span>
                          </div>
                          <span
                            className={`text-xs font-medium ${
                              check.passed ? 'text-green-700' : 'text-red-700'
                            }`}
                          >
                            {check.assertSummary}
                          </span>
                        </div>
                        <pre className="text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-700 overflow-x-auto">
                          {check.sql}
                        </pre>
                        {cols.length > 0 && (
                          <div className="overflow-x-auto border border-slate-200 rounded-lg">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                  {cols.map((c) => (
                                    <th key={c} className="py-2 px-3 font-medium font-mono whitespace-nowrap">
                                      {c}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                                {check.rows.map((row, idx) => (
                                  <tr key={idx} className="hover:bg-slate-50">
                                    {cols.map((c) => (
                                      <td
                                        key={c}
                                        className={`py-2 px-3 whitespace-nowrap ${
                                          row[c] === 'ERROR' ? 'text-red-700 font-semibold' : 'text-slate-800'
                                        }`}
                                      >
                                        {String(row[c])}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {activeTab === 'anchors' && (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 font-medium">输出变量名</th>
                        <th className="py-2.5 px-3 font-medium">捕获渠道</th>
                        <th className="py-2.5 px-3 font-medium">来源规则</th>
                        <th className="py-2.5 px-3 font-medium">捕获值</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                      {report.capturedAnchors.map((a) => (
                        <tr key={a.name} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 text-blue-700 font-medium">{`{{ui.${a.name}}}`}</td>
                          <td className="py-2.5 px-3 text-slate-600">{a.source}</td>
                          <td className="py-2.5 px-3 text-slate-600">{a.urlOrTarget}</td>
                          <td className="py-2.5 px-3 text-slate-900">{a.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === 'logs' && (
                <div className="space-y-2.5">
                  {report.logEntries.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">本场景暂无关联异步日志表记录。</p>
                  ) : (
                    report.logEntries.map((log) => (
                      <div
                        key={log.logId}
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          log.level === 'ERROR'
                            ? 'border-red-200 bg-red-50/50'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="text-slate-700">
                            {log.timestamp} · {log.tableName} · trace={log.traceId}
                          </span>
                          <span className={log.level === 'ERROR' ? 'text-red-700 font-semibold' : 'text-slate-600'}>
                            {log.level} ({log.errCode})
                          </span>
                        </div>
                        <pre className="font-mono text-slate-800 whitespace-pre-wrap break-all leading-relaxed">
                          {log.payload}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>

            {/* 右侧 5 列：Oracle 故障定界 + Run Ledger 现场清理 */}
            <div className="xl:col-span-5 space-y-5">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    多层预言机与故障定界结论
                  </h3>
                  <ShieldCheck className="w-4 h-4 text-slate-400" aria-hidden="true" />
                </div>
                {report.faultBoundary && (
                  <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {report.faultBoundary}
                  </div>
                )}
                <p className="text-sm text-slate-700 leading-relaxed">{report.llmOracleConclusion}</p>
                {report.traceZipPath && (
                  <div className="pt-2 border-t border-slate-200 text-xs text-slate-500 font-mono truncate">
                    Trace 证据包：{report.traceZipPath}
                  </div>
                )}
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Run Ledger 数据血缘账本
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      共 {report.ledgerEntries.length} 条记录 · {uncleanedCount} 条待清理
                    </p>
                  </div>
                  {uncleanedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handlePreviewCleanup()}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      一键清理现场
                    </button>
                  )}
                </div>

                {cleanupNotice && (
                  <div className="text-xs text-green-800 bg-green-50 border border-green-200 rounded-lg px-3 py-2">
                    {cleanupNotice}
                  </div>
                )}

                {cleanupPreview && (
                  <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 space-y-2.5">
                    <div className="text-xs font-semibold text-amber-900">
                      Dry-Run 影响行数预演：预计影响 {cleanupPreview.totalAffectedRows} 行
                      {cleanupPreview.requiresConfirmation &&
                        `（超过自动阈值 ${cleanupPreview.maxThreshold} 行，请人工复核 SQL）`}
                    </div>
                    <pre className="text-xs font-mono text-slate-800 bg-white border border-amber-200 rounded p-2.5 overflow-x-auto">
                      {cleanupPreview.sqlPreviews.join('\n')}
                    </pre>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmCleanup()}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
                      >
                        确认按账本逆序执行清理
                      </button>
                      <button
                        type="button"
                        onClick={() => setCleanupPreview(null)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg whitespace-nowrap"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {report.ledgerEntries.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">无待登记或已自动清理。</div>
                  ) : (
                    report.ledgerEntries.map((entry) => (
                      <div key={entry.id} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-medium text-slate-900">
                            {entry.connName}.{entry.tableName}
                          </span>
                          <span className={entry.cleaned ? 'text-green-700' : 'text-amber-700 font-medium'}>
                            {entry.cleaned ? '已清理' : entry.teardownAct === 'archive' ? '待归档' : '待物理删除'}
                          </span>
                        </div>
                        <div className="font-mono text-slate-500 tabular-nums">
                          {entry.phase === 'setup' ? '前置造数' : '衍生追记'} · PK={JSON.stringify(entry.pkJson)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
