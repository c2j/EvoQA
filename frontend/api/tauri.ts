/**
 * Tauri v1 IPC & Event bridge following Yat-RVT `frontend/api/tauri.ts` convention.
 * Uses runtime window.__TAURI__ detection so browser/mock builds do not bundle hard dependencies.
 */

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_IPC__);
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const api = window.__TAURI__?.tauri;
  if (!api) {
    return Promise.reject(new Error(`Tauri IPC runtime unavailable for command: ${cmd}`));
  }
  return api.invoke<T>(cmd, args);
}

export function listenTauriEvent<T>(
  event: string,
  onPayload: (payload: T) => void
): () => void {
  const eventApi = window.__TAURI__?.event;
  let unlisten: (() => void) | undefined;
  let disposed = false;

  if (eventApi) {
    void eventApi
      .listen<T>(event, (ev) => {
        if (!disposed) {
          onPayload(ev.payload);
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });
  }

  return () => {
    disposed = true;
    if (unlisten) {
      unlisten();
    }
  };
}
