import type { PluginOption } from 'vite';

// dev-bridge.js 是从参考实现原样拷来的纯 JS（宿主注入的那份也是），
// 这里只补 vite.config.ts 需要的签名，不给它加类型体操。
export declare function evobuddyDevBridge(): PluginOption;
