import { Activity, Database, Layers, Radio, Sparkles } from 'lucide-react';

export type WorkspaceView = 'run' | 'record' | 'harvest' | 'assets';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  pendingDraftsCount: number;
  uncleanedRunsCount: number;
  runtimeKind: 'mock' | 'tauri';
  onOpenRelationModal: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceView;
  label: string;
  sublabel: string;
  icon: typeof Activity;
}> = [
  { id: 'run', label: '运行与 X 光片', sublabel: '四段式链路 · 跨库核验', icon: Activity },
  { id: 'record', label: '录制与加固', sublabel: '多层 iframe · 锚点绑定', icon: Radio },
  { id: 'harvest', label: '夜间收割台', sublabel: '探索蒸馏 · 人工审核', icon: Sparkles },
  { id: 'assets', label: '资产与账本', sublabel: 'SQLite · OBS · Run Ledger', icon: Database },
];

export function Sidebar({
  activeView,
  onSelectView,
  pendingDraftsCount,
  uncleanedRunsCount,
  runtimeKind,
  onOpenRelationModal,
}: SidebarProps) {
  return (
    <aside className="w-[248px] shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between select-none">
      <div>
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="font-display text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap">
            EvoQA
          </span>
        </div>

        <nav className="p-3 space-y-1" aria-label="主工作区导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            const countText =
              item.id === 'harvest' && pendingDraftsCount > 0
                ? `${pendingDraftsCount} 待审`
                : item.id === 'assets' && uncleanedRunsCount > 0
                  ? `${uncleanedRunsCount} 未清`
                  : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-blue-300' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium whitespace-nowrap truncate">{item.label}</span>
                    {countText && (
                      <span
                        className={`text-xs tabular-nums whitespace-nowrap shrink-0 ${
                          active ? 'text-blue-200' : 'text-amber-700'
                        }`}
                      >
                        {countText}
                      </span>
                    )}
                  </div>
                  <p className={`text-xs mt-0.5 truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {item.sublabel}
                  </p>
                </div>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-3 border-t border-slate-200 space-y-2.5">
        <button
          type="button"
          onClick={onOpenRelationModal}
          className="w-full px-3 py-2 text-left rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <Layers className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-slate-800 whitespace-nowrap truncate">
              EvoBuddy 协同线框图
            </div>
            <div className="text-xs text-slate-500 truncate">查看 ACP 与共享内核结构</div>
          </div>
        </button>

        <div className="px-2 flex items-center justify-between text-xs text-slate-500">
          <span className="whitespace-nowrap">服务契约层</span>
          <span className="font-mono tabular-nums text-slate-700 whitespace-nowrap">
            {runtimeKind === 'tauri' ? 'Tauri IPC' : 'Browser Mock'}
          </span>
        </div>
      </div>
    </aside>
  );
}
