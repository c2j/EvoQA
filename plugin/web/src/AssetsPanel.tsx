import { useEffect, useState } from 'react';
import { getBridge } from './bridge';
import { AlertTriangle, CloudDownload, CloudUpload, FolderGit, Search } from './icons';
import type { AssetItem, AssetKind, PublishResult, RemoteCatalogItem } from './types';

// `frontend/components/AssetsLedgerView.tsx` 里 assets 那一半的移植：布局、类名、
// 文案尽量原样，改的只有"数据从哪来"（services → 后端 rpc）和"导出到哪去"
// （原来是渲染 <pre>，现在多了真下载）。
interface AssetsPanelProps {
  assets: AssetItem[];
  remote: RemoteCatalogItem[];
  selectedId: string;
  onSelect: (assetId: string) => void;
  onSave: (assetId: string, payloadText: string) => Promise<void>;
  onPublish: (assetId: string, changelog: string, forceMerge: boolean) => Promise<PublishResult | null>;
  onPull: (assetId: string) => Promise<void>;
  onExport: (assetId: string) => Promise<void>;
  busy: boolean;
}

const KINDS: Array<[AssetKind | 'all', string]> = [
  ['all', '全部'],
  ['scenario', '场景'],
  ['flow', '片段'],
  ['fixture', '造数模板'],
  ['oracle_rule', '规则'],
];

const SYNC_LABEL: Record<AssetItem['syncState'], string> = {
  synced: '已同步',
  modified: '本地已改',
  conflict: '有版本冲突',
  local_only: '仅本地',
};

export function AssetsPanel({
  assets,
  remote,
  selectedId,
  onSelect,
  onSave,
  onPublish,
  onPull,
  onExport,
  busy,
}: AssetsPanelProps) {
  const [kindFilter, setKindFilter] = useState<AssetKind | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingText, setEditingText] = useState('');
  const [changelog, setChangelog] = useState('完善断言与超时配置');
  const [publishResult, setPublishResult] = useState<PublishResult | null>(null);

  const selected = assets.find((a) => a.assetId === selectedId) ?? null;

  // 换资产就把编辑器内容对齐到它的正文，和 EvoQA 里 handleSelectAsset 一样。
  useEffect(() => {
    if (selected) {
      setEditingText(selected.payloadText);
      setPublishResult(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const filtered = assets.filter((a) => {
    const matchKind = kindFilter === 'all' || a.kind === kindFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchText =
      !q ||
      a.assetId.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      a.systemDomain.toLowerCase().includes(q);
    return matchKind && matchText;
  });

  const dirty = selected !== null && editingText !== selected.payloadText;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="检索资产 ID、名称或业务域..."
                className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {KINDS.map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setKindFilter(kind)}
                  className={`px-2.5 py-1 text-xs rounded-md whitespace-nowrap ${
                    kindFilter === kind ? 'bg-slate-900 text-white font-medium' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
            {filtered.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">没有匹配的本地资产。</div>
            )}
            {filtered.map((a) => {
              const active = a.assetId === selectedId;
              return (
                <button
                  key={a.assetId}
                  type="button"
                  onClick={() => onSelect(a.assetId)}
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
                      v{a.version} · {SYNC_LABEL[a.syncState] ?? a.syncState}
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

        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {!selected ? (
            <div className="py-12 text-center text-xs text-slate-500">请选择左侧一条资产。</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">{selected.name}</h2>
                  <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {selected.assetId} · 本地 v{selected.version} (OBS 基准 v{selected.baseVersion}) · 作者{' '}
                    {selected.author}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onExport(selected.assetId)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderGit className="w-3.5 h-3.5" />
                  Gerrit 仓库结构预览
                </button>
              </div>

              {selected.dependencies.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="font-medium text-slate-800">关联子依赖树（上传 OBS 时将自动递归打齐）：</div>
                  <div className="font-mono text-slate-600 space-y-0.5">
                    {selected.dependencies.map((d) => (
                      <div key={d.assetId}>
                        └─ {d.assetId} (v{d.version} · {d.kind})
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="asset-editor">
                  资产纯文本内容（{selected.format.toUpperCase()}）
                  {dirty && <span className="ml-2 text-amber-700">未保存</span>}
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
                  {publishResult.sanitizationIssues?.map((issue, index) => (
                    <div key={index}>- {issue}</div>
                  ))}
                </div>
              )}

              {publishResult?.status === 'conflict' && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-3 text-xs">
                  <div className="flex items-start gap-2 text-amber-900">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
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
                      <div className="font-medium text-slate-700 mb-1">
                        你的本地修改（基准 v{selected.baseVersion}）
                      </div>
                      <pre className="font-mono bg-white border border-amber-200 rounded p-2 text-slate-800 max-h-36 overflow-auto">
                        {editingText}
                      </pre>
                    </div>
                    <div>
                      <div className="font-medium text-slate-700 mb-1">
                        OBS 远端最新版（v{publishResult.remoteVersion}）
                      </div>
                      <pre className="font-mono bg-white border border-amber-200 rounded p-2 text-slate-800 max-h-36 overflow-auto">
                        {publishResult.remotePayload}
                      </pre>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runPublish(true)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      保留当前编辑器内容并合并发布 v{(publishResult.remoteVersion ?? 2) + 1}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onPull(selected.assetId)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg whitespace-nowrap"
                    >
                      放弃本地改动，拉取远端 v{publishResult.remoteVersion}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void getBridge()?.draftChatPrompt(
                          `资产 ${selected.assetId} 出现 OBS 三方冲突：远端 v${publishResult.remoteVersion}（${publishResult.remoteAuthor}）。请帮我合并两边断言变更。`,
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg whitespace-nowrap"
                    >
                      把冲突写进对话草稿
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
                    disabled={busy || !dirty}
                    onClick={() => void onSave(selected.assetId, editingText)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    暂存本地 SQLite
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runPublish(false)}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    脱敏体检并上传 OBS
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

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
              {remote.map((item) => (
                <tr key={item.assetId} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{item.name}</div>
                    <div className="font-mono text-slate-500">{item.assetId}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">v{item.latestVersion}</td>
                  <td className="py-2.5 px-3 text-slate-600">{item.author}</td>
                  <td className="py-2.5 px-3 text-slate-600 max-w-md">{item.changelog}</td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => void onPull(item.assetId)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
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
  );

  async function runPublish(forceMerge: boolean) {
    if (!selected) return;
    // 发布前先落一次盘，和 EvoQA 一样：编辑器里的内容才是发布内容。
    await onSave(selected.assetId, editingText);
    const result = await onPublish(selected.assetId, changelog, forceMerge);
    setPublishResult(result);
  }
}
