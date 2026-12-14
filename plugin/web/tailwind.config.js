/** @type {import('tailwindcss').Config} */
// 系统字体栈取代 EvoQA 现在从 Google Fonts 拉的 DM Sans / JetBrains Mono /
// Plus Jakarta Sans：插件页面在 WebKitGTK 里跑，宿主也没有网络白名单，
// 外链字体会变成一次必然失败的请求。
const sans = [
  '-apple-system',
  'BlinkMacSystemFont',
  'Segoe UI',
  'PingFang SC',
  'Hiragino Sans GB',
  'Microsoft YaHei',
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'WenQuanYi Micro Hei',
  'Roboto',
  'Helvetica Neue',
  'Arial',
  'sans-serif',
];

const mono = [
  'ui-monospace',
  'SFMono-Regular',
  'Menlo',
  'Consolas',
  'Liberation Mono',
  'Noto Sans Mono CJK SC',
  'Courier New',
  'monospace',
];

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans,
        mono,
        // EvoQA 的 `font-display` 原本指向 DM Sans，这里落到同一套系统栈。
        display: sans,
      },
      // Tailwind v4 才有 shadow-xs；保持页面里的类名不变，在 v3 里补一个同值定义。
      boxShadow: {
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
      },
    },
  },
  plugins: [],
};
