import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { AssetsLedgerView } from './components/AssetsLedgerView';
import { EvoBuddyRelationModal } from './components/EvoBuddyRelationModal';
import { NightlyHarvestView } from './components/NightlyHarvestView';
import { RecordHardenView } from './components/RecordHardenView';
import { RunXRayView } from './components/RunXRayView';
import { Sidebar, type WorkspaceView } from './components/Sidebar';
import { getQaServices } from './services';
import type { QaServiceBundle } from './services/interfaces/qa.service';

const VIEW_TITLES: Record<WorkspaceView, string> = {
  run: '运行与 X 光片',
  record: '录制与加固',
  harvest: '夜间收割台',
  assets: '资产与账本',
};

export default function App() {
  const [services, setServices] = useState<QaServiceBundle | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>('run');
  const [selectedScenarioId, setSelectedScenarioId] = useState('scenario.order.vip_expired');
  const [envName, setEnvName] = useState('test-gauss-01');
  const [pendingDraftsCount, setPendingDraftsCount] = useState(0);
  const [uncleanedRunsCount, setUncleanedRunsCount] = useState(0);
  const [highlightedAssetId, setHighlightedAssetId] = useState<string | null>(null);
  const [relationModalOpen, setRelationModalOpen] = useState(false);
  const [pendingQuickRun, setPendingQuickRun] = useState(false);

  const refreshSidebarCounts = async (svc: QaServiceBundle) => {
    const [pendingDrafts, uncleaned] = await Promise.all([
      svc.explore.listDrafts('pending'),
      svc.ledger.listUncleanedRuns(),
    ]);
    setPendingDraftsCount(pendingDrafts.length);
    setUncleanedRunsCount(uncleaned.length);
  };

  useEffect(() => {
    let mounted = true;
    void getQaServices().then(async (bundle) => {
      if (!mounted) return;
      setServices(bundle);
      await refreshSidebarCounts(bundle);
    });
    return () => {
      mounted = false;
    };
  }, []);

  if (!services) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        正在初始化 EvoQA 服务契约...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar
        activeView={activeView}
        onSelectView={(v) => {
          setHighlightedAssetId(null);
          setActiveView(v);
        }}
        pendingDraftsCount={pendingDraftsCount}
        uncleanedRunsCount={uncleanedRunsCount}
        runtimeKind={services.runtimeKind}
        onOpenRelationModal={() => setRelationModalOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* 顶栏严格遵循三区面包屑 + 单主操作规范 */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="font-medium text-slate-500 whitespace-nowrap">工作区</span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <span className="font-medium text-slate-900 whitespace-nowrap truncate">
              {VIEW_TITLES[activeView]}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <select
              aria-label="选择目标测试环境"
              value={envName}
              onChange={(e) => setEnvName(e.target.value)}
              className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
            >
              <option value="test-gauss-01">test-gauss-01</option>
              <option value="test-mysql-02">test-mysql-02</option>
              <option value="staging-isolated">staging-isolated</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setActiveView('run');
                setPendingQuickRun(true);
              }}
              className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              快速运行当前场景
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {activeView === 'run' && (
            <RunXRayView
              services={services}
              selectedScenarioId={selectedScenarioId}
              onSelectScenarioId={setSelectedScenarioId}
              envName={envName}
              onLedgerChanged={() => void refreshSidebarCounts(services)}
              pendingQuickRun={pendingQuickRun}
              onClearQuickRun={() => setPendingQuickRun(false)}
            />
          )}

          {activeView === 'record' && (
            <RecordHardenView
              services={services}
              onFlowSaved={(assetId) => {
                setHighlightedAssetId(assetId);
              }}
            />
          )}

          {activeView === 'harvest' && (
            <NightlyHarvestView
              services={services}
              onDraftsChanged={() => void refreshSidebarCounts(services)}
              onPromotedToAssets={(assetId) => {
                setHighlightedAssetId(assetId);
              }}
            />
          )}

          {activeView === 'assets' && (
            <AssetsLedgerView
              services={services}
              highlightedAssetId={highlightedAssetId}
              onLedgerChanged={() => void refreshSidebarCounts(services)}
            />
          )}
        </main>
      </div>

      <EvoBuddyRelationModal
        open={relationModalOpen}
        onClose={() => setRelationModalOpen(false)}
        onJumpToDeepDebug={(scenarioId) => {
          setSelectedScenarioId(scenarioId);
          setActiveView('run');
        }}
      />
    </div>
  );
}
