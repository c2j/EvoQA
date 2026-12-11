import type {
  AssetItem,
  ExploreDraft,
  RemoteCatalogItem,
  RunReport,
  ScenarioOption,
} from '../../interfaces/qa.service';

export const INITIAL_SCENARIOS: ScenarioOption[] = [
  {
    scenarioId: 'scenario.order.vip_expired',
    title: 'VIP 过期边界下单与风控回调全链路',
    domain: '订单交易域',
    lastStatus: 'fail',
    defaultOutcome: 'fail',
  },
  {
    scenarioId: 'scenario.refund.cross_region_audit',
    title: '跨区大额退款审批联动与对账落表',
    domain: '财务清结算',
    lastStatus: 'pass',
    defaultOutcome: 'pass',
  },
  {
    scenarioId: 'scenario.coupon.concurrent_redeem',
    title: '渠道满减券幂等核销与流水一致性',
    domain: '营销中心',
    lastStatus: 'pass',
    defaultOutcome: 'pass',
  },
];

export const INITIAL_RUN_REPORTS: Record<string, RunReport> = {
  'scenario.order.vip_expired': {
    runId: 'QA20261210_0815_9F2A',
    scenarioId: 'scenario.order.vip_expired',
    scenarioTitle: 'VIP 过期边界下单与风控回调全链路',
    mode: 'debug',
    envName: 'test-gauss-01',
    status: 'fail',
    startedAt: '2026-12-10 08:15:02',
    finishedAt: '2026-12-10 08:15:25',
    steps: [
      {
        stage: 'setup',
        stepId: 'fixture_vip_expired',
        title: '受控造数 · 写入 VIP 过期用户与满减券',
        detail: 'hepta-dbcli --allow-write (GaussDB) 插入 t_user、t_user_coupon 并登记 Run Ledger',
        status: 'passed',
        durationMs: 420,
      },
      {
        stage: 'run',
        stepId: 'flow_legacy_submit',
        title: '老系统页面操作 · 穿越 3 层 iframe 提交下单',
        detail: 'Playwright 串联 SSO 登录 + 动态区域下拉框等待 + 截获 order_no / trace_id',
        status: 'passed',
        durationMs: 8240,
      },
      {
        stage: 'verify',
        stepId: 'verify_cross_db_logs',
        title: '跨库与日志表异步核验（轮询 6 次）',
        detail: 'core_order_db.t_order 已落表；risk_log_db.t_risk_callback_log 捕获 ERROR 堆栈',
        status: 'failed',
        durationMs: 14120,
      },
      {
        stage: 'teardown',
        stepId: 'teardown_preserve',
        title: '后置清理 · 策略 Fail 保留现场（3 条账本待清理）',
        detail: '已冻结当前数据库测试现场，使用动态隔离键 QAU_9F2A110C 避免下次碰撞',
        status: 'preserved',
      },
    ],
    capturedAnchors: [
      {
        name: 'order_no',
        source: 'network_json',
        urlOrTarget: 'POST /api/order/create',
        value: 'ORD202612108841',
      },
      {
        name: 'trace_id',
        source: 'network_header',
        urlOrTarget: 'X-Trace-Id',
        value: 'tr-8841-c90e-771b',
      },
      {
        name: 'dialog_hint',
        source: 'dialog_text',
        urlOrTarget: 'window.alert()',
        value: '订单已受理，流水号 ORD202612108841',
      },
    ],
    dbChecks: [
      {
        stepId: 'check_main_order',
        connection: 'core_order_db',
        dialect: 'gaussdb',
        tableName: 't_order',
        sql: "SELECT order_id, order_no, pay_amount, status, third_seq FROM t_order WHERE order_no = 'ORD202612108841';",
        pollAttempts: 2,
        passed: true,
        assertSummary: '实付金额 450.00 校验通过 · 状态流转为 RISK_HOLD',
        rows: [
          {
            order_id: 9048841,
            order_no: 'ORD202612108841',
            pay_amount: '450.00',
            status: 'RISK_HOLD',
            third_seq: 'RK_SEQ_55210',
          },
        ],
      },
      {
        stepId: 'check_risk_callback',
        connection: 'risk_log_db',
        dialect: 'gaussdb',
        tableName: 't_risk_callback_log',
        sql: "SELECT log_id, trace_id, level, err_code, payload FROM t_risk_callback_log WHERE trace_id = 'tr-8841-c90e-771b';",
        pollAttempts: 6,
        passed: false,
        assertSummary: '断言失败：日志表存在 level = ERROR（ERR_STOCK_TIMEOUT）',
        rows: [
          {
            log_id: 310291,
            trace_id: 'tr-8841-c90e-771b',
            level: 'INFO',
            err_code: '0',
            payload: '风控请求已发送至下游 inventory-risk-svc',
          },
          {
            log_id: 310298,
            trace_id: 'tr-8841-c90e-771b',
            level: 'ERROR',
            err_code: 'ERR_STOCK_TIMEOUT',
            payload: '{"msg":"下游库存预占超时(3000ms)","bizSeq":"RK_SEQ_55210","retryable":false}',
          },
        ],
      },
    ],
    logEntries: [
      {
        logId: '310291',
        tableName: 't_risk_callback_log',
        traceId: 'tr-8841-c90e-771b',
        timestamp: '08:15:11.204',
        level: 'INFO',
        errCode: '0',
        payload: 'dispatch risk_check order_no=ORD202612108841 third_seq=RK_SEQ_55210 vip_expired=true',
      },
      {
        logId: '310298',
        tableName: 't_risk_callback_log',
        traceId: 'tr-8841-c90e-771b',
        timestamp: '08:15:14.219',
        level: 'ERROR',
        errCode: 'ERR_STOCK_TIMEOUT',
        payload: 'RpcTimeoutException calling downstream inventory-risk-svc: lockStock timed out after 3000ms (bizSeq=RK_SEQ_55210)',
      },
    ],
    llmOracleConclusion:
      '页面已返回受理弹窗（假成功），主订单库 t_order 实付金额与状态均正确落表，但下游风控库存预占服务在 3000ms 超时未回执。故障点明确位于 Step 3 至下游履约风控系统接口之间，本系统前端与主库校验无误。',
    faultBoundary: '故障定界：下游风控库存服务（inventory-risk-svc）锁库存超时（ERR_STOCK_TIMEOUT）',
    traceZipPath: '~/.evo-qa/artifacts/QA20261210_0815_9F2A/trace.zip',
    ledgerEntries: [
      {
        id: 101,
        runId: 'QA20261210_0815_9F2A',
        phase: 'setup',
        connName: 'core_order_db',
        dialect: 'gaussdb',
        tableName: 't_user',
        pkJson: { user_id: 'QAU_9F2A110C' },
        teardownAct: 'delete',
        teardownSql: "DELETE FROM t_user WHERE user_id = 'QAU_9F2A110C';",
        cleaned: false,
      },
      {
        id: 102,
        runId: 'QA20261210_0815_9F2A',
        phase: 'setup',
        connName: 'core_order_db',
        dialect: 'gaussdb',
        tableName: 't_user_coupon',
        pkJson: { coupon_id: 'QAC_9F2A110C' },
        teardownAct: 'archive',
        teardownSql: "UPDATE t_user_coupon SET status = 'ARCHIVED', is_deleted = 1 WHERE coupon_id = 'QAC_9F2A110C';",
        cleaned: false,
      },
      {
        id: 103,
        runId: 'QA20261210_0815_9F2A',
        phase: 'verify_derived',
        connName: 'core_order_db',
        dialect: 'gaussdb',
        tableName: 't_order',
        pkJson: { order_id: 9048841 },
        teardownAct: 'archive',
        teardownSql: 'UPDATE t_order SET is_deleted = 1 WHERE order_id = 9048841;',
        cleaned: false,
      },
    ],
  },
  'scenario.refund.cross_region_audit': {
    runId: 'QA20261210_0310_7C18',
    scenarioId: 'scenario.refund.cross_region_audit',
    scenarioTitle: '跨区大额退款审批联动与对账落表',
    mode: 'nightly_batch',
    envName: 'test-gauss-01',
    status: 'pass',
    startedAt: '2026-12-10 03:10:00',
    finishedAt: '2026-12-10 03:10:14',
    steps: [
      {
        stage: 'setup',
        stepId: 'fixture_refund_paid',
        title: '受控造数 · 生成已支付跨区订单',
        detail: '写入 t_order_paid (2000.00)，生成隔离键 QAO_7C18B002',
        status: 'passed',
        durationMs: 310,
      },
      {
        stage: 'run',
        stepId: 'flow_refund_apply',
        title: '页面操作 · 提交大额退款与二级审批',
        detail: 'iframe[name="refundMain"] 动态下拉联动 + 提交捕获 refund_no',
        status: 'passed',
        durationMs: 6950,
      },
      {
        stage: 'verify',
        stepId: 'verify_ledger_balance',
        title: '跨库核验 · 退款单与财务分录借贷平衡',
        detail: '3 张业务表与 1 张对账日志表全部通过',
        status: 'passed',
        durationMs: 5400,
      },
      {
        stage: 'teardown',
        stepId: 'teardown_auto',
        title: '后置清理 · Pass 自动归档清理完成',
        detail: '已按 Run Ledger 逆序清理 4 条前置与衍生记录',
        status: 'passed',
        durationMs: 280,
      },
    ],
    capturedAnchors: [
      {
        name: 'refund_no',
        source: 'network_json',
        urlOrTarget: 'POST /api/refund/submit',
        value: 'RF202612104409',
      },
      {
        name: 'trace_id',
        source: 'network_header',
        urlOrTarget: 'X-Trace-Id',
        value: 'tr-4409-a21d-109c',
      },
    ],
    dbChecks: [
      {
        stepId: 'check_refund_order',
        connection: 'finance_db',
        dialect: 'mysql',
        tableName: 't_refund_apply',
        sql: "SELECT refund_id, refund_no, refund_amt, audit_status FROM t_refund_apply WHERE refund_no = 'RF202612104409';",
        pollAttempts: 2,
        passed: true,
        assertSummary: '退款金额 2000.00 与状态 APPROVED 校验通过',
        rows: [
          {
            refund_id: 771022,
            refund_no: 'RF202612104409',
            refund_amt: '2000.00',
            audit_status: 'APPROVED',
          },
        ],
      },
    ],
    logEntries: [
      {
        logId: '882014',
        tableName: 't_accounting_sync_log',
        traceId: 'tr-4409-a21d-109c',
        timestamp: '03:10:12.880',
        level: 'INFO',
        errCode: '0',
        payload: 'accounting voucher posted: debit=2000.00 credit=2000.00 refund_no=RF202612104409',
      },
    ],
    llmOracleConclusion: '跨区退款申请、财务分录落账及异步对账回执均在预期 15s 内达到终态，无异常堆栈与数据偏差。',
    traceZipPath: '~/.evo-qa/artifacts/QA20261210_0310_7C18/trace.zip',
    ledgerEntries: [
      {
        id: 88,
        runId: 'QA20261210_0310_7C18',
        phase: 'setup',
        connName: 'finance_db',
        dialect: 'mysql',
        tableName: 't_order_paid',
        pkJson: { order_id: 'QAO_7C18B002' },
        teardownAct: 'delete',
        teardownSql: "DELETE FROM t_order_paid WHERE order_id = 'QAO_7C18B002';",
        cleaned: true,
        cleanedAt: '2026-12-10 03:10:14',
      },
    ],
  },
  'scenario.coupon.concurrent_redeem': {
    runId: 'QA20261210_0322_4B01',
    scenarioId: 'scenario.coupon.concurrent_redeem',
    scenarioTitle: '渠道满减券幂等核销与流水一致性',
    mode: 'nightly_batch',
    envName: 'test-gauss-01',
    status: 'pass',
    startedAt: '2026-12-10 03:22:01',
    finishedAt: '2026-12-10 03:22:09',
    steps: [
      {
        stage: 'setup',
        stepId: 'fixture_coupon',
        title: '受控造数 · 插入待核销渠道券',
        detail: 'GaussDB 插入测试券 QAC_4B019910',
        status: 'passed',
        durationMs: 210,
      },
      {
        stage: 'run',
        stepId: 'hurl_idempotent',
        title: '接口连击 · Hurl 连续发送两次核销请求',
        detail: '首次返回 200，二次重放返回业务幂等拦截 409',
        status: 'passed',
        durationMs: 1120,
      },
      {
        stage: 'verify',
        stepId: 'verify_single_row',
        title: '核验流水表仅存在 1 条核销记录',
        detail: 'SELECT COUNT(*) == 1 且券状态为 USED',
        status: 'passed',
        durationMs: 950,
      },
      {
        stage: 'teardown',
        stepId: 'teardown_auto',
        title: '后置清理 · 归档测试流水并清理主券',
        detail: '2 条 Run Ledger 记录已处理',
        status: 'passed',
        durationMs: 190,
      },
    ],
    capturedAnchors: [
      {
        name: 'redeem_seq',
        source: 'network_json',
        urlOrTarget: 'POST /api/coupon/redeem',
        value: 'RDM202612100091',
      },
    ],
    dbChecks: [
      {
        stepId: 'check_redeem_log',
        connection: 'mkt_db',
        dialect: 'gaussdb',
        tableName: 't_coupon_redeem_flow',
        sql: "SELECT flow_id, coupon_id, redeem_seq FROM t_coupon_redeem_flow WHERE coupon_id = 'QAC_4B019910';",
        pollAttempts: 1,
        passed: true,
        assertSummary: '幂等校验通过：重复请求未生成两条核销流水',
        rows: [
          {
            flow_id: 50192,
            coupon_id: 'QAC_4B019910',
            redeem_seq: 'RDM202612100091',
          },
        ],
      },
    ],
    logEntries: [],
    llmOracleConclusion: '并发重放情况下数据库唯一约束与业务幂等锁均正常生效。',
    ledgerEntries: [],
  },
};

export const RAW_RECORDED_TS = `// 原始 Playwright 录制输出（含易碎随机 ID 与硬编码参数）
await page.goto('http://10.28.14.99:8080/legacy-erp/index.jsp');
await page.frameLocator('#mainFrame').frameLocator('#ext-gen-1042')
  .locator('#userPhone').fill('13800138000');
await page.frameLocator('#mainFrame').frameLocator('#ext-gen-1042')
  .locator('.x-combo-trigger').click();
await page.locator('div.x-combo-list-item:has-text("华东大区")').click();
await page.frameLocator('#mainFrame').frameLocator('#ext-gen-1042')
  .locator('#submitBtn').click();`;

export const HARDENED_FLOW_TS = `// EvoQA Agent 加固版本（step() 断点包装 + 动态 iframe + 联动等待 + 锚点绑定）
export default async function ({ page, step, inputs }: FlowCtx) {
  await step('open_and_login_legacy', async () => {
    await page.goto(\`\${inputs.baseUrl}/legacy-erp/index.jsp\`);
    const workFrame = page
      .frameLocator('iframe[name="mainFrame"]')
      .frameLocator('iframe[src*="orderApply"]');
    await workFrame.getByLabel('客户手机号').fill(inputs.phone);
    await workFrame.getByLabel('客户手机号').press('Tab'); // 触发老式 onblur 校验
  });

  await step('select_region_cascade', async () => {
    const workFrame = page
      .frameLocator('iframe[name="mainFrame"]')
      .frameLocator('iframe[src*="orderApply"]');
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/dict/regions') && r.status() === 200),
      workFrame.locator('[data-field="region"] .x-combo-trigger').click(),
    ]);
    // 跨层挂在顶层 body 的浮动下拉，若定位超时自动单步切 Midscene 视觉点击
    await page.locator('.x-combo-list:visible').getByText(inputs.regionName).click();
  });

  await step('submit_and_capture_anchor', async () => {
    const workFrame = page
      .frameLocator('iframe[name="mainFrame"]')
      .frameLocator('iframe[src*="orderApply"]');
    await workFrame.getByRole('button', { name: '提交订单' }).click();
  });
}`;

export const INITIAL_DRAFTS: ExploreDraft[] = [
  {
    draftId: 'draft_20261210_01',
    title: '跨区变更审批单提交与状态流转',
    targetMenu: '系统管理 / 变更工单 / 跨区变更申请',
    seedAssetId: 'flow.legacy.order_submit',
    noveltyScore: 0.89,
    reproPasses: 2,
    signalType: 'new_table_write',
    signalSummary: '覆盖未纳入回归的新菜单接口 /api/change/apply，自动关联 2 张业务表写入',
    createdAt: '2026-12-10 02:14:30',
    reviewStatus: 'pending',
    filmstrip: [
      {
        stepNo: 1,
        title: '进入跨区变更菜单',
        frameHint: 'iframe[name="navFrame"]',
        highlightNote: '从主菜单树横向迁移点击“跨区变更申请”',
        uiKind: 'menu',
      },
      {
        stepNo: 2,
        title: '动态级联选择归属大区',
        frameHint: 'top.document.body (.x-combo-list)',
        endpointHit: 'GET /api/dict/regions -> 200',
        highlightNote: 'Midscene 视觉定位顶层浮层并回填确定性选择器',
        uiKind: 'dropdown',
      },
      {
        stepNo: 3,
        title: '填写变更摘要并提交',
        frameHint: 'iframe[src*="changeApply"]',
        endpointHit: 'POST /api/change/apply -> 200',
        highlightNote: '自动注入隔离前缀 QA_EXP_0214，拦截返回值 applyNo',
        uiKind: 'form',
      },
      {
        stepNo: 4,
        title: '脱 AI 连续重放验证 2/2 通过',
        frameHint: 'Headless Playwright',
        highlightNote: 'ogsql-parser 解析 Mapper 反推出 t_change_apply 核验点',
        uiKind: 'result',
      },
    ],
    distilledTs: `export default async function ({ page, step, inputs }: FlowCtx) {
  await step('navigate_change_apply', async () => {
    await page.frameLocator('iframe[name="navFrame"]').getByText('跨区变更申请').click();
  });
  await step('fill_and_submit_change', async () => {
    const f = page.frameLocator('iframe[src*="changeApply"]');
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/dict/regions')),
      f.getByLabel('归属大区').click(),
    ]);
    await page.locator('.x-combo-list:visible').getByText('华东大区').click();
    await f.getByLabel('变更标题').fill(\`QA_EXP_\${inputs.runId}\`);
    await f.getByRole('button', { name: '提交审批' }).click();
  });
}`,
    inferredVerifyYaml: `verify:
  - step: verify_change_apply_row
    connection: core_order_db
    sql: "SELECT apply_no, status, region_code FROM t_change_apply WHERE apply_no = :apply_no;"
    asserts:
      - expr: "rows[0].status == 'WAIT_AUDIT'"`,
    touchedTables: [
      { connName: 'core_order_db', tableName: 't_change_apply', op: 'INSERT', source: 'ogsql-parser 解析 ChangeMapper.xml' },
      { connName: 'risk_log_db', tableName: 't_audit_flow_log', op: 'INSERT', source: 'hepta-dbcli delta-diff 夜间增量捕获' },
    ],
    detectedErrors: [],
  },
  {
    draftId: 'draft_20261210_02',
    title: '退货申请单备注为空边界校验异常',
    targetMenu: '售后中心 / 退货申请单',
    seedAssetId: 'flow.legacy.order_submit',
    noveltyScore: 0.94,
    reproPasses: 2,
    signalType: 'detected_error',
    signalSummary: '触发后端 HTTP 500 NullPointerException（未校验空备注直传下层服务）',
    createdAt: '2026-12-10 02:48:11',
    reviewStatus: 'pending',
    filmstrip: [
      {
        stepNo: 1,
        title: '进入退货申请单',
        frameHint: 'iframe[name="mainFrame"]',
        highlightNote: '定位售后退货页面',
        uiKind: 'menu',
      },
      {
        stepNo: 2,
        title: '选择退货类型触发联动',
        frameHint: 'iframe[src*="returnApply"]',
        endpointHit: 'GET /api/return/reasons -> 200',
        highlightNote: '选择“质量问题退货”',
        uiKind: 'dropdown',
      },
      {
        stepNo: 3,
        title: '清空备注直接提交（边界变异）',
        frameHint: 'iframe[src*="returnApply"]',
        endpointHit: 'POST /api/return/create -> 500',
        highlightNote: '触发 NullPointerException 并弹出未知系统异常',
        uiKind: 'form',
      },
      {
        stepNo: 4,
        title: '连续重放 2 次稳定复现缺陷',
        frameHint: 'Trace & Console 捕获',
        highlightNote: '已保存复现脚本与服务端错误日志片段',
        uiKind: 'result',
      },
    ],
    distilledTs: `export default async function ({ page, step }: FlowCtx) {
  await step('submit_empty_remark_return', async () => {
    const f = page.frameLocator('iframe[src*="returnApply"]');
    await f.getByLabel('退货原因').selectOption('QUALITY_ISSUE');
    await f.getByLabel('退货说明').fill('');
    await f.getByRole('button', { name: '提交退货' }).click();
  });
}`,
    inferredVerifyYaml: `verify:
  - step: verify_no_orphan_error
    connection: core_order_db
    sql: "SELECT count(*) AS cnt FROM t_sys_error_log WHERE api_path = '/api/return/create' AND created_at > NOW() - INTERVAL '5 min';"`,
    touchedTables: [
      { connName: 'core_order_db', tableName: 't_sys_error_log', op: 'INSERT', source: '夜间探索异常捕获' },
    ],
    detectedErrors: ['POST /api/return/create 返回 HTTP 500: java.lang.NullPointerException at ReturnService.java:142'],
  },
];

export const INITIAL_ASSETS: AssetItem[] = [
  {
    assetId: 'scenario.order.vip_expired',
    kind: 'scenario',
    name: 'VIP 过期边界下单与风控回调全链路',
    systemDomain: '订单交易域',
    description: '覆盖 VIP 过期优惠券防误享、跨 3 层 iframe 提交与下游风控日志表判读。',
    format: 'yaml',
    version: 2,
    baseVersion: 2,
    syncState: 'modified',
    origin: 'obs_downloaded',
    author: 'qa_chen',
    updatedAt: '2026-12-10 08:20:00',
    payloadText: `kind: scenario
id: scenario.order.vip_expired
version: 2
setup:
  - ref: fixture.order.vip_expired_user
run:
  - step: submit_order
    type: flow
    ref: flow.legacy.order_submit
verify:
  - step: check_risk_callback
    connection: risk_log_db
    poll: { enabled: true, interval_ms: 3000, timeout_sec: 30 }
    asserts:
      - expr: "none(rows, r => r.level == 'ERROR')"
teardown:
  on_pass: auto
  on_fail: preserve`,
    dependencies: [
      { assetId: 'fixture.order.vip_expired_user', kind: 'fixture', version: 2, syncState: 'synced' },
      { assetId: 'flow.legacy.order_submit', kind: 'flow', version: 2, syncState: 'synced' },
    ],
  },
  {
    assetId: 'fixture.order.vip_expired_user',
    kind: 'fixture',
    name: 'VIP 过期用户与满减券造数模板',
    systemDomain: '订单交易域',
    description: '含紧凑 8 位隔离键与逻辑归档清理语句，通过 ogsql-parser AST 校验。',
    format: 'yaml',
    version: 2,
    baseVersion: 2,
    syncState: 'synced',
    origin: 'manual',
    author: 'qa_chen',
    updatedAt: '2026-12-09 17:40:00',
    payloadText: `kind: fixture
id: fixture.order.vip_expired_user
dialect: gaussdb
connection: core_order_db
setup_steps:
  - id: insert_user
    table: t_user
    pk_columns: [user_id]
    sql: "INSERT INTO t_user (user_id, phone, vip_expire_at) VALUES (:user_id, :phone, NOW() - INTERVAL '1 day');"
    teardown:
      action: delete
      sql: "DELETE FROM t_user WHERE user_id = :pk_user_id;"`,
    dependencies: [],
  },
  {
    assetId: 'flow.legacy.order_submit',
    kind: 'flow',
    name: '老系统三层 iframe 下单与动态下拉片断',
    systemDomain: '订单交易域',
    description: '已加固 step() 断点包装与 AJAX 字典等待，兼容跨层浮层视觉兜底。',
    format: 'ts',
    version: 2,
    baseVersion: 2,
    syncState: 'synced',
    origin: 'manual',
    author: 'qa_wang',
    updatedAt: '2026-12-09 15:10:00',
    payloadText: HARDENED_FLOW_TS,
    dependencies: [],
  },
  {
    assetId: 'oracle.risk.timeout_rule',
    kind: 'oracle_rule',
    name: '风控日志表异常判读知识规则',
    systemDomain: '风控与履约',
    description: '区分可重试告警与真故障（ERR_STOCK_TIMEOUT / NullPointerException）。',
    format: 'md',
    version: 1,
    baseVersion: 0,
    syncState: 'local_only',
    origin: 'manual',
    author: 'qa_chen',
    updatedAt: '2026-12-10 08:05:00',
    payloadText: `# 风控回调日志判读规则 (t_risk_callback_log)\n\n- \`RETRY_WARN\` 且随后 5 秒内出现 \`CALLBACK_OK\`：视为正常网络抖动，不判失败。\n- 出现 \`ERR_STOCK_TIMEOUT\` 且 \`retryable=false\`：直接定界为下游库存预占超时故障。`,
    dependencies: [],
  },
];

export const INITIAL_REMOTE_CATALOG: RemoteCatalogItem[] = [
  {
    assetId: 'scenario.order.vip_expired',
    kind: 'scenario',
    name: 'VIP 过期边界下单与风控回调全链路',
    systemDomain: '订单交易域',
    latestVersion: 3,
    author: 'qa_wang',
    publishedAt: '2026-12-10 08:25:00',
    changelog: 'qa_wang 刚补充：将异步风控轮询超时从 30s 放宽至 45s，并增加 t_order 实付金额断言',
    depsCount: 2,
    remotePayloadPreview: `kind: scenario
id: scenario.order.vip_expired
version: 3
setup:
  - ref: fixture.order.vip_expired_user
run:
  - step: submit_order
    type: flow
    ref: flow.legacy.order_submit
verify:
  - step: check_risk_callback
    connection: risk_log_db
    poll: { enabled: true, interval_ms: 3000, timeout_sec: 45 }
    asserts:
      - expr: "rows[0].pay_amount == 450.00"
      - expr: "none(rows, r => r.level == 'ERROR')"
teardown:
  on_pass: auto
  on_fail: preserve`,
  },
  {
    assetId: 'scenario.refund.cross_region_audit',
    kind: 'scenario',
    name: '跨区大额退款审批联动与对账落表',
    systemDomain: '财务清结算',
    latestVersion: 4,
    author: 'qa_zhao',
    publishedAt: '2026-12-09 21:00:00',
    changelog: '适配新版财务分录表字段，补充归档模板',
    depsCount: 1,
    remotePayloadPreview: `kind: scenario\nid: scenario.refund.cross_region_audit\nversion: 4`,
  },
];
