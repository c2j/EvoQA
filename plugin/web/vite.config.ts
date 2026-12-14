import { defineConfig } from 'vite';
import type { Connect, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { evobuddyDevBridge } from './dev-bridge.js';

// base "./" 是硬要求：宿主把页面挂在 /t/<token>/plugins/<id>/ 下，
// 每个子资源都必须相对解析，写成绝对路径就会掉出 token 之外。
//
// build.target/cssTarget 钉在 chrome 86：麒麟桌面里的 WebKitGTK 2.38 就是这个量级，
// EvoQA 现在的 v4 产物带 oklch() 会整页白屏（见 docs/06 §5.1 与 plugin/README.md）。
//
// emptyOutDir 会连 web-dist/exports 一起清掉——导出物是数据不是安装包，重建即丢，
// 这条约定写在 docs/plugin-protocol.md §4 的已知回归里。
export default defineConfig({
  plugins: [react(), serveDevExports(), evobuddyDevBridge()],
  base: './',
  build: {
    outDir: '../web-dist',
    emptyOutDir: true,
    target: 'chrome86',
    cssTarget: 'chrome86',
  },
});

const MIME: Record<string, string> = {
  '.yaml': 'application/octet-stream',
  '.yml': 'application/octet-stream',
  '.ts': 'application/octet-stream',
  '.md': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * 开发态把 `web-dist/exports` 挂到 `/exports`，让页面里的下载链接在
 * `npm run dev` 下和挂载进宿主后走同一条相对路径。宿主侧对应的实现是
 * `plugin_web_server.rs` 的 `static_response`：只认 `web_dir` 内的相对尾巴。
 */
function serveDevExports(): Plugin {
  let root = '';
  const handler: Connect.NextHandleFunction = (req, res) => {
    const tail = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '');
    if (!tail || tail.includes('..') || tail.includes('\\')) {
      res.statusCode = 403;
      return res.end('forbidden');
    }
    const full = resolve(root, tail);
    if (!full.startsWith(root) || !existsSync(full) || !statSync(full).isFile()) {
      res.statusCode = 404;
      return res.end('not found');
    }
    res.setHeader('Content-Type', MIME[full.slice(full.lastIndexOf('.'))] ?? 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    createReadStream(full).pipe(res);
  };

  return {
    name: 'evoqa-dev-exports',
    apply: 'serve',
    configResolved(config) {
      root = resolve(config.root, '../web-dist/exports');
    },
    configureServer(server) {
      server.middlewares.use('/exports', handler);
    },
  };
}
