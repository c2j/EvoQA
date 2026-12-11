import type {
  AssetItem,
  CleanupPreview,
  ExploreDraft,
  IAssetSyncService,
  IExploreReviewService,
  ILedgerService,
  IRecordService,
  IRunService,
  PublishResult,
  RecordedAnchorCandidate,
  RecordingSessionResult,
  RemoteCatalogItem,
  RunMode,
  RunProgressEvent,
  RunReport,
  ScenarioOption,
  UncleanedRunSummary,
} from '../../interfaces/qa.service';
import {
  HARDENED_FLOW_TS,
  INITIAL_ASSETS,
  INITIAL_DRAFTS,
  INITIAL_REMOTE_CATALOG,
  INITIAL_RUN_REPORTS,
  INITIAL_SCENARIOS,
  RAW_RECORDED_TS,
} from './mockData';

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

class MockStateStore {
  scenarios: ScenarioOption[] = deepClone(INITIAL_SCENARIOS);
  reports: Record<string, RunReport> = deepClone(INITIAL_RUN_REPORTS);
  reportsByRunId: Record<string, RunReport> = {};
  drafts: ExploreDraft[] = deepClone(INITIAL_DRAFTS);
  assets: AssetItem[] = deepClone(INITIAL_ASSETS);
  remoteCatalog: RemoteCatalogItem[] = deepClone(INITIAL_REMOTE_CATALOG);
  activeSessions = new Map<string, { paused: boolean; aborted: boolean; resumeAction?: 'continue' | 'abort' }>();
  listeners = new Map<string, Set<(ev: RunProgressEvent) => void>>();

  constructor() {
    for (const r of Object.values(this.reports)) {
      this.reportsByRunId[r.runId] = r;
    }
  }

  emit(runId: string, ev: RunProgressEvent) {
    const set = this.listeners.get(runId);
    if (set) {
      set.forEach((cb) => cb(ev));
    }
  }
}

const store = new MockStateStore();

const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

const mockRunService: IRunService = {
  async listScenarios() {
    return deepClone(store.scenarios);
  },

  async getLatestReport(scenarioId) {
    const r = store.reports[scenarioId];
    if (!r) throw new Error(`未找到场景 ${scenarioId} 的运行记录`);
    return deepClone(r);
  },

  async getRunReport(runId) {
    const r = store.reportsByRunId[runId];
    if (!r) throw new Error(`未找到 runId=${runId}`);
    return deepClone(r);
  },

  async startScenario({ scenarioId, envName, mode, pauseBeforeVerify }) {
    const base = store.reports[scenarioId];
    if (!base) throw new Error(`未知场景 ${scenarioId}`);
    const runId = `QA20261210_${Math.random().toString(16).slice(2, 6).toUpperCase()}`;
    const shortTag = runId.slice(-4);
    const shouldFail = base.scenarioId === 'scenario.order.vip_expired';

    const newReport: RunReport = {
      ...deepClone(base),
      runId,
      mode,
      envName,
      status: 'running',
      startedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      finishedAt: undefined,
      steps: base.steps.map((s) => ({ ...s, status: 'pending', durationMs: undefined })),
      ledgerEntries: base.ledgerEntries.map((l, idx) => ({
        ...l,
        id: Date.now() + idx,
        runId,
        cleaned: false,
        cleanedAt: undefined,
        pkJson:
          l.tableName === 't_user'
            ? { user_id: `QAU_${shortTag}110C` }
            : l.tableName === 't_user_coupon'
              ? { coupon_id: `QAC_${shortTag}110C` }
              : l.pkJson,
      })),
    };

    store.reports[scenarioId] = newReport;
    store.reportsByRunId[runId] = newReport;
    store.activeSessions.set(runId, { paused: false, aborted: false });

    void (async () => {
      const session = store.activeSessions.get(runId)!;
      const emitStep = (idx: number, status: RunProgressEvent['status'], msg: string, durationMs?: number) => {
        newReport.steps[idx].status = status;
        if (durationMs !== undefined) newReport.steps[idx].durationMs = durationMs;
        store.emit(runId, {
          runId,
          stage: newReport.steps[idx].stage,
          stepId: newReport.steps[idx].stepId,
          status,
          message: msg,
          durationMs,
          timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        });
      };

      // Stage 1: Setup
      emitStep(0, 'running', '正在校验 AST 模板并通过 hepta-dbcli --allow-write 写入前置数据...');
      await wait(550);
      if (session.aborted) return;
      emitStep(0, 'passed', 'Setup 完成：已写入前置表并登记 Run Ledger', 380);

      // Stage 2: Run
      emitStep(
        1,
        'running',
        mode === 'debug'
          ? '有头 Playwright 启动：穿越 3 层 iframe 并绑定下拉 AJAX 响应...'
          : '无头批跑引擎启动：正在执行固化 Flow 与锚点抓取...'
      );
      await wait(700);
      if (session.aborted) return;

      if (pauseBeforeVerify && mode === 'debug') {
        session.paused = true;
        newReport.status = 'paused';
        emitStep(1, 'paused_for_takeover', '命中调试断点：已暂停等待人工接管或确认继续');
        while (session.paused && !session.aborted) {
          await wait(120);
        }
        if (session.aborted) {
          newReport.status = 'aborted';
          emitStep(1, 'failed', '测试人员已手动终止本次调试运行');
          return;
        }
        newReport.status = 'running';
      }

      emitStep(1, 'passed', '页面链路执行通过，已截获 order_no 与 trace_id', 7920);

      // Stage 3: Verify
      emitStep(2, 'running', 'hepta-dbcli MCP 只读模式正在异步轮询业务表与日志表...');
      await wait(900);
      if (session.aborted) return;

      if (shouldFail) {
        emitStep(2, 'failed', 'Verify 检出日志表 t_risk_callback_log 存在 ERR_STOCK_TIMEOUT', 12400);
        newReport.status = 'fail';
        newReport.finishedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
        emitStep(3, 'preserved', '策略 Fail 保留现场：Run Ledger 已冻结，可按需一键清理');
      } else {
        emitStep(2, 'passed', 'Verify 全部库表断言与 LLM 日志语义判读通过', 4100);
        emitStep(3, 'running', 'Teardown 正在按 Run Ledger 逆序清理/归档...');
        await wait(450);
        newReport.ledgerEntries.forEach((e) => {
          e.cleaned = true;
          e.cleanedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
        });
        emitStep(3, 'passed', 'Teardown 自动归档清理完成，测试库无残留', 240);
        newReport.status = 'pass';
        newReport.finishedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
      }
    })();

    return { runId };
  },

  async resumePausedRun(runId, action) {
    const s = store.activeSessions.get(runId);
    if (!s) return;
    if (action === 'abort') s.aborted = true;
    s.paused = false;
  },

  subscribeRunProgress(runId, onEvent) {
    if (!store.listeners.has(runId)) {
      store.listeners.set(runId, new Set());
    }
    store.listeners.get(runId)!.add(onEvent);
    return () => {
      store.listeners.get(runId)?.delete(onEvent);
    };
  },
};

const mockLedgerService: ILedgerService = {
  async listUncleanedRuns() {
    const results: UncleanedRunSummary[] = [];
    for (const r of Object.values(store.reportsByRunId)) {
      const pending = r.ledgerEntries.filter((e) => !e.cleaned);
      if (pending.length > 0) {
        results.push({
          runId: r.runId,
          scenarioId: r.scenarioId,
          scenarioTitle: r.scenarioTitle,
          envName: r.envName,
          status: r.status,
          uncleanedCount: pending.length,
          createdAt: r.startedAt,
          entries: deepClone(r.ledgerEntries),
        });
      }
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async previewCleanup(runId) {
    const r = store.reportsByRunId[runId];
    if (!r) throw new Error(`未找到 runId=${runId}`);
    const uncleaned = r.ledgerEntries.filter((e) => !e.cleaned).slice().reverse();
    const maxThreshold = 2; // 演示当残留 >= 3 条时触发影响行数确认熔断门禁
    const preview: CleanupPreview = {
      runId,
      totalAffectedRows: uncleaned.length,
      maxThreshold,
      requiresConfirmation: uncleaned.length > maxThreshold,
      sqlPreviews: uncleaned.map((e) => e.teardownSql),
    };
    return preview;
  },

  async executeCleanup(runId, confirmedByUser) {
    const r = store.reportsByRunId[runId];
    if (!r) throw new Error(`未找到 runId=${runId}`);
    const uncleaned = r.ledgerEntries.filter((e) => !e.cleaned);
    if (uncleaned.length > 2 && !confirmedByUser) {
      throw new Error('影响行数超过预设保护阈值，请人工复核 SQL 预览后确认清理');
    }
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    uncleaned.forEach((e) => {
      e.cleaned = true;
      e.cleanedAt = now;
    });
    const tdStep = r.steps.find((s) => s.stage === 'teardown');
    if (tdStep) {
      tdStep.status = 'passed';
      tdStep.title = `后置清理 · 已人工一键清理 ${uncleaned.length} 条残留`;
      tdStep.detail = '已通过 SqlAstGuard 预检并由 hepta-dbcli --allow-write 逆序执行完毕';
    }
    return { cleanedCount: uncleaned.length };
  },
};

const mockRecordService: IRecordService = {
  async startRecording({ targetUrl }) {
    return { sessionId: `rec_${Date.now()}`, targetUrl } as { sessionId: string };
  },

  async stopRecordingAndHarden(sessionId): Promise<RecordingSessionResult> {
    await wait(350);
    return {
      sessionId,
      targetUrl: 'http://10.28.14.99:8080/legacy-erp/index.jsp',
      capturedSteps: [
        {
          stepId: 'open_and_login_legacy',
          label: '进入嵌套 iframe 并填写客户手机号（触发 onblur）',
          framePath: 'iframe[name="mainFrame"] > iframe[src*="orderApply"]',
          actionType: 'cascade_input',
        },
        {
          stepId: 'select_region_cascade',
          label: '点击所属区域动态下拉（绑定字典接口并兼容顶层浮层）',
          framePath: 'top.document.body (.x-combo-list)',
          actionType: 'ajax_dropdown',
          ajaxEndpoint: 'GET /api/dict/regions -> 200',
        },
        {
          stepId: 'submit_and_capture_anchor',
          label: '点击提交订单并捕获网络返回值与弹窗单号',
          framePath: 'iframe[src*="orderApply"]',
          actionType: 'dialog_capture',
          ajaxEndpoint: 'POST /api/order/create -> 200',
        },
      ],
      rawTs: RAW_RECORDED_TS,
      hardenedFlowTs: HARDENED_FLOW_TS,
      parameterizedInputs: [
        { originalValue: '13800138000', varName: 'inputs.phone', description: '对接 Setup 造数生成的隔离手机号' },
        { originalValue: '华东大区', varName: 'inputs.regionName', description: '动态下拉选项文本参数化' },
        { originalValue: 'http://10.28.14.99:8080', varName: 'inputs.baseUrl', description: '剥离本地内网测试地址' },
      ],
      anchorCandidates: [
        {
          id: 'anc_1',
          name: 'order_no',
          source: 'network_json',
          urlOrTarget: 'POST /api/order/create',
          extractExpr: '$.data.orderNo',
          sampleValue: 'ORD202612109012',
          selected: true,
        },
        {
          id: 'anc_2',
          name: 'trace_id',
          source: 'network_header',
          urlOrTarget: 'POST /api/order/create (Header)',
          extractExpr: 'X-Trace-Id',
          sampleValue: 'tr-9012-ef8a-3019',
          selected: true,
        },
        {
          id: 'anc_3',
          name: 'alert_msg',
          source: 'dialog_text',
          urlOrTarget: 'window.alert()',
          extractExpr: 'ORD\\d+',
          sampleValue: '订单已受理，流水号 ORD202612109012',
          selected: false,
        },
      ],
    };
  },

  async saveHardenedFlow({ flowId, name, systemDomain, code, selectedAnchors }) {
    const cleanId = flowId.startsWith('flow.') ? flowId : `flow.${flowId}`;
    const anchorComments = selectedAnchors
      .filter((a) => a.selected)
      .map((a) => `// @anchor ${a.name} <- ${a.source} (${a.extractExpr})`)
      .join('\n');
    const finalPayload = anchorComments ? `${anchorComments}\n${code}` : code;
    const item: AssetItem = {
      assetId: cleanId,
      kind: 'flow',
      name,
      systemDomain,
      description: '由老系统页面录制并经 Agent 参数化加固沉淀',
      format: 'ts',
      version: 1,
      baseVersion: 0,
      syncState: 'local_only',
      origin: 'manual',
      author: 'qa_chen',
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      payloadText: finalPayload,
      dependencies: [],
    };
    const existingIdx = store.assets.findIndex((a) => a.assetId === cleanId);
    if (existingIdx >= 0) {
      store.assets[existingIdx] = { ...item, version: store.assets[existingIdx].version + 1 };
    } else {
      store.assets.unshift(item);
    }
    return { assetId: cleanId };
  },
};

const mockExploreService: IExploreReviewService = {
  async listDrafts(statusFilter = 'all') {
    const list =
      statusFilter === 'all'
        ? store.drafts
        : store.drafts.filter((d) => d.reviewStatus === statusFilter);
    return deepClone(list);
  },

  async triggerMockNightExplore() {
    await wait(450);
    const id = `draft_20261210_${String(store.drafts.length + 1).padStart(2, '0')}`;
    const draft: ExploreDraft = {
      draftId: id,
      title: '渠道结算单对账导出与分表校验',
      targetMenu: '结算中心 / 渠道结算单',
      seedAssetId: 'flow.legacy.order_submit',
      noveltyScore: 0.84,
      reproPasses: 2,
      signalType: 'new_branch',
      signalSummary: '横向迁移命中未覆盖分支（按状态筛选后导出对账流水），脱 AI 重放 2/2 通过',
      createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      reviewStatus: 'pending',
      filmstrip: [
        {
          stepNo: 1,
          title: '打开渠道结算单',
          frameHint: 'iframe[name="navFrame"]',
          highlightNote: '由标杆母本迁移导航至结算菜单',
          uiKind: 'menu',
        },
        {
          stepNo: 2,
          title: '选择结算状态下拉',
          frameHint: 'iframe[src*="settleList"]',
          endpointHit: 'GET /api/dict/settleStatus -> 200',
          highlightNote: '绑定异步字典列表返回',
          uiKind: 'dropdown',
        },
        {
          stepNo: 3,
          title: '触发查询并核对响应行',
          frameHint: 'iframe[src*="settleList"]',
          endpointHit: 'POST /api/settle/query -> 200',
          highlightNote: '捕获 settleBatchNo',
          uiKind: 'form',
        },
        {
          stepNo: 4,
          title: '2/2 稳定重放通过',
          frameHint: 'Headless Playwright',
          highlightNote: '已过滤高危删除按钮，无脏数据残留',
          uiKind: 'result',
        },
      ],
      distilledTs: `export default async function ({ page, step }: FlowCtx) {
  await step('query_channel_settlement', async () => {
    const f = page.frameLocator('iframe[src*="settleList"]');
    await f.getByLabel('结算状态').selectOption('SETTLED');
    await f.getByRole('button', { name: '查询' }).click();
  });
}`,
      inferredVerifyYaml: `verify:
  - step: verify_settle_batch
    connection: finance_db
    sql: "SELECT batch_no, settle_amt, status FROM t_channel_settle WHERE batch_no = :settleBatchNo;"`,
      touchedTables: [
        { connName: 'finance_db', tableName: 't_channel_settle', op: 'INSERT', source: 'ogsql-parser 解析 SettleMapper.xml' },
      ],
      detectedErrors: [],
    };
    store.drafts.unshift(draft);
    return deepClone(draft);
  },

  async promoteDraft(draftId, refinementPrompt) {
    const d = store.drafts.find((x) => x.draftId === draftId);
    if (!d) throw new Error('未找到草稿');
    d.reviewStatus = 'promoted';

    const flowId = `flow.harvest.${draftId}`;
    const scenarioId = `scenario.harvest.${draftId}`;

    const refinedVerify = refinementPrompt?.trim()
      ? `${d.inferredVerifyYaml}\n# 人工微调指令已应用: ${refinementPrompt.trim()}`
      : d.inferredVerifyYaml;

    store.assets.unshift(
      {
        assetId: scenarioId,
        kind: 'scenario',
        name: `[收割入库] ${d.title}`,
        systemDomain: d.targetMenu.split('/')[0].trim(),
        description: `由夜间探索 ${d.draftId} 蒸馏提纯并人工批准入库（重放 ${d.reproPasses}/2 通过）`,
        format: 'yaml',
        version: 1,
        baseVersion: 0,
        syncState: 'local_only',
        origin: 'night_explore',
        author: 'qa_chen',
        updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
        payloadText: `kind: scenario\nid: ${scenarioId}\nrun:\n  - step: main\n    type: flow\n    ref: ${flowId}\n${refinedVerify}`,
        dependencies: [{ assetId: flowId, kind: 'flow', version: 1, syncState: 'local_only' }],
      },
      {
        assetId: flowId,
        kind: 'flow',
        name: `[片段] ${d.title}`,
        systemDomain: d.targetMenu.split('/')[0].trim(),
        description: `从探索草稿 ${d.draftId} 提纯的确定性 Playwright 脚本`,
        format: 'ts',
        version: 1,
        baseVersion: 0,
        syncState: 'local_only',
        origin: 'night_explore',
        author: 'qa_chen',
        updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
        payloadText: d.distilledTs,
        dependencies: [],
      }
    );

    return { createdAssetId: scenarioId };
  },

  async rejectDraft(draftId, reason) {
    const d = store.drafts.find((x) => x.draftId === draftId);
    if (!d) throw new Error('未找到草稿');
    d.reviewStatus = 'rejected';
    d.rejectReason = reason || '重复路径/无需纳入回归';
  },
};

const mockAssetService: IAssetSyncService = {
  async listLocalAssets() {
    return deepClone(store.assets);
  },

  async listRemoteCatalog() {
    return deepClone(store.remoteCatalog);
  },

  async updateLocalAssetPayload(assetId, payloadText) {
    const a = store.assets.find((x) => x.assetId === assetId);
    if (!a) throw new Error(`未找到资产 ${assetId}`);
    a.payloadText = payloadText;
    if (a.syncState === 'synced') a.syncState = 'modified';
    a.updatedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    return deepClone(a);
  },

  async publishToObs(assetId, changelog, forceOverwriteAfterMerge = false): Promise<PublishResult> {
    await wait(300);
    const a = store.assets.find((x) => x.assetId === assetId);
    if (!a) throw new Error(`未找到资产 ${assetId}`);

    // 1. 脱敏体检门禁
    const issues: string[] = [];
    if (/http:\/\/10\.\d+\.\d+\.\d+/.test(a.payloadText)) {
      issues.push('检测到硬编码内网 IP（http://10.x.x.x），请先替换为 {{env.baseUrl}}');
    }
    if (/password\s*[:=]\s*['"][^'"]+['"]/i.test(a.payloadText)) {
      issues.push('检测到疑似明文密码字段，请托管至 OS Keychain');
    }
    if (issues.length > 0) {
      return { status: 'sanitization_blocked', sanitizationIssues: issues };
    }

    // 2. 三方冲突检测
    const remote = store.remoteCatalog.find((r) => r.assetId === assetId);
    if (remote && a.baseVersion > 0 && a.baseVersion < remote.latestVersion && !forceOverwriteAfterMerge) {
      a.syncState = 'conflict';
      return {
        status: 'conflict',
        remoteVersion: remote.latestVersion,
        remoteAuthor: remote.author,
        remoteChangelog: remote.changelog,
        remotePayload: remote.remotePayloadPreview,
      };
    }

    const nextVer = remote ? remote.latestVersion + 1 : a.version;
    a.version = nextVer;
    a.baseVersion = nextVer;
    a.syncState = 'synced';
    a.updatedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');

    if (remote) {
      remote.latestVersion = nextVer;
      remote.author = a.author;
      remote.publishedAt = a.updatedAt;
      remote.changelog = changelog || '更新完善资产内容';
      remote.remotePayloadPreview = a.payloadText;
    } else {
      store.remoteCatalog.unshift({
        assetId: a.assetId,
        kind: a.kind,
        name: a.name,
        systemDomain: a.systemDomain,
        latestVersion: nextVer,
        author: a.author,
        publishedAt: a.updatedAt,
        changelog: changelog || '首次提炼上传至团队 OBS 资产库',
        depsCount: a.dependencies.length,
        remotePayloadPreview: a.payloadText,
      });
    }

    return { status: 'published', publishedVersion: nextVer };
  },

  async pullFromObs(assetId) {
    await wait(250);
    const remote = store.remoteCatalog.find((r) => r.assetId === assetId);
    if (!remote) throw new Error(`OBS 中未找到 ${assetId}`);
    const existing = store.assets.find((a) => a.assetId === assetId);
    if (existing) {
      existing.payloadText = remote.remotePayloadPreview;
      existing.version = remote.latestVersion;
      existing.baseVersion = remote.latestVersion;
      existing.syncState = 'synced';
      existing.updatedAt = remote.publishedAt;
    } else {
      store.assets.unshift({
        assetId: remote.assetId,
        kind: remote.kind,
        name: remote.name,
        systemDomain: remote.systemDomain,
        description: remote.changelog,
        format: remote.kind === 'flow' ? 'ts' : 'yaml',
        version: remote.latestVersion,
        baseVersion: remote.latestVersion,
        syncState: 'synced',
        origin: 'obs_downloaded',
        author: remote.author,
        updatedAt: remote.publishedAt,
        payloadText: remote.remotePayloadPreview,
        dependencies: [],
      });
    }
    return { pulledDeps: existing ? existing.dependencies.map((d) => d.assetId) : [] };
  },

  async exportGerritPreview(assetId) {
    const a = store.assets.find((x) => x.assetId === assetId);
    if (!a) throw new Error(`未找到 ${assetId}`);
    const dir = a.kind === 'flow' ? 'flows' : a.kind === 'fixture' ? 'fixtures' : a.kind === 'oracle_rule' ? 'wiki' : 'scenarios';
    const files = [{ path: `${dir}/${a.assetId}.${a.format}`, content: a.payloadText }];
    for (const dep of a.dependencies) {
      const child = store.assets.find((x) => x.assetId === dep.assetId);
      if (child) {
        const cdir = child.kind === 'flow' ? 'flows' : 'fixtures';
        files.push({ path: `${cdir}/${child.assetId}.${child.format}`, content: child.payloadText });
      }
    }
    return { files };
  },
};

export const mockQaServiceBundle: {
  runtimeKind: 'mock';
  run: IRunService;
  ledger: ILedgerService;
  record: IRecordService;
  explore: IExploreReviewService;
  assets: IAssetSyncService;
} = {
  runtimeKind: 'mock',
  run: mockRunService,
  ledger: mockLedgerService,
  record: mockRecordService,
  explore: mockExploreService,
  assets: mockAssetService,
};
