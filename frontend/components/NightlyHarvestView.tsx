import { useEffect, useState } from 'react';
import { CheckCircle2, Database, Sparkles, XCircle } from 'lucide-react';
import type { ExploreDraft, FilmstripFrame, QaServiceBundle } from '../services/interfaces/qa.service';

interface NightlyHarvestViewProps {
  services: QaServiceBundle;
  onDraftsChanged: () => void;
  onPromotedToAssets: (assetId: string) => void;
}

function FilmstripThumbnail({ frame }: { frame: FilmstripFrame }) {
  return (
    <div className="border border-slate-200 rounded-lg bg-white p-2.5 space-y-2">
      <div className="h-24 rounded bg-slate-50 border border-slate-200 overflow-hidden p-2 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="h-1.5 w-12 bg-slate-300 rounded-xs" />
          <div className="h-1.5 w-6 bg-blue-500 rounded-xs" />
        </div>
        {frame.uiKind === 'menu' && (
          <div className="grid grid-cols-12 gap-1.5 flex-1 mt-1.5">
            <div className="col-span-4 bg-slate-200/80 rounded-xs p-1 space-y-1">
              <div className="h-1 w-full bg-blue-500 rounded-xs" />
              <div className="h-1 w-4/5 bg-slate-300 rounded-xs" />
            </div>
            <div className="col-span-8 border border-dashed border-slate-300 rounded-xs" />
          </div>
        )}
        {frame.uiKind === 'dropdown' && (
          <div className="flex-1 mt-1.5 space-y-1">
            <div className="h-3 w-3/4 border border-blue-500 bg-white rounded-xs" />
            <div className="w-3/4 border border-slate-300 bg-white rounded-xs p-1 space-y-1">
              <div className="h-1 w-full bg-blue-100 rounded-xs" />
              <div className="h-1 w-2/3 bg-slate-200 rounded-xs" />
            </div>
          </div>
        )}
        {frame.uiKind === 'form' && (
          <div className="flex-1 mt-1.5 space-y-1.5">
            <div className="h-2.5 w-full bg-white border border-slate-300 rounded-xs" />
            <div className="h-2.5 w-full bg-white border border-slate-300 rounded-xs" />
            <div className="h-3 w-12 bg-blue-600 rounded-xs ml-auto" />
          </div>
        )}
        {frame.uiKind === 'result' && (
          <div className="flex-1 mt-1.5 flex items-center justify-center border border-green-200 bg-green-50/70 rounded-xs">
            <span className="text-[10px] font-mono text-green-800">2/2 PASS</span>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <div className="text-xs font-medium text-slate-900">
          0{frame.stepNo}. {frame.title}
        </div>
        <div className="text-[11px] font-mono text-slate-500 truncate">{frame.frameHint}</div>
        {frame.endpointHit && (
          <div className="text-[11px] font-mono text-blue-700 truncate">{frame.endpointHit}</div>
        )}
        <div className="text-[11px] text-slate-600 leading-snug">{frame.highlightNote}</div>
      </div>
    </div>
  );
}

export function NightlyHarvestView({
  services,
  onDraftsChanged,
  onPromotedToAssets,
}: NightlyHarvestViewProps) {
  const [filter, setFilter] = useState<'pending' | 'promoted' | 'rejected' | 'all'>('pending');
  const [drafts, setDrafts] = useState<ExploreDraft[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refinePrompt, setRefinePrompt] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDrafts = async (targetFilter = filter) => {
    const list = await services.explore.listDrafts(targetFilter);
    setDrafts(list);
    if (list.length > 0 && (!selectedId || !list.some((d) => d.draftId === selectedId))) {
      setSelectedId(list[0].draftId);
    } else if (list.length === 0) {
      setSelectedId(null);
    }
  };

  useEffect(() => {
    void loadDrafts(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, filter]);

  const selected = drafts.find((d) => d.draftId === selectedId) ?? null;

  const handleTriggerExplore = async () => {
    setBusy(true);
    setNotice(null);
    const created = await services.explore.triggerMockNightExplore();
    setFilter('pending');
    const list = await services.explore.listDrafts('pending');
    setDrafts(list);
    setSelectedId(created.draftId);
    onDraftsChanged();
    setBusy(false);
    setNotice(`已完成一次定向探索与轨迹蒸馏，新产出候选剧本：${created.title}`);
  };

  const handlePromote = async (withRefine: boolean) => {
    if (!selected) return;
    setBusy(true);
    const { createdAssetId } = await services.explore.promoteDraft(
      selected.draftId,
      withRefine ? refinePrompt : undefined
    );
    setRefinePrompt('');
    onDraftsChanged();
    await loadDrafts(filter);
    setBusy(false);
    setNotice(`已批准入库：${createdAssetId}（可前往“资产与账本”查看并同步至 OBS）`);
    onPromotedToAssets(createdAssetId);
  };

  const handleReject = async () => {
    if (!selected) return;
    setBusy(true);
    await services.explore.rejectDraft(selected.draftId, rejectReason || '重复路径/无需纳入回归');
    setRejectReason('');
    onDraftsChanged();
    await loadDrafts(filter);
    setBusy(false);
    setNotice(`已舍弃草稿 ${selected.draftId}，并记录为探索负向知识`);
  };

  return (
    <div className="space-y-5">
      {/* 顶部控制条 */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="草稿状态筛选">
            {(
              [
                ['pending', '待审核'],
                ['promoted', '已入库'],
                ['rejected', '已舍弃'],
                ['all', '全部'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilter(val)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            共 {drafts.length} 条夜间探索蒸馏产物（已过滤安全黑名单且脱 AI 重放通过）
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleTriggerExplore()}
          disabled={busy}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          触发一次相似菜单夜间探索
        </button>
      </div>

      {notice && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-900">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* 左侧 4 列：候选列表 */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 text-xs font-semibold text-slate-700">
            探索候选队列
          </div>
          {drafts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              当前筛选条件下暂无探索草稿。
            </div>
          ) : (
            drafts.map((d) => {
              const active = d.draftId === selectedId;
              return (
                <button
                  key={d.draftId}
                  type="button"
                  onClick={() => setSelectedId(d.draftId)}
                  className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                    active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium leading-snug">{d.title}</span>
                    {d.detectedErrors.length > 0 && (
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          active ? 'text-red-300' : 'text-red-700'
                        }`}
                      >
                        捕获异常
                      </span>
                    )}
                  </div>
                  <div className={`text-xs truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {d.targetMenu}
                  </div>
                  <div className={`text-xs tabular-nums ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    脱 AI 重放 {d.reproPasses}/2 通过 · 新颖度 {d.noveltyScore.toFixed(2)}
                  </div>
                </button>
              );
            })
          )}
        </section>

        {/* 右侧 8 列：详情、胶片条、DB反推与审核按钮 */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          {!selected ? (
            <div className="py-16 text-center text-xs text-slate-500">
              请选择左侧一条夜间探索候选剧本进行审阅。
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">{selected.title}</h2>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                    <span>{selected.targetMenu}</span>
                    <span aria-hidden="true">·</span>
                    <span>母本 {selected.seedAssetId}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selected.createdAt}</span>
                  </div>
                </div>
                <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
                  {selected.reviewStatus === 'pending'
                    ? '待人工审核'
                    : selected.reviewStatus === 'promoted'
                      ? '已批准入库'
                      : '已舍弃'}
                </span>
              </div>

              <div className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                {selected.signalSummary}
              </div>

              {selected.detectedErrors.length > 0 && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 space-y-1">
                  <div className="text-xs font-semibold text-red-800">夜间探索顺带捕获的疑似缺陷</div>
                  {selected.detectedErrors.map((err, i) => (
                    <div key={i} className="text-xs font-mono text-red-700 break-all">
                      {err}
                    </div>
                  ))}
                </div>
              )}

              {/* 关键步骤胶片条 */}
              <div className="space-y-2.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  关键步骤胶片条（已剪枝试错轨迹）
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {selected.filmstrip.map((frame) => (
                    <FilmstripThumbnail key={frame.stepNo} frame={frame} />
                  ))}
                </div>
              </div>

              {/* 涉表变动反推与蒸馏代码 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    自动反推 Verify 库表核验草案
                  </div>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {selected.touchedTables.map((t) => (
                      <div key={t.tableName} className="p-2.5 text-xs space-y-0.5">
                        <div className="font-mono font-medium text-slate-900">
                          {t.connName}.{t.tableName} ({t.op})
                        </div>
                        <div className="text-slate-500">{t.source}</div>
                      </div>
                    ))}
                  </div>
                  <pre className="text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-700 overflow-x-auto">
                    {selected.inferredVerifyYaml}
                  </pre>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-900">
                    蒸馏提纯后的确定性 Playwright 脚本
                  </div>
                  <pre className="text-xs font-mono bg-slate-900 border border-slate-800 rounded-lg p-3 text-slate-100 overflow-x-auto h-full max-h-60">
                    {selected.distilledTs}
                  </pre>
                </div>
              </div>

              {/* 审核操作区 */}
              {selected.reviewStatus === 'pending' && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="refine-input">
                      可选：一句话微调指令（微调 Verify 断言或补充 Teardown 归档规则）
                    </label>
                    <input
                      id="refine-input"
                      type="text"
                      value={refinePrompt}
                      onChange={(e) => setRefinePrompt(e.target.value)}
                      placeholder="例如：将状态校验改为 WAIT_AUDIT，并添加 t_change_apply 归档清理"
                      className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePromote(false)}
                        disabled={busy}
                        className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        批准入库（进夜间回归）
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePromote(true)}
                        disabled={busy || !refinePrompt.trim()}
                        className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg whitespace-nowrap"
                      >
                        微调并入库
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="舍弃原因（可选）"
                        className="text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg w-40"
                      />
                      <button
                        type="button"
                        onClick={() => void handleReject()}
                        disabled={busy}
                        className="px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        舍弃
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
