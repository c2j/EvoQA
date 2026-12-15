# EvoQA 资产与账本 · EvoBuddy 插件（S2.4 迁移试点）

这个目录把 EvoQA 的「资产与账本」能力从主程序里剥出来，做成一个**不带 EvoQA
二进制**也能挂载运行的 EvoBuddy 插件。它是 Step 2.4 的试点，用来验证一件事：
一个已有 Tauri 应用的一块能力，能不能只靠 `plugin.json` + 静态 web 产物 +
一个 stdio 后端子进程搬到 EvoBuddy 左侧导航里。

结论先说：**能，宿主代码一行没改**。代价记在下面「已知回归」两节里。

## 目录形状

```
plugin/
  plugin.json          宿主读它；也是 dev-bridge 读它
  build.sh             一键出产物
  seed/state.seed.json 由 tools/export-seed.mts 从 EvoQA 真实夹具生成，提交进仓库
  tools/export-seed.mts
  backend/             Rust stdio 后端，零 tokio，唯一依赖 serde_json
    src/main.rs        NDJSON 收发 + rpc 分发 + 事件推送
    src/store.rs       状态机：版本/冲突/脱敏/阈值，从 EvoQA mock service 平移
    src/export.rs      导出到 web-dist/exports，只写校验过的相对路径
    tests/rpc.rs       起真子进程跑协议
  web/                 React 18 + Vite 5 + Tailwind v3，页面源码
    dev-bridge.js      从参考实现拷来，起 vite 时顺带 spawn 同一个后端
    src/App.tsx        状态提升在这里：数据、事件订阅、深链落点
    src/AssetsPanel.tsx / LedgerPanel.tsx / ExportDialog.tsx / icons.tsx
  web-dist/            build 产物（gitignore）
  bin/                 build 产物（gitignore）
  dist/evoqa-assets/   给宿主挂载的纯净 bundle（gitignore）
```

## 本地怎么跑

开发（浏览器直连，不需要 EvoBuddy）：

```sh
./build.sh --backend-only     # 先出 bin/，dev-bridge 要 spawn 它
cd web && npm run dev         # http://localhost:5199
```

依赖锁以 npm 为准：页面这份是 `web/package-lock.json`，后端这份是 `backend/Cargo.lock`。
仓库根的 `bun.lock` 已移除（`.gitignore` 里钉着，别再把它生成回来）。

`web/dev-bridge.js` 会读上层 `plugin.json`、按里面的 `backend.command` 起同一个
后端，并把 `./rpc`、`./events`、`./action` 三个路由代理过去——和宿主注入的
`eb-bridge.js` 行为一致，所以页面代码不需要区分环境。

挂载进 EvoBuddy：

```sh
./build.sh                    # 全量，含 dist/evoqa-assets/
cp -R dist/evoqa-assets ~/.evobuddy/plugins/
```

或者用自检腿的显式挂载点：`EB_PLUGIN_MOUNT=<abs>/dist/evoqa-assets`。
挂载后页面由宿主的静态服务提供，桥由宿主注入，插件目录之外什么都访问不到。

## 发布（tag 触发）

`.github/workflows/release.yml` 在 `plugin-v*` tag 上构建并发布两类附件：

- 插件包 `evoqa-assets-<version>-<os>-<arch>.tar.gz`（linux x86_64/aarch64 在
  debian:10 容器里编，glibc 2.28 底线；macos arm64/x86_64）——解压即用：

  ```sh
  tar -xzf evoqa-assets-<version>-macos-arm64.tar.gz -C ~/.evobuddy/plugins
  ```

- EvoQA Desktop 安装包 `evoqa-desktop-<version>-<os>-<arch>.{deb,dmg}`（未签名）。

tag 名必须等于 `plugin/plugin.json` 的 `version`（`plugin-v0.1.0` ↔ `0.1.0`），
工作流的 `gate` job 会断言这一点。`workflow_dispatch` 跑同一套构建矩阵但不发布，
方便在打 tag 前先排练。

## 后端用到的协议能力

`system.init` 里我们声明四种：`rpc.invoke`、`event.emit`、`host.action`、
`file.ref`。宿主会和自己支持的集合求交，任一不认识就退化成前两种，所以
页面里 `draftChatPrompt`（走 `host.action`）在退化模式下会失败——这条已经
在页面里做了可选处理。

- **RPC**：`system.state` / `system.reset` / `assets.list` / `assets.remote` /
  `assets.save` / `assets.publish` / `assets.pull` / `assets.export` /
  `ledger.list` / `ledger.preview` / `ledger.cleanup`。
- **事件**：每个写操作成功后在 topic `evoqa.changed` 上推一帧
  `{view, cmd}`。页面收到就重拉对应视图，用户不用再点刷新。这条通道是试点
  要验的重点之一，页脚的 `SSE: plugin pushed …` 就是它的可见证据。
- **深链**：宿主侧 `eb-action://workbench/evoqa-assets?assetId=…` 经
  `host.context_open` 落到 `onContextOpen`，等价于 EvoQA 原来
  `highlightedAssetId` 那条链接。

## 状态是真的，但别当成 SQLite

后端把状态写在 `system.init` 给的 `data_dir/state.json`（临时文件 + rename）。
数据规则从 EvoQA 的 mock service 逐条平移：发布先过脱敏体检、远端版本领先就
转三方冲突、`ledger.cleanup` 超过 2 条且未确认时返回 `REJECTED` 而不是执行。
种子来自 `frontend/services/impl/mock/mockData.ts`，由 `tools/export-seed.mts`
生成，不是手抄的。

所以页面上「本地 SQLite (WAL) 为事实源」这句话在插件版里对应的是 state.json，
UI 已经直说这一点，没有假装接上了数据库。真要接 SQLite，是 S2.4 之后的事。

## 两条写纪律（PR 审核意见落地的样子）

**导出根只认安装包。** 从 `<plugin>/bin/<binary>` 反推出的 `<plugin>/web-dist/exports` 是权威
位置，`EB_EXPORT_DIR` 不再优先于它——宿主起后端时**不清环境**（loader 只往继承来的环境里追加
manifest 声明的 env），所以用户 shell 里残留一个变量，本不该能把导出物写到安装包外的任意可写
目录。现在的判定是三条：

- 安装包完整（`web-dist` 在）且 env 指到安装包**内** → 采纳；
- env 指到外面 → 忽略，stderr 记一行（宿主流进 `~/.evobuddy/logs/plugin-evoqa-assets.log`），
  `system.state` 同时带 `exportDirNote`，页脚显示出来——设过这个变量的人要知道落点被改了；
- `web-dist` 不存在（开发态，二进制还在 `target/` 下）→ env 原样说话，vite 的 dev-bridge 就靠
  它把导出留在源码树里。

containment 按 canonicalize 后的真实路径比：macOS 的 `/tmp` 其实是 `/private/tmp`，指向包外的
符号链接也要按指向算，否则"在不在包内"是句空话（`a_symlink_out_of_the_bundle_is_still_outside`）。

**状态读不出来时回退，但必须可见。** `data_dir/state.json` 的三种坏法（读不动 / 不是合法 JSON /
形状不符）以前是两套口径：形状不符直接报错，坏 JSON 却静默用种子覆盖掉用户的改动。现在统一成
一条：旧文件**改名**成 `state.corrupt.json` 留着（不删，改动还能自己捞；只留最近一份），落盘
一份好种子，回退
说明挂进 `Store::recovery` 由只读视图（`assets.list` / `ledger.list` 的 `recovery` 字段）带给页面，
页面渲染成一条琥珀色 warn。第二次读就没这条了——提醒一次，不是每次刷页面都喊一遍。

## 已知回归（都是选路时明确接受的）

**1. 导出写进 `web_dir/exports`。**
按 `docs/plugin-protocol.md` §2 的写入纪律，可写数据应该放 `data_dir`，不要写插件根
——升级会被覆盖。但宿主的静态服务只对 `web_dir` 提供 GET 路由，`data_dir`
没有路由，所以「不改宿主」这个决定换来了两条后果，宿主侧已经把它们记进
§3.5 与 §4 的最后一条：

- 导出批次随安装包升级一起没掉，导出的仓库结构不是持久产物；
- 任何拿到该插件 token 的页面都能读到 `web-dist/exports/` 下的全部文件
  （协议 §4 已经说明整个 web 根含 dotfile 都可读），所以**不要把真实凭据
  导进这批文件**。后端因此只接受自己校验过的相对路径，且只写进
  `exports/<stamp>/` 一层，保留最近 20 批。

**2. 前端降到 Tailwind v3 + chrome-86。**
EvoQA 主程序是 v4，产出 35 处裸 `oklch(`，在麒麟那台 WebKitGTK 2.38 上直接白屏。
插件这份独立按 docs/06 原计划用 v3，`build.sh` 会在产物里 grep `oklch(` 并
以此作为硬门。字体也换成本地系统栈（PingFang SC / Noto Sans CJK SC /
WenQuanYi Micro Hei），不再请求 Google Fonts——离线环境里那只会拖一个失败请求。

## 已验证 / 未验证

**后端**：`cargo test --release` → 19 单元测试 + 6 个起真子进程的协议测试，0 失败。
协议测试断言的是线上的字节（topic `evoqa.changed`、错误码 -32001/-32601），
包括"被脱敏拦下的发布不推事件"和"半个 `state.json` 回来的是种子加一条 `recovery`，
而不是一个错误"这两条。

**CI**：`.github/workflows/plugin.yml` 三个门，都在本机跑过再提的——`cargo test --release`
（19+6 绿）、页面 `npm ci && npm run build` 后对 `plugin/web-dist` grep 裸 `oklch(`（0 命中，
与 `build.sh` 同一条硬门）、`export-seed.mts` 重跑后 `git diff --exit-code plugin/seed/state.seed.json`
（种子一旦和 EvoQA 夹具分叉，之前所有基于它的断言与截图就都作废，所以这条值得钉住）。

**构建产物**：`web-dist` = 15.15 kB CSS + 164.59 kB JS（2026-12-14 重跑），产物里裸 `oklch(` 出现 0 次
（`build.sh` 以此硬失败）；`index.html` 只引 `./assets/…` 相对路径；bundle 里的外链
只剩 XML 命名空间和 React 报错文档字符串，没有任何字体/CDN 请求。

**开发态页面**（dev-bridge + 真后端子进程，`http://127.0.0.1:5199`，Qoder 内置浏览器实测）：
首屏拉到 4 条资产 / 1 个未清理批次，页脚打印 `protocol 1 · host dev-bridge ·
plugin 0.1.0 · topic evoqa.changed` 和真实的 `data_dir`。往下依次走通：
编辑正文 → 暂存（提示落盘、"未保存"标记消失、SSE 记到 `assets.save → assets`）→
带 `password: "hunter2"` 与 `http://10.4.1.9` 的正文发布 → 红色拦截块列出两条脱敏问题
→ 干净正文发布 → 三方冲突块（远端 v3 / 本地基准 v2 双栏）→ 合并发布得到 v4 →
拉取到本地（提示含递归依赖）→ Gerrit 结构预览弹出 4 个下载锚点，逐个 `fetch` 回来
都是 200 + `nosniff`，磁盘上四个文件的 SHA-256 与页面列出的批次目录一一对应 →
账本页预演得到"预计影响 3 行 / 超过阈值，需人工确认"和逆序 SQL → 确认后清理 3 条，
页签计数自己从 (1) 变成 (0)（没有点刷新，这就是事件通道的可见证据）→ 重置回种子又回到 4/1。
另外两条宿主能力也走通：`POST ./action` 的 `eb-action://workbench/evoqa-assets?assetId=…`
让页面切到资产页并选中那条资产；`draftChatPrompt` 返回 true 且 dev-bridge 记到了日志。

**两条写纪律的实测**（同样走 dev-bridge，但 `HOME=/tmp/evoqa-ui-home` 隔离，不碰真机那份
`~/.evobuddy/plugin-data`）：事先在 data_dir 里写一个 20 字节的半个 `state.json`，再用
`EB_EXPORT_DIR=/tmp/evoqa-stale-exports`（安装包外）起 vite。页面上方出现琥珀色 warn：
`data_dir/state.json 不是合法 JSON：expected value at line 1 column 15，已回退到种子；残骸留在
/tmp/evoqa-ui-home/.evobuddy/plugin-data/evoqa-assets/state.corrupt.json。…`，computed style 是
`bg-amber-50 / text-amber-900`（`rgb(255,251,235)` / `rgb(120,53,15)`，不是原来那条写死的绿）；
页脚 `exports` 指向 `plugin/web-dist/exports` 并跟一行「已忽略 EB_EXPORT_DIR=…」，后端 stderr
同样打了这一行。磁盘侧：残骸仍是那 20 字节原文、`state.json` 变成 9353 字节的合法种子、
`/tmp/evoqa-stale-exports` **从未被创建**。刷新页面后 warn 不再出现（只提醒一次），页脚那条
忽略说明还在。

**一处诚实的保留**：这一轮的动作是页面内 `element.click()` 触发的。Qoder 内置浏览器
那个标签的 `document.visibilityState` 一直是 `hidden`，我在 document 上挂了捕获监听器
再发原生指针点击，监听器收到 0 条事件——也就是没打开 Browser 面板时原生点击根本送不到
页面，`activate()` 也改不了这件事。React 的 onClick 绑定、事件刷新、下载路由都验到了，
**"鼠标真能点到"这一条要在界面上把该标签的 Browser 面板打开后另验**。

**麒麟桌面 V10 SP1 容器腿**（kit `evobuddy-kylin-kit-2cb9e2f`，宿主是交付包剥完的
`2931b5e554cb…`；Xvfb 1920x1080、llvmpipe 软件渲染）：三条腿全 exit 0——后端 stdio 一轮（stderr
0 字节，导出 4 个文件落进插件自己的 `web-dist/exports/export-…/`，返回的 `url` 就是这些相对路径）、
`EB_PLUGIN_MOUNT` 7 步断言通过、`EB_PLUGIN_FLOW` 9 步断言通过；收尾 helper 0 个、后端进程 0 个、
安装目录残留 0 项。挂载腿第 3 步这一行是插件活着的完整说法：
`pane_shown=true stack=workbench:evoqa-assets helper_children=1 backend_children=1
backend_cmds=["…/.evobuddy/plugins/evoqa-assets/bin/evobuddy-evoqa-assets --stdio"] page=200/696B`。
根窗口连拍里页面**真的画出来了**：顶栏「QA 资产与账本」+ Chat、两个页签
（本地 SQLite 资产与 OBS 协同 (4) / 未清理血缘账本 Run Ledger (1)）、重新拉取与重置为种子、检索框、
五个筛选片、四条资产行带版本与同步状态、依赖树和 YAML 代码块，侧栏 `◉ QA 资产与账本 EXT`
（`evidence-s24/fixed/mount-frames/007.png`，139903 B；同一批帧的尺寸类在
`evidence-s24/published-kit/` 里也有一份——那是把外层交接包在容器里解出来重跑的）。

这一轮同时挖出一条**宿主**回归而不是插件问题：从 `abad84e`（Step 2.1 的运行时挂载）起，
运行中新建的工作台面板内部控件从未被显示过——日志照样 `route=workbench:… helper_children=1`、
照样 `assertions passed (9 steps)`、`page=200/696B`，画面却整块全白（同一帧从 59973 B 掉到 28644 B）。
交叉 A/B 把插件这个变量钉死后定位在宿主，`22f8582` 修好并给自测加了 `pane_shown=` 断言，
`2cb9e2f` 又把 `backend_children=` 从"照参考示例的二进制名数"改成"按插件安装根数"，
顺带把命中命令行打在 `backend_cmds=`——旧写法对任何非示例插件恒为 0，而"后端 0 个"正是挂掉的表象。
完整过程、尺寸分布、以及一条**反向对照**（同一棵树只删掉 `pane.root.show_all();` 一行，
其余 harness 不变：`pane_shown=false` + `ASSERT … interior is unshown`，两条腿 exit 1，
且整轮没有任何 139 KB 帧）在 kit 的 `evidence-s24/PROVENANCE.md`。

装配 kit 时踩到过一处只会发生在宿主侧的坑，记在这里省后来人时间：
`plugin/dist/evoqa-assets/bin/` 是 macOS 开发循环的产物，那里的后端是 **Mach-O**，
拷进 Linux kit 会 `cannot execute binary file`，而在挂载腿上它的表现恰好是"后端 0 个"。
`build.sh` 出的 `dist/` 只用于本机；上麒麟要用 Linux/glibc≤2.28 交叉编出来的后端
（kit 里那份是 `2ef0b5f0edc5…`），kit 的挂载腿脚本现在也会先校验 ELF magic 再开跑。

未在本机验证：Wayland、Win10、真机的硬件合成路径（容器是纯软件渲染，证明不了也复现不了那条崩溃），
以及**麒麟里鼠标真能点到的按钮**——宿主无法向外来的 XEmbed 子窗口合成事件，像素帧只证明渲染。
上面那条"页面内 `element.click()`"的保留同样适用于真机。
