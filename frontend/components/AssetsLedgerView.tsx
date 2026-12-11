import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  CloudUpload,
  FolderGit2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AssetItem,
  AssetKind,
  CleanupPreview,
  PublishResult,
  QaServiceBundle,
  RemoteCatalogItem,
  UncleanedRunSummary,
} from '../services/interfaces/qa.service';

interface AssetsLedgerViewProps {
  services: QaServiceBundle;
  highlightedAssetId?: string | null;
  onLedgerChanged: () => void;
}

type SubTab = 'assets' | 'ledger';

export function AssetsLedgerView({
  services,
  highlightedAssetId,
  onLedgerChanged,
}: AssetsLedgerViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('assets');
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [remoteCatalog, setRemoteCatalog] = useState<RemoteCatalogItem[]>([]);
  const [kindFilter, setKindFilter] = useState<'all' | AssetKind>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [editingText, setEditingText] = useState('');
  const [changelog, setChangelog] = useState('完善断言与超时配置');
  const [publishResult, setPublishResult] = useState<PublishResult | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [gerritModalFiles, setGerritModalFiles] = useState<Array<{ path: string; content: string }> | null>(null);

  const [uncleanedRuns, setUncleanedRuns] = useState<UncleanedRunSummary[]>([]);
  const [ledgerPreview, setLedgerPreview] = useState<CleanupPreview | null>(null);

  const loadAll = async () => {
    const [localList, remoteList, ledgerList] = await Promise.all([
      services.assets.listLocalAssets(),
      services.assets.listRemoteCatalog(),
      services.ledger.listUncleanedRuns(),
    ]);
    setAssets(localList);
    setRemoteCatalog(remoteList);
    setUncleanedRuns(ledgerList);
    const targetId =
      highlightedAssetId && localList.some((a) => a.assetId === highlightedAssetId)
        ? highlightedAssetId
        : selectedAssetId && localList.some((a) => a.assetId === selectedAssetId)
          ? selectedAssetId
          : localList[0]?.assetId ?? '';
    setSelectedAssetId(targetId);
    const picked = localList.find((a) => a.assetId === targetId);
    if (picked) setEditingText(picked.payloadText);
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, highlightedAssetId]);

  const filteredAssets = assets.filter((a) => {
    const matchKind = kindFilter === 'all' || a.kind === kindFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchText =
      !q ||
      a.assetId.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      a.systemDomain.toLowerCase().includes(q);
    return matchKind && matchText;
  });

  const selectedAsset = assets.find((a) => a.assetId === selectedAssetId) ?? null;

  const handleSelectAsset = (asset: AssetItem) => {
    setSelectedAssetId(asset.assetId);
    setEditingText(asset.payloadText);
    setPublishResult(null);
    setSyncNotice(null);
  };

  const handleSaveLocalEdit = async () => {
    if (!selectedAsset) return;
    const updated = await services.assets.updateLocalAssetPayload(selectedAsset.assetId, editingText);
    setAssets((prev) => prev.map((a) => (a.assetId === updated.assetId ? updated : a)));
    setSyncNotice('已保存至本地 SQLite 资产表');
  };

  const handlePublishObs = async (forceMerge = false) => {
    if (!selectedAsset) return;
    await services.assets.updateLocalAssetPayload(selectedAsset.assetId, editingText);
    const res = await services.assets.publishToObs(selectedAsset.assetId, changelog, forceMerge);
    setPublishResult(res);
    if (res.status === 'published') {
      setSyncNotice(`已通过脱敏体检并发布至团队 OBS（版本 v${res.publishedVersion}）`);
      await loadAll();
    }
  };

  const handlePullRemote = async (assetId: string) => {
    const res = await services.assets.pullFromObs(assetId);
    setSyncNotice(
      `已从 OBS 拉取更新 ${assetId}` +
        (res.pulledDeps.length > 0 ? `（含依赖 ${res.pulledDeps.join(', ')}）` : '')
    );
    setPublishResult(null);
    await loadAll();
  };

  const handleExportGerrit = async () => {
    if (!selectedAsset) return;
    const res = await services.assets.exportGerritPreview(selectedAsset.assetId);
    setGerritModalFiles(res.files);
  };

  const handlePreviewRunLedger = async (runId: string) => {
    const prev = await services.ledger.previewCleanup(runId);
    setLedgerPreview(prev);
  };

  const handleConfirmLedgerCleanup = async (runId: string) => {
    const res = await services.ledger.executeCleanup(runId, true);
    setLedgerPreview(null);
    setSyncNotice(`已完成运行批次 ${runId} 的 ${res.cleanedCount} 条残留清理`);
    await loadAll();
    onLedgerChanged();
  };

  return (
    <div className="space-y-5">
      {/* 二级切换条 */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('assets')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === 'assets' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            本地 SQLite 资产与 OBS 协同 ({assets.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === 'ledger' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            未清理血缘账本 Run Ledger ({uncleanedRuns.length})
          </button>
        </div>

        <span className="text-xs text-slate-500">
          本地 SQLite (WAL) 为事实源 · OBS 采用 S3 协议按包版本同步 · 支持导出标准 Git/Gerrit 仓库
        </span>
      </div>

      {syncNotice && (
        <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-xs text-green-900">
          {syncNotice}
        </div>
      )}

      {subTab === 'assets' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* 左 5 列：本地资产列表 */}
            <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 space-y-2.5">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="检索资产 ID、名称或业务域..."
                    className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ['all', '全部'],
                      ['scenario', '场景'],
                      ['flow', '片段'],
                      ['fixture', '造数模板'],
                      ['oracle_rule', '规则'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`px-2.5 py-1 text-xs rounded-md whitespace-nowrap ${
                        kindFilter === k
                          ? 'bg-slate-900 text-white font-medium'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
                {filteredAssets.map((a) => {
                  const active = a.assetId === selectedAssetId;
                  return (
                    <button
                      key={a.assetId}
                      type="button"
                      onClick={() => handleSelectAsset(a)}
                      className={`w-full text-left p-3.5 transition-colors space-y-1 ${
                        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium truncate">{a.name}</span>
                        <span
                          className={`text-xs font-mono tabular-nums whitespace-nowrap shrink-0 ${
                            active
                              ? 'text-blue-200'
                              : a.syncState === 'conflict'
                                ? 'text-red-700'
                                : a.syncState === 'modified'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                          }`}
                        >
                          v{a.version} ·{' '}
                          {a.syncState === 'synced'
                            ? '已同步'
                            : a.syncState === 'modified'
                              ? '本地已改'
                              : a.syncState === 'conflict'
                                ? '有版本冲突'
                                : '仅本地'}
                        </span>
                      </div>
                      <div className={`text-xs font-mono truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                        {a.assetId} · {a.systemDomain}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 右 7 列：资产编辑器、依赖图、OBS 发布与冲突解决 */}
            <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              {!selectedAsset ? (
                <div className="py-12 text-center text-xs text-slate-500">请选择左侧一条资产。</div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        {selectedAsset.name}
                      </h2>
                      <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        {selectedAsset.assetId} · 本地 v{selectedAsset.version} (OBS 基准 v{selectedAsset.baseVersion}) · 作者 {selectedAsset.author}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleExportGerrit()}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FolderGit2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Gerrit 仓库结构预览
                    </button>
                  </div>

                  {selectedAsset.dependencies.length > 0 && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="font-medium text-slate-800">
                        关联子依赖树（上传 OBS 时将自动递归打齐）：
                      </div>
                      <div className="font-mono text-slate-600 space-y-0.5">
                        {selectedAsset.dependencies.map((d) => (
                          <div key={d.assetId}>
                            └─ {d.assetId} (v{d.version} · {d.kind})
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="asset-editor">
                      资产纯文本内容（{selectedAsset.format.toUpperCase()}）
                    </label>
                    <textarea
                      id="asset-editor"
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      rows={10}
                      className="w-full text-xs font-mono p-3 bg-slate-900 text-slate-100 border border-slate-800 rounded-lg leading-relaxed"
                    />
                  </div>

                  {publishResult?.status === 'sanitization_blocked' && (
                    <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
                      <div className="font-semibold">OBS 上传前脱敏体检未通过：</div>
                      {publishResult.sanitizationIssues?.map((iss, i) => (
                        <div key={i}>- {iss}</div>
                      ))}
                    </div>
                  )}

                  {publishResult?.status === 'conflict' && (
                    <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3 text-xs">
                      <div className="flex items-start gap-2 text-amber-900">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <div className="font-semibold">
                            检测到 OBS 三方版本冲突：远端已有 {publishResult.remoteAuthor} 发布的 v
                            {publishResult.remoteVersion}
                          </div>
                          <div className="mt-0.5 text-amber-800">{publishResult.remoteChangelog}</div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div>
                          <div className="font-medium text-slate-700 mb-1">你的本地修改（基准 v{selectedAsset.baseVersion}）</div>
                          <pre className="font-mono bg-white border border-amber-200 rounded p-2 text-slate-800 max-h-36 overflow-auto">
                            {editingText}
                          </pre>
                        </div>
                        <div>
                          <div className="font-medium text-slate-700 mb-1">OBS 远端最新版（v{publishResult.remoteVersion}）</div>
                          <pre className="font-mono bg-white border border-amber-200 rounded p-2 text-slate-800 max-h-36 overflow-auto">
                            {publishResult.remotePayload}
                          </pre>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePublishObs(true)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                        >
                          保留当前编辑器内容并合并发布 v{(publishResult.remoteVersion ?? 2) + 1}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePullRemote(selectedAsset.assetId)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg whitespace-nowrap"
                        >
                          放弃本地改动，拉取远端 v{publishResult.remoteVersion}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="text"
                      value={changelog}
                      onChange={(e) => setChangelog(e.target.value)}
                      placeholder="本次发布变更说明..."
                      className="flex-1 min-w-[200px] text-xs px-3 py-2 border border-slate-200 rounded-lg"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSaveLocalEdit()}
                        className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        暂存本地 SQLite
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePublishObs(false)}
                        className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                        脱敏体检并上传 OBS
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>

          {/* 团队 OBS 远端资产目录 */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              云端 OBS 团队共享资产目录（可直接下载至本地二次完善）
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-medium">资产 ID / 名称</th>
                    <th className="py-2.5 px-3 font-medium">最新</th>
                    <th className="py-2.5 px-3 font-medium">发布者</th>
                    <th className="py-2.5 px-3 font-medium">最近变更说明</th>
                    <th className="py-2.5 px-3 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {remoteCatalog.map((item) => (
                    <tr key={item.assetId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        <div className="font-mono text-slate-500">{item.assetId}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                        v{item.latestVersion}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{item.author}</td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-md">{item.changelog}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handlePullRemote(item.assetId)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
                          拉取到本地
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        /* Run Ledger 未清理现场全局管理 */
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              未清理血缘账本全局管理（Fail 保留现场 / 中断残留）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              所有前置造数与衍生数据均带动态隔离键，问题排查完成后可在此统一预演影响行数并安全清理
            </p>
          </div>

          {ledgerPreview && (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5 text-xs">
              <div className="font-semibold text-amber-900">
                批次 {ledgerPreview.runId} 预演：预计影响 {ledgerPreview.totalAffectedRows} 行
              </div>
              <pre className="font-mono bg-white border border-amber-200 rounded p-2.5 text-slate-800 overflow-x-auto">
                {ledgerPreview.sqlPreviews.join('\n')}
              </pre>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmLedgerCleanup(ledgerPreview.runId)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  确认逆序执行清理
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerPreview(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {uncleanedRuns.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              当前没有未清理的测试数据库残留记录。
            </div>
          ) : (
            <div className="space-y-3">
              {uncleanedRuns.map((run) => (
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
                      onClick={() => void handlePreviewRunLedger(run.runId)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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
      )}

      {/* Gerrit 仓库导出目录结构预览弹窗 */}
      {gerritModalFiles && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900">
                标准 Git / Gerrit 仓库平铺导出预览（qa-runner export-repo）
              </div>
              <button
                type="button"
                onClick={() => setGerritModalFiles(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="关闭"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {gerritModalFiles.map((f) => (
                <div key={f.path} className="space-y-1">
                  <div className="text-xs font-mono font-medium text-blue-700">{f.path}</div>
                  <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-48">
                    {f.content}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
