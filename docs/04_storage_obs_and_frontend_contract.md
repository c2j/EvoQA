# 存储模型、OBS 云端协同与前端服务契约

> **文档定位**：定义本地 SQLite (WAL) 数据结构、面向华为云 OBS / S3 的团队资产包同步与防冲突合并机制（含未来 Gerrit 导出兼容），以及前端 React 遵循 `Desktop-Server_Architecture` 的 Service 接口契约。

---

## 1. 本地存储（SQLite WAL）完整 Schema 设计

本地数据库文件位于 `~/.evo-qa/data/evoqa.db`，开启 `PRAGMA journal_mode = WAL;` 与 `PRAGMA foreign_keys = ON;`，保证夜间并发 Worker 与桌面端同时读写不锁库。

### 1.1 资产同步表组（未来可导出同步至 OBS 或 Gerrit）

```sql
-- 1. 团队可共享测试资产主表（仅存文本资产源码与元信息，不存本地密钥/大文件）
CREATE TABLE assets (
    asset_id      TEXT PRIMARY KEY,              -- 稳定逻辑ID，如 'scenario.order.vip_expired'
    kind          TEXT NOT NULL CHECK (kind IN ('fixture', 'flow', 'scenario', 'oracle_rule', 'wiki')),
    name          TEXT NOT NULL,
    system_domain TEXT NOT NULL DEFAULT 'default',
    description   TEXT NOT NULL DEFAULT '',
    format        TEXT NOT NULL CHECK (format IN ('yaml', 'ts', 'sql', 'md')),
    payload_text  TEXT NOT NULL,                 -- 完整可读纯文本内容（YAML / TS / Markdown）
    content_hash  TEXT NOT NULL,                 -- payload_text 的 SHA-256
    version       INTEGER NOT NULL DEFAULT 1,    -- 本地版本号
    base_version  INTEGER NOT NULL DEFAULT 0,    -- 从 OBS 拉取时的远端基准版本（0 表示本地新建）
    base_hash     TEXT,                          -- 拉取时的远端 SHA-256（三方合并基准）
    sync_state    TEXT NOT NULL CHECK (sync_state IN ('local_only', 'synced', 'modified', 'conflict')),
    origin        TEXT NOT NULL CHECK (origin IN ('manual', 'night_explore', 'obs_downloaded')),
    author        TEXT NOT NULL DEFAULT '',
    updated_at    TEXT NOT NULL                  -- ISO-8601 UTC
);

CREATE INDEX idx_assets_kind_domain ON assets(kind, system_domain);
CREATE INDEX idx_assets_sync_state  ON assets(sync_state);

-- 2. 资产依赖图（上传 Scenario 时自动顺藤摸瓜打包所有 Fixture/Flow/Oracle）
CREATE TABLE asset_deps (
    parent_asset_id TEXT NOT NULL REFERENCES assets(asset_id) ON DELETE CASCADE,
    child_asset_id  TEXT NOT NULL REFERENCES assets(asset_id) ON DELETE RESTRICT,
    dep_type        TEXT NOT NULL CHECK (dep_type IN ('setup_fixture', 'run_flow', 'verify_oracle', 'ref_wiki')),
    PRIMARY KEY (parent_asset_id, child_asset_id, dep_type)
);

-- 3. 资产附带的参考资源（如标杆截图/示例JSON，体量受控，同步至 OBS Bundle）
CREATE TABLE asset_refs (
    ref_id        TEXT PRIMARY KEY,
    asset_id      TEXT NOT NULL REFERENCES assets(asset_id) ON DELETE CASCADE,
    rel_path      TEXT NOT NULL,                 -- Bundle 内相对路径，如 'refs/step_03.png'
    sha256        TEXT NOT NULL,
    byte_size     INTEGER NOT NULL
);
```

### 1.2 本地运行态与探索草稿表组（严格保留在本地，绝不上云）

```sql
-- 4. 执行历史记录表（单调 & 夜间批跑）
CREATE TABLE runs (
    run_id        TEXT PRIMARY KEY,              -- 例如 'QA20261210_0842_A1F3'
    scenario_id   TEXT NOT NULL,
    scenario_ver  INTEGER NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('debug', 'nightly_batch', 'explore_verify')),
    status        TEXT NOT NULL CHECK (status IN ('running', 'paused', 'pass', 'fail', 'aborted')),
    env_name      TEXT NOT NULL,
    context_json  TEXT NOT NULL DEFAULT '{}',    -- 捕获的 order_no / trace_id 等上下文快照
    report_json   TEXT NOT NULL DEFAULT '{}',    -- 四段式各节点耗时、SQL快照、LLM定界结论
    artifact_dir  TEXT NOT NULL DEFAULT '',      -- 本地 .qa-artifacts/<run_id> 路径
    obs_evidence_key TEXT,                       -- [按需上传] 失败提单后在 OBS 生成的证据包 Key
    started_at    TEXT NOT NULL,
    finished_at   TEXT
);

CREATE INDEX idx_runs_scenario_time ON runs(scenario_id, started_at DESC);

-- 5. Run Ledger 数据血缘清理账本（防止主键/唯一键冲突的核心）
CREATE TABLE run_ledger (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id        TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
    phase         TEXT NOT NULL CHECK (phase IN ('setup', 'verify_derived')),
    conn_name     TEXT NOT NULL,                 -- hepta-dbcli 逻辑连接名
    dialect       TEXT NOT NULL,
    table_name    TEXT NOT NULL,
    pk_json       TEXT NOT NULL,                 -- 精确主键键值 JSON，支持联合主键如 '{"order_id":"O1","item_seq":1}'
    teardown_act  TEXT NOT NULL CHECK (teardown_act IN ('delete', 'archive', 'none')),
    teardown_sql  TEXT NOT NULL,                 -- 带精确主键参数的清理模板（如 WHERE order_id=:pk_order_id AND item_seq=:pk_item_seq）
    seq_order     INTEGER NOT NULL,              -- 按 Setup 插入序号，Teardown 时严格逆序执行
    cleaned       INTEGER NOT NULL DEFAULT 0,    -- 0=保留现场/未清理, 1=已清理归档
    cleaned_at    TEXT
);

CREATE INDEX idx_ledger_uncleaned ON run_ledger(run_id, cleaned, seq_order DESC);

-- 6. 夜间探索孵化待审队列（仅批准入库后才脱敏写入 assets）
CREATE TABLE explore_drafts (
    draft_id      TEXT PRIMARY KEY,
    seed_asset_id TEXT,                          -- 若基于母本横向探索，记录母本 ID
    target_menu   TEXT NOT NULL,
    novelty_score REAL NOT NULL,
    repro_passes  INTEGER NOT NULL,              -- 脱 AI 纯脚本重放连续通过次数
    distilled_ts  TEXT NOT NULL,                 -- 提纯后的 Playwright 脚本
    inferred_verify_yaml TEXT NOT NULL DEFAULT '', -- 基于 ogsql-parser/delta-diff 推测的库表Verify草案
    filmstrip_json TEXT NOT NULL DEFAULT '[]',   -- 关键步骤缩略图本地路径列表
    errors_json   TEXT NOT NULL DEFAULT '[]',    -- 探索过程中顺带抓到的疑似 Bug 列表
    review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'promoted', 'rejected')),
    reject_reason TEXT,
    created_at    TEXT NOT NULL
);
```

---

## 2. 云端 OBS 协同设计（基于 `apache/opendal`，`Apache-2.0`）

通过 OpenDAL 的 S3 兼容适配层对接华为云 OBS（或团队内网 MinIO / 阿里云 OSS）。

### 2.1 OBS 桶对象布局（避免全局索引并发踩踏）

```text
obs://<qa-assets-bucket>/
├── packages/
│   └── <asset_id>/
│       ├── meta.json             # 独立资产元数据（当前最新版本、changelog 列表、作者）
│       ├── v1/
│       │   ├── manifest.json     # 依赖树 (deps)、环境变量需求 (required_envs)、SHA256
│       │   └── bundle.tar.gz     # payload_text + asset_refs 标杆截图
│       └── v2/ ...
└── evidence/                     # 独立生命周期规则（如 30 天自动过期），存放按需分享的失败现场
    └── <yyyy-mm-dd>/<run_id>/evidence.zip
```

**为什么不用全局单文件 `index.json`？**  
对象存储无跨请求锁，多人同时发不同资产写同一个 `index.json` 极易丢更新。拆分为“每个资产各自独立的 `packages/<asset_id>/meta.json`”配合客户端 `ListObjectsV2` 拉取并缓存在本地 SQLite，并发写冲突仅发生在**同一资产并发更新**，且可通过 S3/OBS 原生 **`If-Match: <ETag>` 条件写**精确拦截。

### 2.2 `manifest.json` 规范示例

```json
{
  "schema_version": 1,
  "asset_id": "scenario.order.vip_expired_checkout",
  "kind": "scenario",
  "version": 3,
  "author": "qa_li",
  "published_at": "2026-12-10T08:30:00Z",
  "changelog": "补充下游风控日志表 ERROR 判读与跨区动态下拉框等待",
  "content_sha256": "e3b0c44298fc1c149afbf4c8996fb924...",
  "dependencies": [
    { "asset_id": "fixture.order.vip_expired_user", "min_version": 2 },
    { "asset_id": "flow.legacy.sso_login", "min_version": 1 },
    { "asset_id": "flow.legacy.order_submit", "min_version": 2 }
  ],
  "required_connections": ["core_order_db", "risk_log_db"],
  "required_env_vars": ["base_url"]
}
```

### 2.3 上传脱敏门禁与三方防冲突更新流

1. **提炼上传前体检（Sanitization Gate）与原子发布顺序**：
   * 扫描 `payload_text`：若命中硬编码内网 IP（如 `http://10.x.x.x`）、本地绝对路径（`C:\` / `/Users/`）或明文密码关键词，强制阻断并一键提示替换为 `{{env.base_url}}` 等占位符；
   * 沿 `asset_deps` 校验所有子依赖资产已具备最新版本并随本次发布一并同步（保证下载方开箱可运行）；
   * **严格写入顺序（防半成品污染）**：先读取远端 `meta.json` 取得 `ETag` 与版本号 $V$ $\to$ 上传不可变路径 `v(V+1)/bundle.tar.gz` 与 `manifest.json` $\to$ 最后携带 `If-Match: ETag` 条件更新 `meta.json`；若发生并发冲突导致 CAS 失败，立即清理刚上传的草稿前缀，保证团队目录零损坏。
2. **下载完善与防覆盖冲突（3-Way Check）**：
   * 下载时按依赖拓扑序**先子依赖入库、再父资产入库、最后写入 `asset_deps`**（满足外键 `ON DELETE RESTRICT` 约束），记录 `base_version = V_remote`，`sync_state = 'synced'`；
   * 本地二次修改后变为 `modified`；点【上传更新】时若期间他人已发布 `V_remote + 1`，拒绝覆盖，拉取远端最新版内容与本地共同祖先 `base_hash`，在 EvoQA 中展示**三方差异 Diff**，由人工或 Agent 协助合并后再发布 `V_remote + 2`。
3. **SQLite 与执行缓存联动 & 未来迁往 Gerrit**：
   * 本地 SQLite 为单一事实源（SSOT）；执行或外部 IDE 查看时由 `qa-core` 自动将资产按 `content_hash` 增量物化到 `~/.evo-qa/workspace_cache/` 供 Playwright 读取；
   * 保持所有 `assets.payload_text` 为标准可读纯文本，后续仅需执行 `qa-runner export-repo --out ./gerrit-qa-repo` 即可把 `scenarios/`、`flows/`、`fixtures/`、`wiki/` 原样平铺导出成干净 Git 仓库结构接入 Gerrit 评审。

---

## 3. 前端 React 服务契约（遵循 `Desktop-Server_Architecture`）

严格遵循 **React 组件不直接调用 `invoke()` 或 `fetch()`** 的原则，所有外部交互均经由 `frontend/services/interfaces/` 接口注入，`Mock` 与 `Tauri IPC` 运行时按 `window.__TAURI_IPC__` 自动切换；同时补齐长耗时测试所需的**流式事件订阅契约**。

### 3.1 核心服务接口清单（TypeScript 契约草案）

```ts
// frontend/services/interfaces/qa.service.ts

export type RunStatus = 'running' | 'paused' | 'pass' | 'fail' | 'aborted';
export type StageName = 'setup' | 'run' | 'verify' | 'teardown';

export interface RunProgressEvent {
  runId: string;
  stage: StageName;
  stepId: string;
  status: 'started' | 'passed' | 'failed' | 'paused_for_takeover' | 'polling';
  message: string;
  capturedVars?: Record<string, string>;
  sqlPreviewRows?: Array<Record<string, unknown>>;
  timestamp: string;
}

export interface LedgerEntry {
  id: number;
  phase: 'setup' | 'verify_derived';
  connName: string;
  tableName: string;
  pkJson: Record<string, string | number>;
  teardownAct: 'delete' | 'archive' | 'none';
  cleaned: boolean;
}

/** 1. 场景执行与单调调试服务 */
export interface IRunService {
  startScenario(params: {
    scenarioId: string;
    envName: string;
    headed: boolean;
    debugBreakpoints?: string[];
  }): Promise<{ runId: string }>;

  resumePausedRun(runId: string, action: 'continue' | 'step_over' | 'abort'): Promise<void>;

  /** 长耗时流式订阅：Mock 侧用定时器推模拟节点，Tauri 侧桥接 Rust Event */
  subscribeRunProgress(runId: string, onEvent: (ev: RunProgressEvent) => void): () => void;

  getRunReport(runId: string): Promise<{
    status: RunStatus;
    reportJson: unknown;
    traceZipPath?: string;
    ledgerEntries: LedgerEntry[];
  }>;
}

/** 2. 血缘账本与安全清理服务 */
export interface ILedgerService {
  listUncleanedRuns(): Promise<Array<{ runId: string; scenarioId: string; uncleanedCount: number }>>;
  /** 先做 SELECT COUNT(*) 预演，超过阈值时返回 requiresConfirmation=true */
  previewCleanup(runId: string): Promise<{ totalAffectedRows: number; requiresConfirmation: boolean; sqlPreviews: string[] }>;
  executeCleanup(runId: string, confirmedByUser: boolean): Promise<{ cleanedCount: number }>;
}

/** 3. 录制与加固服务 */
export interface IRecordService {
  startRecording(params: { startUrl: string; urlFilters: string[] }): Promise<{ sessionId: string }>;
  stopRecordingAndHarden(sessionId: string): Promise<{
    rawTs: string;
    hardenedFlowTs: string;
    suggestedInputs: string[];
    capturedOutputCandidates: Array<{ url: string; jsonPath: string; sampleValue: string }>;
  }>;
}

/** 4. 夜间探索审核收割服务 */
export interface IExploreReviewService {
  listPendingDrafts(): Promise<Array<{
    draftId: string;
    targetMenu: string;
    noveltyScore: number;
    reproPasses: number;
    filmstripPaths: string[];
    errorsCount: number;
  }>>;
  promoteDraft(draftId: string, refinementPrompt?: string): Promise<{ assetId: string }>;
  rejectDraft(draftId: string, reason: string): Promise<void>;
}

/** 5. 本地 SQLite 资产库与 OBS 云端同步服务 */
export interface IAssetSyncService {
  listLocalAssets(kind?: string): Promise<Array<{ assetId: string; version: number; syncState: string }>>;
  listRemoteCatalog(): Promise<Array<{ assetId: string; latestVersion: number; author: string; changelog: string }>>;
  publishToObs(assetId: string, changelog: string): Promise<{
    publishedVersion?: number;
    conflictDetected?: boolean;
    remoteContent?: string;
  }>;
  pullFromObs(assetId: string, version?: number): Promise<{ pulledDeps: string[] }>;
}

export interface RunnerNodeStatus {
  nodeId: string;
  label: string;
  arch: 'linux_x64' | 'linux_arm64' | 'win_x64';
  status: 'online' | 'busy' | 'offline';
  activeRuns: number;
  maxSlots: number;
  cpuPercent: number;
  memPercent: number;
  currentRunId?: string;
}

export interface RemoteViewportFrame {
  runId: string;
  nodeId: string;
  mimeType: 'image/jpeg' | 'image/png';
  base64Data: string;
  viewportWidth: number;
  viewportHeight: number;
  timestamp: string;
}

export type RemoteInputEvent =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' }
  | { type: 'wheel'; deltaX: number; deltaY: number }
  | { type: 'key'; text?: string; key?: string };

/** 6. 远端执行机监控与浏览器页面实时查看/控制服务 */
export interface IRunnerNodeService {
  listRunnerNodes(): Promise<RunnerNodeStatus[]>;
  subscribeViewportFrames(
    runId: string,
    nodeId: string,
    onFrame: (frame: RemoteViewportFrame) => void
  ): () => void;
  captureHighResSnapshot(runId: string, nodeId: string): Promise<RemoteViewportFrame>;
  sendRemoteInput(runId: string, nodeId: string, input: RemoteInputEvent): Promise<void>;
}
```

### 3.2 本地资源与多运行壳兼容性注记
* **三端 Service 实现自动切换**：遵循 `Desktop-Server_Architecture`，浏览器预览态走 `impl/mock/`；首期桌面应用主用 `impl/tauri/`（Tauri v1 `invoke` + `listen`）；若在极端老旧环境切至 `qa-daemon + Chrome --app=` 模式则无缝切到 `impl/http/`（HTTP + WebSocket）。
* **截图与胶片条预览**：Mock 开发态走静态图 / `URL.createObjectURL`；Tauri 态通过白名单（限定 `~/.evo-qa/artifacts/`）以 `convertFileSrc` 映射展示，绝不放开全盘文件访问；`qa-daemon` 模式通过受控本地路由 `/artifacts/<run_id>/...` 输出。

