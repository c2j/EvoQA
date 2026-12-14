// 宿主注入的桥（`crates/eb/assets/eb-bridge.js`）在本页面上的类型化用法。
// 桥只给三个相对端点：`./rpc`、`./events`、`./action`——它们都带着 token 前缀，
// 所以页面里不能出现绝对地址，也不能自己去猜别的插件的 URL。
export interface EbBridge {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  subscribe(topic: string, callback: (payload: unknown) => void): () => void;
  onContextOpen(callback: (params: Record<string, string>) => void): () => void;
  draftChatPrompt(prompt: string): Promise<boolean>;
  openWorkbench(id: string, params?: Record<string, string | number>): Promise<boolean>;
}

declare global {
  interface Window {
    __EVOBUDDY_BRIDGE__?: EbBridge;
  }
}

export class BridgeMissing extends Error {}

export function getBridge(): EbBridge | null {
  return window.__EVOBUDDY_BRIDGE__ ?? null;
}

/** 取一次桥；注入顺序在打包脚本之后时也能等到。 */
export function waitForBridge(attempts = 10): Promise<EbBridge | null> {
  return new Promise((resolve) => {
    let tried = 0;
    const tick = () => {
      const bridge = getBridge();
      if (bridge) return resolve(bridge);
      tried += 1;
      if (tried >= attempts) return resolve(null);
      setTimeout(tick, 100);
    };
    tick();
  });
}

export async function rpc<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const bridge = getBridge();
  if (!bridge) {
    throw new BridgeMissing('没有 EvoBuddy 桥：本页必须从宿主的工作台面板打开');
  }
  return (await bridge.invoke(cmd, args)) as T;
}
