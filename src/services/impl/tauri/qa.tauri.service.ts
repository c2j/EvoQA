import type { QaServiceBundle, RunProgressEvent } from '../../interfaces/qa.service';

interface TauriGlobal {
  __TAURI_IPC__?: unknown;
  __TAURI__?: {
    tauri?: { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: { listen: <T>(event: string, cb: (payload: { payload: T }) => void) => Promise<() => void> };
  };
}

function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const api = (window as unknown as TauriGlobal).__TAURI__?.tauri;
  if (!api) {
    return Promise.reject(new Error(`Tauri IPC runtime unavailable for command: ${cmd}`));
  }
  return api.invoke<T>(cmd, args);
}

export const tauriQaServiceBundle: QaServiceBundle = {
  runtimeKind: 'tauri',
  run: {
    listScenarios: () => invokeTauri('qa_list_scenarios'),
    getLatestReport: (scenarioId) => invokeTauri('qa_get_latest_report', { scenarioId }),
    startScenario: (params) => invokeTauri('qa_start_scenario', params),
    resumePausedRun: (runId, action) => invokeTauri('qa_resume_paused_run', { runId, action }),
    subscribeRunProgress: (runId, onEvent) => {
      const eventApi = (window as unknown as TauriGlobal).__TAURI__?.event;
      let unlisten: (() => void) | undefined;
      if (eventApi) {
        void eventApi.listen<RunProgressEvent>(`qa://run-progress/${runId}`, (ev) => {
          onEvent(ev.payload);
        }).then((fn) => {
          unlisten = fn;
        });
      }
      return () => {
        if (unlisten) unlisten();
      };
    },
    getRunReport: (runId) => invokeTauri('qa_get_run_report', { runId }),
  },
  ledger: {
    listUncleanedRuns: () => invokeTauri('qa_list_uncleaned_runs'),
    previewCleanup: (runId) => invokeTauri('qa_preview_cleanup', { runId }),
    executeCleanup: (runId, confirmedByUser) => invokeTauri('qa_execute_cleanup', { runId, confirmedByUser }),
  },
  record: {
    startRecording: (params) => invokeTauri('qa_start_recording', params),
    stopRecordingAndHarden: (sessionId) => invokeTauri('qa_stop_recording_and_harden', { sessionId }),
    saveHardenedFlow: (params) => invokeTauri('qa_save_hardened_flow', params),
  },
  explore: {
    listDrafts: (statusFilter) => invokeTauri('qa_list_explore_drafts', { statusFilter }),
    triggerMockNightExplore: () => invokeTauri('qa_trigger_night_explore'),
    promoteDraft: (draftId, refinementPrompt) => invokeTauri('qa_promote_explore_draft', { draftId, refinementPrompt }),
    rejectDraft: (draftId, reason) => invokeTauri('qa_reject_explore_draft', { draftId, reason }),
  },
  assets: {
    listLocalAssets: () => invokeTauri('qa_list_local_assets'),
    listRemoteCatalog: () => invokeTauri('qa_list_remote_catalog'),
    updateLocalAssetPayload: (assetId, payloadText) => invokeTauri('qa_update_local_asset', { assetId, payloadText }),
    publishToObs: (assetId, changelog, forceOverwriteAfterMerge) =>
      invokeTauri('qa_publish_to_obs', { assetId, changelog, forceOverwriteAfterMerge }),
    pullFromObs: (assetId) => invokeTauri('qa_pull_from_obs', { assetId }),
    exportGerritPreview: (assetId) => invokeTauri('qa_export_gerrit_preview', { assetId }),
  },
};
