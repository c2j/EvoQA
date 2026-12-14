// 从 `frontend/services/interfaces/qa.service.ts` 搬过来的那几个类型，只保留
// 资产与账本视图真正用到的部分。插件页面和宿主之间只有 JSON，字段名保持与
// EvoQA 一致，这样后端规则能从 mock 层一一对应地搬。
export type AssetKind = 'scenario' | 'flow' | 'fixture' | 'oracle_rule' | 'wiki';
export type SyncState = 'local_only' | 'synced' | 'modified' | 'conflict';

export interface AssetDependency {
  assetId: string;
  kind: AssetKind;
  version: number;
  syncState: SyncState;
}

export interface AssetItem {
  assetId: string;
  kind: AssetKind;
  name: string;
  systemDomain: string;
  description: string;
  format: 'yaml' | 'ts' | 'sql' | 'md';
  version: number;
  baseVersion: number;
  syncState: SyncState;
  origin: 'manual' | 'night_explore' | 'obs_downloaded';
  author: string;
  updatedAt: string;
  payloadText: string;
  dependencies: AssetDependency[];
}

export interface RemoteCatalogItem {
  assetId: string;
  kind: AssetKind;
  name: string;
  systemDomain: string;
  latestVersion: number;
  author: string;
  publishedAt: string;
  changelog: string;
  remotePayloadPreview: string;
  depsCount: number;
}

export interface PublishResult {
  status: 'published' | 'sanitization_blocked' | 'conflict';
  publishedVersion?: number;
  sanitizationIssues?: string[];
  remoteVersion?: number;
  remoteAuthor?: string;
  remoteChangelog?: string;
  remotePayload?: string;
}

export interface LedgerEntry {
  id: number;
  runId: string;
  phase: 'setup' | 'verify_derived';
  connName: string;
  dialect: 'gaussdb' | 'mysql' | 'oracle';
  tableName: string;
  pkJson: Record<string, string | number>;
  teardownAct: 'delete' | 'archive' | 'none';
  teardownSql: string;
  cleaned: boolean;
  cleanedAt?: string;
}

export interface UncleanedRunSummary {
  runId: string;
  scenarioId: string;
  scenarioTitle: string;
  envName: string;
  status: string;
  uncleanedCount: number;
  createdAt: string;
  entries: LedgerEntry[];
}

export interface CleanupPreview {
  runId: string;
  totalAffectedRows: number;
  maxThreshold: number;
  requiresConfirmation: boolean;
  sqlPreviews: string[];
}

// 后端 `assets.export` 的返回：预览正文 + 真正可点的相对 URL。
export interface ExportResult {
  stamp: string;
  dir: string;
  files: Array<{ path: string; content: string }>;
  downloads: Array<{ path: string; url: string; bytes: number }>;
  argsSpilled: boolean;
}

// 后端 `Store::open` 把读不出的 `state.json` 回退成种子时留下的说明。
// 残骸改名成 `state.corrupt.json` 留在 data_dir，不删。
export interface RecoveryNotice {
  reason: string;
  remnant: string;
  saved: boolean;
  hint: string;
}

export interface AssetListResult {
  assets: AssetItem[];
  recovery?: RecoveryNotice;
}

export interface LedgerListResult {
  runs: UncleanedRunSummary[];
  maxThreshold: number;
  recovery?: RecoveryNotice;
}

export interface BackendState {
  ok: boolean;
  pluginVersion: string;
  protocol: number;
  hostVersion: string;
  dataDir: string;
  spoolDir: string;
  exportsDir: string;
  /** 设了 `EB_EXPORT_DIR` 却被安装包规则忽略时，后端解释一句。 */
  exportDirNote?: string;
  topic: string;
}
