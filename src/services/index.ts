import type { QaServiceBundle } from './interfaces/qa.service';

let cachedBundle: Promise<QaServiceBundle> | null = null;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_IPC__?: unknown }).__TAURI_IPC__);
}

export function getQaServices(): Promise<QaServiceBundle> {
  if (!cachedBundle) {
    cachedBundle = (async () => {
      if (isTauriRuntime()) {
        const { tauriQaServiceBundle } = await import('./impl/tauri/qa.tauri.service');
        return tauriQaServiceBundle;
      }
      const { mockQaServiceBundle } = await import('./impl/mock/qa.mock.service');
      return mockQaServiceBundle;
    })();
  }
  return cachedBundle;
}
