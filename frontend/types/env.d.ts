/// <reference types="vite/client" />

interface Window {
  __TAURI_IPC__?: unknown;
  __TAURI__?: {
    tauri?: {
      invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
    event?: {
      listen: <T>(event: string, cb: (payload: { payload: T }) => void) => Promise<() => void>;
    };
  };
}
