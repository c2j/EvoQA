import { ArrowRight, X } from 'lucide-react';

interface EvoBuddyRelationModalProps {
  open: boolean;
  onClose: () => void;
  onJumpToDeepDebug: (scenarioId: string) => void;
}

export function EvoBuddyRelationModal({
  open,
  onClose,
  onJumpToDeepDebug,
}: EvoBuddyRelationModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evobuddy-relation-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="evobuddy-relation-title" className="font-display text-lg font-semibold text-slate-900">
              EvoBuddy 与 EvoQA 双入口协同关系线框图
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              共用底层 Rust qa-core、hepta-dbcli 与本地 SQLite/OBS 资产；GTK3 聊天宿主与 Tauri+React 深度工作台各司其职
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="关闭窗口"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* 左侧：原 EvoBuddy 三栏对话壳 */}
            <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <span className="text-sm font-semibold text-slate-900">
                    入口 A：原 EvoBuddy 对话端（Rust + GTK3）
                  </span>
                  <span className="text-xs font-mono text-slate-500 whitespace-nowrap">280 | 580 | 580</span>
                </div>
                <p className="text-xs text-slate-600 mt-2">
                  保留“数据插件、宿主渲染”边界，通过 eb-plugin-acp-agent 挂接 qa-acp-server，不改 GTK 控件硬塞重表格。
                </p>

                <div className="mt-4 grid grid-cols-12 gap-2 bg-white border border-slate-200 rounded-lg p-2.5 text-xs">
                  <div className="col-span-3 border-r border-slate-200 pr-2 space-y-2">
                    <div className="font-medium text-slate-700">会话列表</div>
                    <div className="p-1.5 rounded bg-slate-100 text-slate-800 truncate"># 订单回归</div>
                    <div className="p-1.5 rounded text-slate-500 truncate"># 退款对账</div>
                  </div>
                  <div className="col-span-5 border-r border-slate-200 pr-2 space-y-2">
                    <div className="font-medium text-slate-700">对话执行流</div>
                    <div className="p-1.5 rounded bg-slate-50 text-slate-700">
                      用户：帮跑下 VIP 过期边界下单
                    </div>
                    <div className="p-1.5 rounded bg-blue-50 text-slate-800">
                      QA ACP：已调用 qa-core 完成四段式核验，Step 3 日志表检出 1 条 ERROR。
                    </div>
                  </div>
                  <div className="col-span-4 space-y-2">
                    <div className="font-medium text-slate-700">Artifact WebView</div>
                    <div className="p-2 rounded border border-slate-200 space-y-1.5">
                      <div className="text-red-700 font-medium">FAIL · ERR_STOCK_TIMEOUT</div>
                      <div className="text-slate-500">账本残留：3 条未清理</div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onJumpToDeepDebug('scenario.order.vip_expired');
                        }}
                        className="w-full mt-1 px-2 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <span>在 EvoQA 排查</span>
                        <ArrowRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-xs text-slate-500">
                点击上方按钮可模拟从 EvoBuddy Artifact 深链跳转至 EvoQA 对应失败现场
              </div>
            </div>

            {/* 右侧：EvoQA 工作台 */}
            <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <span className="text-sm font-semibold text-slate-900">
                    入口 B：EvoQA 主力工作台（Tauri + React）
                  </span>
                  <span className="text-xs font-mono text-slate-500 whitespace-nowrap">Desktop-Server 契约</span>
                </div>
                <p className="text-xs text-slate-600 mt-2">
                  承载高密度数据交互，React 仅调用 Service 接口，在 Browser Mock 与 Tauri IPC 间自动切换。
                </p>

                <div className="mt-4 grid grid-cols-12 gap-2 bg-white border border-slate-200 rounded-lg p-2.5 text-xs">
                  <div className="col-span-3 border-r border-slate-200 pr-2 space-y-1.5">
                    <div className="font-medium text-slate-700">248px 导航</div>
                    <div className="p-1.5 rounded bg-slate-900 text-white truncate">运行与 X 光片</div>
                    <div className="p-1.5 rounded text-slate-600 truncate">录制与加固</div>
                    <div className="p-1.5 rounded text-slate-600 truncate">夜间收割台</div>
                    <div className="p-1.5 rounded text-slate-600 truncate">资产与账本</div>
                  </div>
                  <div className="col-span-9 space-y-2">
                    <div className="p-1.5 rounded border border-slate-200 text-slate-700">
                      四段式节点：Setup [通过] → Run [通过] → Verify [失败] → Teardown [保留现场]
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded border border-slate-200 text-slate-600">
                        SQL 结果表 &amp; 日志原文 &amp; LLM 故障定界
                      </div>
                      <div className="p-2 rounded border border-slate-200 text-slate-600">
                        Run Ledger 账本（Dry-Run 计数熔断 + 一键清理）
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-xs text-slate-500">
                夜间批量跑批脱离双方 UI，由 qa-runner CLI 直接调用同一 qa-core 无头并发执行
              </div>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 bg-white">
            <div className="text-xs font-semibold text-slate-900 mb-2">
              共享内核底座（qa-core · Pure Rust Workspace）
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs text-slate-600">
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                <div className="font-medium text-slate-900">数据库与 AST 护栏</div>
                <div className="mt-1">hepta-dbcli + ogsql-parser + datafusion-sqlparser</div>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                <div className="font-medium text-slate-900">页面 Sidecar</div>
                <div className="mt-1">Playwright 录制/抓包 + Midscene 视觉兜底</div>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                <div className="font-medium text-slate-900">本地存储与账本</div>
                <div className="mt-1">SQLite WAL (assets / runs / run_ledger / drafts)</div>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
                <div className="font-medium text-slate-900">团队云端协同</div>
                <div className="mt-1">OpenDAL 对接 OBS（脱敏打包 + 三方冲突检查）</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
