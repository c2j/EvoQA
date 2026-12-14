import { useCallback, useEffect, useState } from 'react';
import { AssetsPanel } from './AssetsPanel';
import { LedgerPanel } from './LedgerPanel';
import { ExportDialog } from './ExportDialog';
import { rpc, waitForBridge } from './bridge';
import type { EbBridge } from './bridge';
import type {
  AssetItem,
  AssetListResult,
  BackendState,
  CleanupPreview,
  ExportResult,
  LedgerListResult,
  PublishResult,
  RecoveryNotice,
  RemoteCatalogItem,
  UncleanedRunSummary,
} from './types';

type SubTab = 'assets' | 'ledger';

interface Notice {
  kind: 'info' | 'warn' | 'error';
  text: string;
}

const NOTICE_CLASS: Record<Notice['kind'], string> = {
  info: 'bg-green-50 border-green-200 text-green-900',
  warn: 'bg-amber-50 border-amber-200 text-amber-900',
  error: 'bg-red-50 border-red-200 text-red-800',
};

export function App() {
  const [bridge, setBridge] = useState<EbBridge | null>(null);
  const [subTab, setSubTab] = useState<SubTab>('assets');
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [remote, setRemote] = useState<RemoteCatalogItem[]>([]);
  const [runs, setRuns] = useState<UncleanedRunSummary[]>([]);
  const [maxThreshold, setMaxThreshold] = useState(2);
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [exportResult, setExportResult] = useState<{ assetId: string; result: ExportResult } | null>(null);
  const [backend, setBackend] = useState<BackendState | null>(null);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const applyAssets = useCallback((list: AssetItem[]) => {
    setAssets(list);
    setSelectedId((current) => (current && list.some((a) => a.assetId === current) ? current : list[0]?.assetId ?? ''));
  }, []);

  const loadAssets = useCallback(async () => {
    const [assetRes, remoteRes] = await Promise.all([
      rpc<AssetListResult>('assets.list'),
      rpc<{ remote: RemoteCatalogItem[] }>('assets.remote'),
    ]);
    applyAssets(assetRes.assets);
    setRemote(remoteRes.remote);
    showRecovery(assetRes.recovery, setNotice);
  }, [applyAssets]);

  const loadLedger = useCallback(async () => {
    const res = await rpc<LedgerListResult>('ledger.list');
    setRuns(res.runs);
    setMaxThreshold(res.maxThreshold);
    showRecovery(res.recovery, setNotice);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [state] = await Promise.all([
        rpc<BackendState>('system.state'),
        loadAssets(),
        loadLedger(),
      ]);
      setBackend(state);
      setNotice((current) => (current?.kind === 'error' ? null : current));
    } catch (error) {
      setNotice({ kind: 'error', text: `后端没答上话：${messageOf(error)}` });
    }
  }, [loadAssets, loadLedger]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let unsubscribeOpen: (() => void) | undefined;

    void waitForBridge().then(async (found) => {
      if (disposed) return;
      if (!found) {
        setNotice({
          kind: 'error',
          text: '没有 EvoBuddy 桥：本页要从 EvoBuddy 左侧的「QA 资产与账本」打开，独立开浏览器看不到数据。',
        });
        return;
      }
      setBridge(found);
      // 后端每次写操作都推一条 evoqa.changed；收到就重新拉对应视图，
      // 页面不需要用户再点一次刷新，这条通道也是本试点要验的东西之一。
      unsubscribe = found.subscribe('evoqa.changed', (payload) => {
        const view = (payload as { view?: string })?.view ?? '';
        const cmd = (payload as { cmd?: string })?.cmd ?? '';
        setLastEvent(`${cmd} → ${view}`);
        if (view === 'ledger') void loadLedger().catch((error) => setNotice({ kind: 'error', text: messageOf(error) }));
        else void loadAssets().catch((error) => setNotice({ kind: 'error', text: messageOf(error) }));
      });
      // 宿主侧 `eb-action://workbench/evoqa-assets?assetId=…` 的落点：
      // 相当于 EvoQA 原来 App.tsx 里那条 highlightedAssetId 深链。
      unsubscribeOpen = found.onContextOpen((params) => {
        const assetId = params?.assetId;
        if (!assetId) return;
        setSubTab('assets');
        setSelectedId(assetId);
        setNotice({ kind: 'info', text: `宿主跳转指到 ${assetId}，已切到资产视图` });
      });
      await loadAll();
    });

    return () => {
      disposed = true;
      unsubscribe?.();
      unsubscribeOpen?.();
    };
  }, [loadAll, loadAssets, loadLedger]);

  const guard = useCallback(
    async <T,>(run: () => Promise<T>, fallback?: Notice): Promise<T | null> => {
      setBusy(true);
      try {
        return await run();
      } catch (error) {
        setNotice(fallback ?? { kind: 'error', text: messageOf(error) });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const handleSave = useCallback(
    async (assetId: string, payloadText: string) => {
      await guard(async () => {
        await rpc('assets.save', { assetId, payloadText });
        setNotice({ kind: 'info', text: '已保存进插件的 data_dir（迁移试点，尚未接本地 SQLite）' });
      });
    },
    [guard],
  );

  const handlePublish = useCallback(
    async (assetId: string, changelog: string, forceMerge: boolean) => {
      return guard(async () => {
        const result = await rpc<PublishResult>('assets.publish', { assetId, changelog, forceMerge });
        if (result.status === 'published') {
          setNotice({
            kind: 'info',
            text: `已通过脱敏体检并登记到远端目录（模拟 OBS，版本 v${result.publishedVersion}）`,
          });
        } else if (result.status === 'conflict') {
          setNotice({ kind: 'warn', text: `远端已有 v${result.remoteVersion}，等待合并或放弃本地改动` });
        }
        await loadAssets();
        return result;
      });
    },
    [guard, loadAssets],
  );

  const handlePull = useCallback(
    async (assetId: string) => {
      await guard(async () => {
        const res = await rpc<{ pulledDeps: string[] }>('assets.pull', { assetId });
        setNotice({
          kind: 'info',
          text:
            `已从 OBS 拉取更新 ${assetId}` +
            (res.pulledDeps.length > 0 ? `（含依赖 ${res.pulledDeps.join(', ')}）` : ''),
        });
        setExportResult(null);
        await loadAssets();
      });
    },
    [guard, loadAssets],
  );

  const handleExport = useCallback(
    async (assetId: string) => {
      await guard(async () => {
        const result = await rpc<ExportResult>('assets.export', { assetId });
        setExportResult({ assetId, result });
        setNotice({ kind: 'info', text: `导出 ${result.files.length} 个文件到 ${result.dir}/，下方可下载` });
      });
    },
    [guard],
  );

  const handlePreview = useCallback(
    async (runId: string) => {
      await guard(async () => setPreview(await rpc<CleanupPreview>('ledger.preview', { runId })));
    },
    [guard],
  );

  const handleConfirm = useCallback(
    async (runId: string) => {
      await guard(async () => {
        const res = await rpc<{ cleanedCount: number }>('ledger.cleanup', { runId, confirmed: true });
        setPreview(null);
        setNotice({ kind: 'info', text: `已完成运行批次 ${runId} 的 ${res.cleanedCount} 条残留清理` });
        await loadLedger();
      });
    },
    [guard, loadLedger],
  );

  const handleReset = useCallback(async () => {
    await guard(async () => {
      await rpc('system.reset');
      setPreview(null);
      setNotice({ kind: 'warn', text: '已把插件状态重置回 EvoQA 夹具种子' });
      await loadAll();
    });
  }, [guard, loadAll]);

  if (!bridge) {
    return (
      <div className="p-6 max-w-md mx-auto mt-16 bg-white border border-slate-200 rounded-xl space-y-3">
        <div className="text-sm font-semibold text-slate-900">正在接上 EvoBuddy 桥…</div>
        {notice && <div className={`border rounded-lg px-4 py-3 text-xs ${NOTICE_CLASS[notice.kind]}`}>{notice.text}</div>}
      </div>
    );
  }

  return (
    <div className="p-4 space-y-5 max-w-[1500px] mx-auto">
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
            未清理血缘账本 Run Ledger ({runs.length})
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            重新拉取
          </button>
          <button
            type="button"
            onClick={() => void handleReset()}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            重置为种子
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-500">
        本地 SQLite (WAL) 为事实源 · OBS 采用 S3 协议按包版本同步 · 支持导出标准 Git/Gerrit 仓库
        <span className="ml-2 text-slate-400">
          —— 迁移试点里"事实源"是插件 data_dir 下的 state.json，OBS 由后端模拟
        </span>
      </p>

      {notice && (
        <div className={`rounded-xl border px-4 py-3 text-xs space-y-1 ${NOTICE_CLASS[notice.kind]}`}>
          <div>{notice.text}</div>
          {lastEvent && (
            <div className="font-mono opacity-80">SSE: plugin pushed {lastEvent}</div>
          )}
        </div>
      )}

      {subTab === 'assets' ? (
        <AssetsPanel
          assets={assets}
          remote={remote}
          selectedId={selectedId}
          busy={busy}
          onSelect={setSelectedId}
          onSave={handleSave}
          onPublish={handlePublish}
          onPull={handlePull}
          onExport={handleExport}
        />
      ) : (
        <LedgerPanel
          runs={runs}
          preview={preview}
          maxThreshold={maxThreshold}
          busy={busy}
          onPreview={handlePreview}
          onConfirm={handleConfirm}
          onDismiss={() => setPreview(null)}
        />
      )}

      <footer className="text-xs text-slate-500 font-mono leading-relaxed border-t border-slate-200 pt-3 space-y-0.5">
        <div>
          protocol {backend?.protocol ?? '?'} · host {backend?.hostVersion ?? '?'} · plugin{' '}
          {backend?.pluginVersion ?? '?'} · topic {backend?.topic ?? 'evoqa.changed'}
        </div>
        <div className="truncate">data_dir {backend?.dataDir ?? '-'}</div>
        <div className="truncate">exports {backend?.exportsDir ?? '-'}</div>
        {backend?.exportDirNote && (
          <div className="truncate text-amber-700">{backend.exportDirNote}</div>
        )}
      </footer>

      {exportResult && (
        <ExportDialog
          assetId={exportResult.assetId}
          result={exportResult.result}
          onClose={() => setExportResult(null)}
        />
      )}
    </div>
  );
}

// 回退说明只在真发生回退的那次 `assets.list`/`ledger.list` 里出现一次。
// 它必须显式成一条 warn：静默回退等于把用户的手工改动吃掉还不吭声。
function showRecovery(
  recovery: RecoveryNotice | undefined,
  setNotice: (notice: Notice) => void,
) {
  if (!recovery) return;
  const remnant = recovery.saved
    ? `残骸留在 ${recovery.remnant}`
    : '残骸没能保住（rename 失败）';
  setNotice({
    kind: 'warn',
    text: `data_dir/state.json ${recovery.reason}，已回退到种子；${remnant}。${recovery.hint}`,
  });
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
