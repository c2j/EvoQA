export type RunMode = 'debug' | 'nightly_batch';
export type RunStatus = 'idle' | 'running' | 'paused' | 'pass' | 'fail' | 'aborted';
export type StageName = 'setup' | 'run' | 'verify' | 'teardown';
export type StepStatus = 'pending' | 'running' | 'passed' | 'failed' | 'paused_for_takeover' | 'preserved';

export interface StageStep {
  stage: StageName;
  stepId: string;
  title: string;
  detail: string;
  status: StepStatus;
  durationMs?: number;
}

export interface RunProgressEvent {
  runId: string;
  stage: StageName;
  stepId: string;
  status: StepStatus;
  message: string;
  durationMs?: number;
  capturedVars?: Record<string, string>;
  timestamp: string;
}

export interface DbCheckResult {
  stepId: string;
  connection: string;
  dialect: 'gaussdb' | 'mysql' | 'oracle';
  tableName: string;
  sql: string;
  pollAttempts: number;
  passed: boolean;
  assertSummary: string;
  rows: Array<Record<string, string | number>>;
}

export interface LogEntry {
  logId: string;
  tableName: string;
  traceId: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  errCode: string;
  payload: string;
}

export interface CapturedAnchor {
  name: string;
  source: 'network_json' | 'network_header' | 'dialog_text';
  urlOrTarget: string;
  value: string;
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

export interface RunReport {
  runId: string;
  scenarioId: string;
  scenarioTitle: string;
  mode: RunMode;
  envName: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  steps: StageStep[];
  capturedAnchors: CapturedAnchor[];
  dbChecks: DbCheckResult[];
  logEntries: LogEntry[];
  llmOracleConclusion: string;
  faultBoundary?: string;
  traceZipPath?: string;
  ledgerEntries: LedgerEntry[];
}

export interface ScenarioOption {
  scenarioId: string;
  title: string;
  domain: string;
  lastStatus: 'pass' | 'fail';
  defaultOutcome: 'pass' | 'fail';
}

export interface UncleanedRunSummary {
  runId: string;
  scenarioId: string;
  scenarioTitle: string;
  envName: string;
  status: RunStatus;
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

export interface RecordedAnchorCandidate {
  id: string;
  name: string;
  source: 'network_json' | 'network_header' | 'dialog_text';
  urlOrTarget: string;
  extractExpr: string;
  sampleValue: string;
  selected: boolean;
}

export interface RecordingSessionResult {
  sessionId: string;
  targetUrl: string;
  capturedSteps: Array<{
    stepId: string;
    label: string;
    framePath: string;
    actionType: 'iframe_click' | 'ajax_dropdown' | 'cascade_input' | 'dialog_capture';
    ajaxEndpoint?: string;
  }>;
  rawTs: string;
  hardenedFlowTs: string;
  parameterizedInputs: Array<{ originalValue: string; varName: string; description: string }>;
  anchorCandidates: RecordedAnchorCandidate[];
}

export interface FilmstripFrame {
  stepNo: number;
  title: string;
  frameHint: string;
  endpointHit?: string;
  highlightNote: string;
  uiKind: 'menu' | 'dropdown' | 'form' | 'result';
}

export interface ExploreDraft {
  draftId: string;
  title: string;
  targetMenu: string;
  seedAssetId: string;
  noveltyScore: number;
  reproPasses: number;
  signalType: 'new_branch' | 'new_table_write' | 'detected_error';
  signalSummary: string;
  createdAt: string;
  reviewStatus: 'pending' | 'promoted' | 'rejected';
  rejectReason?: string;
  filmstrip: FilmstripFrame[];
  distilledTs: string;
  inferredVerifyYaml: string;
  touchedTables: Array<{ connName: string; tableName: string; op: 'INSERT' | 'UPDATE'; source: string }>;
  detectedErrors: string[];
}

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

export interface IRunService {
  listScenarios(): Promise<ScenarioOption[]>;
  getLatestReport(scenarioId: string): Promise<RunReport>;
  startScenario(params: {
    scenarioId: string;
    envName: string;
    mode: RunMode;
    pauseBeforeVerify: boolean;
  }): Promise<{ runId: string }>;
  resumePausedRun(runId: string, action: 'continue' | 'abort'): Promise<void>;
  subscribeRunProgress(runId: string, onEvent: (ev: RunProgressEvent) => void): () => void;
  getRunReport(runId: string): Promise<RunReport>;
}

export interface ILedgerService {
  listUncleanedRuns(): Promise<UncleanedRunSummary[]>;
  previewCleanup(runId: string): Promise<CleanupPreview>;
  executeCleanup(runId: string, confirmedByUser: boolean): Promise<{ cleanedCount: number }>;
}

export interface IRecordService {
  startRecording(params: { targetUrl: string; urlFilters: string[] }): Promise<{ sessionId: string }>;
  stopRecordingAndHarden(sessionId: string): Promise<RecordingSessionResult>;
  saveHardenedFlow(params: {
    flowId: string;
    name: string;
    systemDomain: string;
    code: string;
    selectedAnchors: RecordedAnchorCandidate[];
  }): Promise<{ assetId: string }>;
}

export interface IExploreReviewService {
  listDrafts(statusFilter?: 'pending' | 'promoted' | 'rejected' | 'all'): Promise<ExploreDraft[]>;
  triggerMockNightExplore(): Promise<ExploreDraft>;
  promoteDraft(draftId: string, refinementPrompt?: string): Promise<{ createdAssetId: string }>;
  rejectDraft(draftId: string, reason: string): Promise<void>;
}

export interface IAssetSyncService {
  listLocalAssets(): Promise<AssetItem[]>;
  listRemoteCatalog(): Promise<RemoteCatalogItem[]>;
  updateLocalAssetPayload(assetId: string, payloadText: string): Promise<AssetItem>;
  publishToObs(assetId: string, changelog: string, forceOverwriteAfterMerge?: boolean): Promise<PublishResult>;
  pullFromObs(assetId: string): Promise<{ pulledDeps: string[] }>;
  exportGerritPreview(assetId: string): Promise<{ files: Array<{ path: string; content: string }> }>;
}

export interface QaServiceBundle {
  runtimeKind: 'mock' | 'tauri';
  run: IRunService;
  ledger: ILedgerService;
  record: IRecordService;
  explore: IExploreReviewService;
  assets: IAssetSyncService;
}
