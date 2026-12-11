import { useState } from 'react';
import { Check, Code2, Radio, Save, Square } from 'lucide-react';
import type {
  QaServiceBundle,
  RecordedAnchorCandidate,
  RecordingSessionResult,
} from '../services/interfaces/qa.service';

interface RecordHardenViewProps {
  services: QaServiceBundle;
  onFlowSaved: (assetId: string) => void;
}

export function RecordHardenView({ services, onFlowSaved }: RecordHardenViewProps) {
  const [targetUrl, setTargetUrl] = useState('http://10.28.14.99:8080/legacy-erp/index.jsp');
  const [urlFilters, setUrlFilters] = useState('/api/order/*, /api/dict/*');
  const [recordingSessionId, setRecordingSessionId] = useState<string | null>(null);
  const [result, setResult] = useState<RecordingSessionResult | null>(null);
  const [codeViewMode, setCodeViewMode] = useState<'hardened' | 'split'>('split');
  const [flowId, setFlowId] = useState('flow.legacy.order_submit_v2');
  const [flowName, setFlowName] = useState('老系统三层 iframe 下单与动态下拉');
  const [domain, setDomain] = useState('订单交易域');
  const [anchors, setAnchors] = useState<RecordedAnchorCandidate[]>([]);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleStartRecord = async () => {
    setSavedMessage(null);
    setBusy(true);
    const { sessionId } = await services.record.startRecording({
      targetUrl,
      urlFilters: urlFilters.split(',').map((s) => s.trim()).filter(Boolean),
    });
    setRecordingSessionId(sessionId);
    setBusy(false);
  };

  const handleStopAndHarden = async () => {
    if (!recordingSessionId) return;
    setBusy(true);
    const res = await services.record.stopRecordingAndHarden(recordingSessionId);
    setRecordingSessionId(null);
    setResult(res);
    setAnchors(res.anchorCandidates);
    setBusy(false);
  };

  const toggleAnchor = (id: string) => {
    setAnchors((prev) => prev.map((a) => (a.id === id ? { ...a, selected: !a.selected } : a)));
  };

  const handleSaveFlow = async () => {
    if (!result) return;
    setBusy(true);
    const { assetId } = await services.record.saveHardenedFlow({
      flowId,
      name: flowName,
      systemDomain: domain,
      code: result.hardenedFlowTs,
      selectedAnchors: anchors,
    });
    setBusy(false);
    setSavedMessage(`已保存为本地 SQLite 可复用 Flow 资产：${assetId}`);
    onFlowSaved(assetId);
  };

  return (
    <div className="space-y-5">
      {/* 录制控制条 */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              老系统页面录制与 Agent 加固工作台
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              人工点击页面触发 Playwright Sidecar 录制与 HAR/Dialog 旁路抓包，随后由 Agent 剥离随机 ID 并包装为 step() 积木
            </p>
          </div>
          {recordingSessionId ? (
            <button
              type="button"
              onClick={() => void handleStopAndHarden()}
              disabled={busy}
              className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              停止录制并由 Agent 加固
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleStartRecord()}
              disabled={busy}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              拉起 Playwright 开始录制
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-7">
            <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="record-url">
              目标起始页面 URL
            </label>
            <input
              id="record-url"
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full text-xs font-mono px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="record-filter">
              网络锚点拦截规则（逗号分隔）
            </label>
            <input
              id="record-filter"
              type="text"
              value={urlFilters}
              onChange={(e) => setUrlFilters(e.target.value)}
              className="w-full text-xs font-mono px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            />
          </div>
        </div>

        {recordingSessionId && (
          <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center justify-between gap-4">
            <span>
              Playwright 录制器已就绪（会话 <span className="font-mono">{recordingSessionId}</span>）：请模拟在嵌套 iframe 中点击动态下拉并提交表单，随后点击右侧“停止录制并由 Agent 加固”。
            </span>
          </div>
        )}
      </section>

      {!result ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Code2 className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
          <div className="text-sm font-medium text-slate-800">尚未生成本次录制结果</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            点击上方“拉起 Playwright 开始录制”体验一次从老系统原始动作到 step() 断点包装与网络锚点提取的完整加固流程。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* 左 7 列：录制步骤与代码 Diff 对照 */}
          <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                原始录制 vs Agent 加固脚本对照
              </h3>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setCodeViewMode('split')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    codeViewMode === 'split' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  双栏对照
                </button>
                <button
                  type="button"
                  onClick={() => setCodeViewMode('hardened')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    codeViewMode === 'hardened' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  仅看加固产物
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {result.capturedSteps.map((st, idx) => (
                <div
                  key={st.stepId}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-mono text-slate-500 mr-2">0{idx + 1}.</span>
                    <span className="font-medium text-slate-900">{st.label}</span>
                  </div>
                  <span className="font-mono text-slate-500 truncate max-w-xs">{st.framePath}</span>
                </div>
              ))}
            </div>

            <div className={`grid gap-3 ${codeViewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
              {codeViewMode === 'split' && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-500">原始录制代码（含硬编码与随机 ID）</div>
                  <pre className="text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-600 overflow-x-auto leading-relaxed">
                    {result.rawTs}
                  </pre>
                </div>
              )}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-green-700">
                  Agent 加固后（step 包装 + iframe 穿刺 + AJAX 等待）
                </div>
                <pre className="text-xs font-mono bg-slate-900 border border-slate-800 rounded-lg p-3 text-slate-100 overflow-x-auto leading-relaxed">
                  {result.hardenedFlowTs}
                </pre>
              </div>
            </div>
          </section>

          {/* 右 5 列：参数抽取与锚点绑定 + 保存入库 */}
          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-slate-900">1. 已自动抽取入参占位符</h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                {result.parameterizedInputs.map((p) => (
                  <div key={p.varName} className="p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="text-slate-400 line-through">{p.originalValue}</span>
                      <span className="text-blue-700 font-medium">{`{{${p.varName}}}`}</span>
                    </div>
                    <div className="text-slate-500">{p.description}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                2. 选择需要向后续 Verify 导出的业务锚点
              </h3>
              <div className="space-y-2">
                {anchors.map((a) => (
                  <label
                    key={a.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={a.selected}
                      onChange={() => toggleAnchor(a.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span className="font-medium text-slate-900">{a.name}</span>
                        <span className="text-slate-500">{a.source}</span>
                      </div>
                      <div className="font-mono text-slate-500 truncate">
                        {a.urlOrTarget} · {a.extractExpr}
                      </div>
                      <div className="font-mono text-slate-700">样本：{a.sampleValue}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="flow-id">
                    Flow 资产 ID
                  </label>
                  <input
                    id="flow-id"
                    type="text"
                    value={flowId}
                    onChange={(e) => setFlowId(e.target.value)}
                    className="w-full text-xs font-mono px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="flow-domain">
                    所属业务域
                  </label>
                  <input
                    id="flow-domain"
                    type="text"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="flow-name">
                  资产名称
                </label>
                <input
                  id="flow-name"
                  type="text"
                  value={flowName}
                  onChange={(e) => setFlowName(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg"
                />
              </div>

              {savedMessage && (
                <div className="p-2.5 rounded-lg bg-green-50 border border-green-200 text-xs text-green-800 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{savedMessage}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleSaveFlow()}
                disabled={busy}
                className="w-full px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                保存为 SQLite Flow 积木资产
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
