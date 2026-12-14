# 第一步设计：EvoBuddy 插件机制优化方案（`eb-api` 与宿主升级规范）

> **文档定位**：针对当前 `c2j/EvoBuddy`（GTK3 + `rutis` + `eb-api` + `preview_*`）插件架构的现状盘点与升级设计。作为 **EvoQA 落地路线第一步（先改底座、再接框架、后填内容）** 的完整技术蓝图，解决“重交互工作台型插件无法原生接入 EvoBuddy”的结构性缺陷。

---

## 1. 现状盘点：基于 `c2j/EvoBuddy` 源码的 4 项结构性缺陷

通过对 `c2j/EvoBuddy` 现有代码（`crates/eb-api` 与 `crates/eb`）的梳理，当前架构严格遵循 **“Data Plugins, Host Rendering（纯数据插件、宿主硬编码渲染）”**，在承载轻量提示、内置菜单和单向 ACP 对话时很干净，但在接入 `EvoQA` 这类**强状态、多视图、自带 WebUI、托管外部进程**的插件时存在 4 个明确短板：

1. **UI 贡献点只有“空壳导航”，没有工作区接管权（`crates/eb-api/src/contrib.rs` + `crates/eb/src/shell.rs`）**
   * 目前 `Contribs` 仅支持注册 `NavRow`、`notices`、`menus`、`composer_copy`、`chips`；
   * `NavRow` 只有四个 `&'static str` 字段（`glyph` / `label` / `badge` / `unbuilt_route`，见 `crates/eb-api/src/contrib.rs:14-21`），**不携带任何可渲染视图的句柄**；点击后进入 `shell.rs` 的 `Route::Unbuilt(name)` 分支（`shell.rs:1739-1790`），默认显示未构建文案，但对 `"Experts · Skills · Connectors"` / `"Scheduled"` / `"Library"` 三条已有硬编码特化内容，并非纯占位页；
   * 插件既无法向 `shell.rs` 的 `gtk::Stack` 注册真实的渲染页，也无法控制 `inner / outer`（`gtk::Paned`）的布局模式（如折叠聊天栏，全宽展开工作台）。
2. **WebView 面板硬编码，缺少通用插件 WebUI 托管与双向 RPC 桥（`crates/eb/src/plugin_panel.rs` + `preview_web_server.rs`）**
   * `plugin_panel.rs` 当前硬编码了 `PLUGINS: &[(&str, &str)] = &[("ui-theme", ...), ("ui-message-feedback", ...)]`，绑定固定服务地址；
   * `preview_web_server.rs` 虽然具备良好的安全边界（绑定 `127.0.0.1:0` 随机端口 + 16 字节进程级随机 Token 校验），但仅服务于单文件代码预览（`PreviewSession`），**未向插件开放通用静态前端包挂载（`/plugins/<plugin_id>/...`）及 `invoke / subscribe` 双向通信协议**。
   * **源码复核补充**：上述两个内置面板实际由 `preview_server.rs` 提供，**固定绑定 `127.0.0.1:39473`（`:27`）且完全没有 Token 校验**（URL 见 `:70-76`），与 `preview_web_server.rs` 的随机端口 + Token 形成鲜明反差。这是本方案应一并收掉的既有安全面。
3. **宿主装配与校验硬编码（`crates/eb/src/host.rs`）**
   * `Host::mount()` 内部硬编码了 `builtins: Vec<Arc<dyn EbPlugin>>`；
   * `Host::validate()` 写死了特定 `notice`/`menu` 键断言；
   * `eb-api` 的核心服务只有唯一的全局 `AnswerSource`，缺乏按 `plugin_id` 路由的**命令处理器（`PluginCommandHandler`）**与**多路流式事件总线（`PluginEventBus`）**。
4. **缺少统一的插件 Sidecar 进程监管与麒麟 Wayland 兼容策略（`bridge.rs` + `preview_linux.rs`）**
   * 当前进程管理分散在宿主内部（如 `bridge.rs` 用全局静态 `CHILD: Mutex<Option<Child>>` 单点拉起 `rutis-live-bridge`），插件若需拉起 Playwright Node Sidecar 或 `hepta-dbcli` MCP 子进程，缺少宿主统一的注册、存活心跳与退出级联回收机制；
   * `preview_linux.rs` 使用 `gtk::Socket / gtk::Plug`（XEmbed）承载 `libwebkit2gtk-4.0`（helper 以 `dlopen("libwebkit2gtk-4.0.so.37")` 加载；`build.rs:47-60` 只 pkg-config 了 `gtk+-3.0`，**并无 `webkit2gtk >= 2.28` 的版本声明**，实际约束是运行时**只接受恰好 2.28**），当检测到非 X11 显示后端（`display_is_x11()`，`preview_linux.rs:162-166`；如**麒麟 Wayland**）时拒绝嵌入并请求降级（`request_fallback`，`:93-98`），最终由 `preview_host.rs:92` 的 `fall_back_to_native` 置为纯文本预览，导致复杂 React 工作台在麒麟 Wayland 默认环境下无法内嵌展示。

---

## 2. 优化目标与核心原则

1. **明确“独立工程 + 进程外插件（Out-of-Process）”为重型插件一等标准**：
   * 像 `EvoQA` 这类包含独立前端、DB 驱动、SQL 解析器与 Playwright Sidecar 的重型插件，**必须是完全独立的 Git 仓库、独立编译产物、独立发版周期**，**严禁要求静态编译嵌入 EvoBuddy 二进制**；
   * `EvoBuddy` 仅在本体内置一个轻量通用加载器（`eb-plugin-ext-loader`），通过声明式 `plugin.json` 发现并按需拉起外部插件二进制，实现双向物理隔离与零编译耦合；原有极轻内置插件（如 `eb-plugin-nav`）仍可继续采用 `Embedded` 进程内方式挂载。
2. **保持 `eb-api` 与 GTK 完全解耦（不破坏原有“插件零 GTK 依赖”铁律）**：插件依然**不直接碰任何 `gtk::Widget`**；插件只负责声明“工作区元信息 + 静态前端资源目录 + RPC 命令处理 + 流式事件发射”，由宿主 `crates/eb` 统一挂载 WebView 与生命周期。
3. **兼容 `Desktop-Server_Architecture` 前端契约**：EvoBuddy 宿主向插件 WebView 注入统一桥接对象（`window.__EVOBUDDY_BRIDGE__`），使 React 前端通过新增 `impl/evobuddy/` 适配器即可运行，**与独立 `Yat-RVT` (Tauri v1) 版前端共用同一套业务界面与接口定义**（前提是前端浏览器基线对齐，见"远期目标"第 1 条）。
4. **稳妥覆盖目标终端环境**：兼容 `Linux (arm64/x86_64, glibc 2.28, 麒麟 + Wayland)` 与 `Windows 7/10 x86_64`，绝不引入 Electron。

### 近期目标（Step 1：打通进程外插件链路，不触碰 EvoQA）

**范围限定**：本阶段只改造 `c2j/EvoBuddy` 的插件底座。`EvoQA` 当前只是一个 Tauri v1 + React 的初步原型，**本阶段不对其做任何适配、重构或兼容性改造**，它仅作为后续接入的对象；其前端浏览器基线等问题归入远期目标处理。

1. **打通完整进程外链路并用参考实例验收**：`plugin.json` 目录发现 → `on_open` 延迟拉起 → stdio NDJSON 双向通信 → 路径前缀 capability URL 静态托管 → SSE 推流。验收口径是**在不重编 EvoBuddy 的前提下**挂载第 7 节独立参考实例，跑通 `job.start` 流式推流与对话草稿预填。
2. **统一 `ProcessSupervisor`**：取代 `bridge.rs` 的全局静态 `CHILD` 与 `Stdio::null()` 丢弃 stderr 的做法，实现进程组级联回收 + 强制 `stderr` 异步排空落盘（`~/.evobuddy/logs/plugin-<id>.log`）。
3. **收掉既有安全面**：把 `preview_server.rs` 固定 `127.0.0.1:39473` 且无 Token 的服务收敛到带 Token 的 capability 路径；补 `canonicalize()` 防逃逸与 `nosniff` / `no-store` 响应头。
4. **守住契约边界**：`eb-api` 新增的 trait 仅供 `eb-plugin-ext-loader` 与内置插件使用，**外部插件不得依赖 `eb-api`**（见 §3 开头）。
5. **放宽 Linux helper 判定**：把 `maj == 2 && min == 28` 改为接受 2.28 及以上，并在宿主走 X11 / XWayland 时启用 L1 内嵌。

### 远期目标

1. **EvoQA 以独立仓库 + 独立发版接入**：待 EvoQA 按 `docs/01` 等文档彻底重写后，按同一套 `plugin.json + stdio JSON-RPC + web-dist` 规范接入，两个工程完全独立迭代。届时前端浏览器基线需回到 `chrome 86` / Tailwind v3，或显式声明上移到 Chromium 111 / Safari 16.4（当前原型的 Tailwind v4 产物含 `oklch()` / `color-mix()` / `@layer`，在 WebKitGTK 2.28 与 WebView2 109 下会失效）。
2. **协议长期兼容**：握手双向协商协议版本与能力集合，宿主与插件版本错配时有显式降级路径，而非静默失败。
3. **对话 ↔ 工作台双向联动**：`eb-action://workbench/<id>` 正向跳转，配合 `host.action` 仅预填草稿的反向安全边界。
4. **多槽位 WebView 全宽内嵌**：覆盖 macOS / Win10 / 宿主走 XWayland 的麒麟。麒麟纯 Wayland 走 L2 托管独立子窗、Win7 由基于 `c2j/Yat-RVT` 的独立安装包覆盖——这两种形态本就不走内嵌，因此内嵌改造的收益面窄于本文档其余部分，应排在链路打通之后。

### 硬性要求（不可协商）

1. **对外契约只有两个**：`plugin.json` 清单与 §5.3 的 NDJSON 协议。`eb-api` 保持 path-only 内部契约（当前 `version.workspace = true`、未发布、5 个内置插件全部按 path 依赖），不得成为外部插件的依赖。
2. **保持 `eb-api` 零 GTK**：不得引入任何 `gtk::` / `glib::` 依赖。
3. **保持 `tokio` 裁剪**：不引入 `net` / `process` feature；HTTP 继续用 `std::net::TcpListener` 手写，推流优先 SSE 而非 WebSocket。
4. **协议健壮性**：握手必须双向协商 `protocol_version` 与 `capabilities`；单帧设上限（建议 8MB 量级）+ 单次 RPC 超时；大载荷走临时文件引用而非内联，避免写端阻塞连带卡死读线程。
5. **桥接层单流复用**：`subscribe()` 不得每次新建 `EventSource`（受 §4.3.2 的 1~2 条 SSE 流预算约束）。
6. **发现与信任**：`backend.command` 与 `workbench.web_dir` 禁止越出插件根目录（`canonicalize().starts_with(plugin_root)`）；本地信任模型需显式声明；`EVOBUDDY_PLUGIN_DIRS` **仅在 debug 构建启用**，避免开发态挂载目录成为生产态提权面。
7. **不引入 Electron**；目标终端矩阵维持 Linux（arm64/x86_64, glibc 2.28, 麒麟 + Wayland）与 Windows 10/11 x86_64，Win7 由独立安装包覆盖。
8. **验收门禁**：并发 RPC 互不阻塞；`stderr` 高频输出不死锁；宿主退出 / Ctrl+C 时子进程 100% 回收；多文件 Vite SPA 零 403；SSE 不占满 32 个短连接名额。

---

## 3. `eb-api` 核心契约升级设计

> **契约边界（必须先读）**：本节新增的 `WorkbenchSpec` / `PluginRpcHandler` / `EventEmitter` / `ProcessSupervisor` 均为**宿主内部契约**，仅供 `eb-plugin-ext-loader` 与内置插件使用。Rust trait 没有 ABI 稳定性，而 `eb-api` 的版本号就是宿主版本（当前 `0.7.39`，`version.workspace = true`，未发布），**外部插件一旦依赖 `eb-api` 就必须跟随宿主发版节奏，二进制解耦随即失效**。对外契约只有 `plugin.json` 清单与 §5.3 的 NDJSON 协议。

在保留原有 `EbPlugin`、`AnswerSource` 和 `contrib` 兼容性的前提下，在 `crates/eb-api/src/` 新增四个正交模块：

### 3.1 工作区贡献点（`contrib::WorkbenchSpec`）
允许插件声明一个可点击的顶级工作台界面（既可替代 `Unbuilt` 占位页，也可作为侧边栏直接激活的完整功能区）：

```rust
// crates/eb-api/src/contrib.rs (新增)

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LayoutMode {
    /// 折叠会话区或极窄 Copilot 抽屉，插件视图占据主工作区全宽（EvoQA 默认）
    TakeoverMain,
    /// 与对话流并排（右侧 580px+ 分栏）
    SplitRight,
}

pub enum WebAssetBundle {
    /// 进程内内置插件使用：编译期静默打入二进制
    Embedded {
        entry_html: &'static str,
        lookup_asset: fn(rel_path: &str) -> Option<(&'static str /*mime*/, &'static [u8])>,
    },
    /// 独立外部工程插件使用：从外部插件安装目录安全读取静态构建产物（如 web-dist/）
    Directory {
        root_dir: std::path::PathBuf,        // 经 canonicalize 限制路径穿越
        entry_html: String,                  // 默认 "index.html"
    },
}

pub struct WorkbenchSpec {
    pub id: String,                          // 如 "evo-qa"
    pub nav_glyph: String,
    pub nav_label: String,                   // 如 "EvoQA"
    pub nav_badge: String,                   // 可选角标，如 "QA"
    pub layout_mode: LayoutMode,
    pub allow_chat_drawer: bool,             // 是否允许用户一键滑出 EvoBuddy 对话辅助抽屉
    pub assets: WebAssetBundle,              // 插件自带的 React/Vite 构建产物 (Tailwind v3 / chrome 86)
}

pub fn workbench(ui: &Ui, spec: WorkbenchSpec) { /* 写入 Contribs.workbenches */ }
```

### 3.2 插件双向 RPC 与流式事件总线（`crates/eb-api/src/rpc.rs`）
解决“前端按钮点击调后端 Rust、后端长耗时跑批推流回前端”的通道问题，避免每个插件自己去抢占固定端口：

```rust
// crates/eb-api/src/rpc.rs (新增)

/// 前端 -> 插件：单次命令调用（对应 Service 接口方法）
pub trait PluginRpcHandler: Send + Sync + 'static {
    fn invoke(
        &self,
        method: &str,                        // 如 "run.startScenario"
        params: serde_json::Value,
        ctx: &PluginRuntimeCtx,
    ) -> Result<serde_json::Value, RpcError>;
}

/// 插件 -> 前端：宿主统一推流端口（桥接至 WebSocket / WebView eval）
pub trait EventEmitter: Send + Sync {
    fn emit(&self, plugin_id: &str, topic: &str, payload: serde_json::Value);
}

pub fn provide_rpc(
    ctx: &Ctx,
    plugin_id: &'static str,
    handler: std::sync::Arc<dyn PluginRpcHandler>,
) -> Result<rutis::Disposer, CordisError>;
```

### 3.3 统一 Sidecar / 子进程托管原语（`crates/eb-api/src/process.rs`）
取代 `bridge.rs` 里散落的全局静态 `CHILD`：

```rust
pub struct SidecarSpec {
    pub name: String,                        // 如 "evoqa-browser-driver"
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub kill_on_host_exit: bool,             // 宿主退出/崩溃时强制级联回收进程组
}

pub trait ProcessSupervisor: Send + Sync + 'static {
    fn spawn_managed(&self, plugin_id: &str, spec: SidecarSpec) -> Result<ManagedPid, String>;
    fn stop_managed(&self, pid: ManagedPid) -> Result<(), String>;
    fn list_managed(&self, plugin_id: &str) -> Vec<ManagedProcessInfo>;
}
```
宿主在 `Host::mount()` 时通过 `rutis::Ctx` 注入唯一的 `ProcessSupervisor` 实现：
* Linux：绑定 `PR_SET_PDEATHSIG` + 独立进程组（`setpgid` / 退出时 `killpg`）；
* Windows：绑定 Win32 **Job Object**（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）；
* **I/O 防死锁强制规则**：所有受管子进程必须由宿主启动独立的 **`stderr` 异步排空线程**（写入 `~/.evobuddy/logs/plugin-<id>.log`），严禁只接管 `stdin/stdout` 而放任 `stderr` 写满系统管道缓冲区（Windows 下约 4KB~64KB 即导致插件卡死）。
* **改造波及面（源码复核补充）**：`bridge.rs:159` 当前对 bridge 子进程使用 `.stderr(Stdio::null())` 直接丢弃，与本规则直接冲突，纳入 `ProcessSupervisor` 时必须一并改掉；`crates/plugins/eb-plugin-acp-agent` 已有 stderr 读取线程（`lib.rs:676-685`），但仅在 `EVOBUDDY_ACP_DEBUG` 下启用、且不落盘——真正缺的是"强制启用 + 落盘"，而非从零实现。

### 3.4 跨面板上下文跳转协议（对话 $\leftrightarrow$ 工作台联动，带安全门禁）
当 EvoBuddy 对话侧（`AnswerSource` / `eb-plugin-acp-agent`）运行出一个任务或 Artifact 摘要卡片时，允许事件携带宿主跳转指令（点击 URI `eb-action://workbench/<id>?...`）：
* **正向（Chat $\to$ Workbench）**：宿主拦截 `eb-action://workbench/<id>?...`，自动将 `shell.rs` 切换至目标 `WorkbenchSpec`，并将解析后的只读查询参数投递给插件前端 `onContextOpen`；
* **反向（Workbench $\to$ Chat 安全边界）**：外部插件发起 `host.action`（`open_chat_prompt`）时，宿主**默认仅做切换抽屉 + 预填 Composer 输入框（Draft）**，必须由用户确认发送，**禁止第三方插件静默自动触发 EvoBuddy 高权限本地 Shell/文件工具执行**（防 Prompt Injection 越权）。

---

## 4. `crates/eb` 宿主侧改造清单（严格对照现有源码约束）

### 4.1 `shell.rs`：利用现有 `outer / inner Paned` 与 `stack` 实现双模式无损切换
结合 `crates/eb/src/shell.rs` 现有布局树（`outer: Paned(inner: Paned(sidebar | stack), detail)`）：
1. **Chat 三栏模式（保留原样）**：`sidebar (280) | stack("welcome" / "conversation" / "unbuilt") | detail(580)`，完全不影响现有 WorkBuddy 对话体验。
2. **Workbench 工作台模式（新增，复用现有 `stack` 而不破坏 `outer/inner` 几何）**：
   * 在 `stack` 中为每个插件注册 `"workbench:<id>"` 容器（由 `Contribs::workbenches` 驱动；**保留 `Contribs::nav` 原样向后兼容**）；
   * 切入 `TakeoverMain` 插件时：自动折叠右侧 `detail` 面板（省出 580px），并允许通过现有 `reveals` 逻辑折叠左侧 `sidebar`（让主工作台撑满窗口）；
   * **保活不重载**：`Views::refresh` 重建 GTK 控件树时，只重绘原生的 GTK 容器，**严禁在每次 `refresh` 时销毁重建已加载的插件 WebView**，只改变其 `visible/bounds`。
   * 若插件声明 `allow_chat_drawer = true`，工作台右上角提供【对话助手】切换按钮，可将现有 `conversation` 视图按右侧 380px~420px 抽屉展示/隐藏。

### 4.2 `preview_host.rs`：破除全局单例，改造为多槽位 `WebSurfaceRegistry`
* **现状问题**：当前 `preview_web.rs`、`preview_linux.rs`、`preview_panel.rs` 全部使用 `thread_local! { static HOST: RefCell<Option<Host>> }` 单实例，且绑定死在 `detail` 面板。
* **改造方案**：将宿主 WebView 管理抽象为按 **`SurfaceKey`（`ArtifactPreview` vs `Workbench(plugin_id)`）** 索引的多槽位注册表：
  * macOS（`WKWebView`）与 Windows（`wry::WebViewBuilder::build_as_child`）天然支持多实例挂接各自 `gtk::DrawingArea` 的 `HWND`/`NSView`，切换时仅调用 `set_visible(false/true)` 与 `reposition()`，保留前端状态不刷新；
  * Linux 若采用 XEmbed，同样按 `SurfaceKey` 管理独立的 `gtk::Socket` + helper 子进程（但优先受 §4.4 麒麟兼容策略约束）。

### 4.3 `preview_web_server.rs` 升级为 `plugin_web_server.rs`（保持零重型依赖，修复静态资源 Token 与推流并发坑）
结合 `crates/eb/Cargo.toml` 对 `tokio` 的刻意裁剪（仅开启 `["rt", "sync", "time", "macros"]`，**无 `net`/`process`**）以及 `preview_web_server.rs` 现有的**无 HTTP 框架依赖的纯 `std::net::TcpListener`** 架构（它仍使用 `serde_json` 并复用 `crate::preview_session`，因此不是字面意义的"零依赖"），升级方案如下：
1. **Capability URL 路径前缀鉴权（解决多文件 Vite 打包子资源 403 问题）**：
   * **禁止使用 `?token=` 查询参数作为 Vite SPA 入口鉴权**（因为 `index.html` 内的相对资源 `<script src="./assets/index.js">` 不会自动携带 query token）；
   * 改为路径前缀能力 URL：**`/t/<32_hex_token>/plugins/<plugin_id>/index.html`**（插件前端强制配置 Vite `base: "./"`），所有相对路径 JS/CSS 请求自然命中 `/t/<token>/plugins/<id>/assets/...`；
   * 同步保留现有的 **Host 头白名单**（`preview_web_server.rs:351-354`，仅接受 `127.0.0.1:{port}` / `[::1]:{port}`，否则返回 `400 bad host`）与 `Origin` / `Sec-Fetch-Site` 检查，并增加 **`canonicalize()` 防符号链接逃逸校验**、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store` 安全响应头。路径前缀改造不得绕过这两项既有语义，否则会出现鉴权面不一致。
2. **用 HTTP SSE（`text/event-stream`）替代 RFC6455 WebSocket + 连接池分离**：
   * 在现有 `TcpListener` 上新增 **`GET /t/<token>/plugins/<id>/events`**（SSE 长连接），**零新增第三方依赖**且天然兼容 Chrome 86+ 与 WebKitGTK 2.28 原生 `EventSource`；
   * **连接池隔离**：将短连接池（现有 `MAX_CONNECTIONS: 32`, `READ_TIMEOUT: 5s`）与 SSE 长连接池**物理分离**（每个已打开插件允许 1~2 条 SSE 流，带心跳注释帧 `: ping\n\n` 与断线自动清理），绝不让长连接耗尽 32 个 RPC/静态资源连接名额导致 503。
   * **单流多路复用（与 §6 桥接契约强绑定）**：既然每个插件只允许 1~2 条 SSE 流，桥接层的 `subscribe(topic, cb)` **不得每次调用都新建 `EventSource`**，必须复用插件级单条流、按 `event: <topic>` 名分发到多个回调。EvoQA 的运行进度是按 `runId` 动态建 topic（如 `qa://run-progress/<runId>`），按调用开流会立刻超额。断线重连后需按已注册 topic 集合自动恢复订阅。
3. **非阻塞 RPC 转发**：
   * `POST /t/<token>/plugins/<id>/rpc` 校验路径 Token 后，转发给插件的多路复用 RPC 通道（绝不阻塞 GTK 主线程）。

### 4.4 `preview_linux.rs` & `preview_helper_linux.c`：正视 XEmbed / Wayland / Win7 三大硬约束
经源码核查，`c2j/EvoBuddy` 当前存在三个明确限制，设计中必须正面给出精确解法（不写伪方案）：
1. **解除 `preview_helper_linux.c` 对 `WebKitGTK 2.28` 的死锁**：
   * 当前 C 代码第 60 行（`webkit_is_228()`，函数起于第 46 行）硬编码了 `if (maj == 2 && min == 28) return 1;`（任何 `2.30 / 2.32 / 2.36` 都会打印 `REFUSE webkit` 拒绝运行）。必须改为 **`if (maj > 2 || (maj == 2 && min >= 28)) return 1;`**——注意这是把"只接受恰好 2.28"放宽为"接受 2.28 及以上"，而不是放宽某个既有的 `>= 2.28` 声明（该声明并不存在，`build.rs` 只 pkg-config 了 `gtk+-3.0`）；
2. **修正 Linux Wayland（如麒麟）下的嵌入策略（禁止“父 Wayland + 子 X11 混编 XEmbed”）**：
   * `gtk::Socket / gtk::Plug`（XEmbed）要求**宿主父进程与 helper 子进程处于同一个 X11 Display**——父进程跑在原生 Wayland 下时，`gtk::Socket` 没有 X11 Window ID，**仅对子进程设 `GDK_BACKEND=x11` 必然失败**；
   * 因此 Linux 端工作台视图按以下优先级自动决策：
     * **策略 L1（首选：宿主统一走 XWayland 或原生 X11 时）**：宿主若处于 X11（或用户以 `GDK_BACKEND=x11` 启动走麒麟 XWayland），直接启用升级版 `eb-preview-helper` 内嵌 WebKitGTK（注入 `WEBKIT_DISABLE_DMABUF_RENDERER=1` 预防黑屏）；
     * **策略 L2（纯原生 Wayland 会话不切 X11 时）**：当检测到宿主运行在纯 Wayland（`!display_is_x11()`）且无法使用 XEmbed 时，**不降级回纯文本**（因为复杂 React 表格/Diff 无法文本化），而是由宿主通过 `ProcessSupervisor` **托管拉起独立无地址栏工作台子窗**（优先复用本地 `Yat-RVT` 同款 `wry`/Tauri 容器或系统 Chrome `>= 108` `--app=<capability_url>` 窗口），连接同一个 `plugin_web_server` 并绑定宿主退出同退。
3. **明确 Windows 7 边界（对照 `EvoBuddy/.github/workflows/build.yml`）**：
   * `EvoBuddy` 自身当前 CI 使用 MSYS2 `UCRT64` 且明确标注 `Windows 7/8.1 is unresolved`；
   * 因此：**Win7 终端上的 EvoQA 主力交付形态为基于 `c2j/Yat-RVT`（MSVC + Tauri v1 + WebView2 109 Fixed Runtime）的独立桌面安装包**；现代 `Windows 10/11` 与 `Linux (x86_64/arm64, glibc 2.28)` 同时支持以 EvoBuddy 外部插件或独立客户端两种形态运行。

---

## 5. 独立工程进程外插件规范（`eb-plugin-ext-loader`）

为彻底解耦 EvoBuddy 与第三方/重型插件的编译和发版周期，在 `crates/plugins/` 下增加一个通用内置加载器 **`eb-plugin-ext-loader`**。任何独立工程插件只需按约定放置目录即可被自动识别，**无需改动或重编 EvoBuddy 本体**。

### 5.1 外部插件安装目录规范
EvoBuddy 启动时扫描 `~/.evobuddy/plugins/<plugin_id>/`（支持通过环境变量 `EVOBUDDY_PLUGIN_DIRS` 追加开发调试目录，如指向独立工程的构建输出目录）：

```text
~/.evobuddy/plugins/
└── <plugin_id>/                      # 例如 evo-qa/ 或 hello-workbench/
    ├── plugin.json                   # 插件清单（声明界面、入口命令与能力）
    ├── bin/
    │   └── <plugin_binary>           # 独立编译的可执行文件（无固定端口监听）
    └── web-dist/                     # 独立编译的前端静态文件 (Tailwind v3 + chrome 86)
        ├── index.html
        └── assets/
```

### 5.2 `plugin.json` 清单规范
```json
{
  "schema_version": 1,
  "id": "hello-workbench",
  "version": "0.1.0",
  "nav": {
    "glyph": "◈",
    "label": "Hello台",
    "badge": "EXT"
  },
  "workbench": {
    "layout_mode": "takeover_main",
    "allow_chat_drawer": true,
    "web_dir": "web-dist",
    "entry_html": "index.html"
  },
  "backend": {
    "command": "bin/hello-workbench-plugin",
    "args": ["--stdio"],
    "activation": "on_open"
  }
}
```
* **`activation` 延迟拉起策略**：默认为 `"on_open"`（仅注册侧栏入口图标，**不启动进程**；用户第一次点击该图标打开工作台时，宿主再通过 `ProcessSupervisor` 按需拉起外部二进制），确保 EvoBuddy 平时启动速度与内存零损耗。

### 5.3 宿主 $\leftrightarrow$ 独立插件进程 `stdio` JSON-RPC 2.0 协议与并发/状态机规范
外部插件不自行监听本地 TCP 端口，而是由 `eb-plugin-ext-loader` 托管其 `stdin/stdout` 换行分隔（NDJSON）管道，日志统一输出到 `stderr`（由宿主异步 drain 线程接管）：

| 方向 | 方法 / 帧类型 | 示例载荷 | 用途说明 |
| :--- | :--- | :--- | :--- |
| Host $\to$ Plugin | `system.init` | `{"jsonrpc":"2.0","id":1,"method":"system.init","params":{"data_dir":"...","host_version":"0.7.39"}}` | 首次握手，下发工作目录与宿主上下文 |
| Host $\to$ Plugin | `rpc.invoke` | `{"jsonrpc":"2.0","id":2,"method":"rpc.invoke","params":{"cmd":"job.start","args":{"target":"A"}}}` | 转发前端 `bridge.invoke()` 请求 |
| Plugin $\to$ Host | `rpc.result` | `{"jsonrpc":"2.0","id":2,"result":{"jobId":"J001"}}` | 返回 RPC 响应给前端 `Promise` |
| Plugin $\to$ Host | `event.emit` | `{"jsonrpc":"2.0","method":"event.emit","params":{"topic":"job.progress","payload":{"pct":50}}}` | 主动推流给前端 `bridge.subscribe()` |
| Plugin $\to$ Host | `host.action` | `{"jsonrpc":"2.0","method":"host.action","params":{"type":"draft_chat_prompt","prompt":"分析失败原因..."}}` | 仅预填对话助手输入草稿（需人工确认，防越权自动触发工具） |
| Host $\to$ Plugin | `system.shutdown` | `{"jsonrpc":"2.0","id":99,"method":"system.shutdown"}` | 宿主退出前通知插件收尾（超时强杀进程组） |

**架构师必核的 3 项并发与容错细节**：
1. **JSON-RPC 请求多路复用（严禁串行阻塞）**：`eb-plugin-ext-loader` 必须维护自增 `AtomicU64` 请求 ID 与 `PendingMap: HashMap<u64, Sender<Result>>` + 独立的 `stdout` 读取分派线程。即使某次 `rpc.invoke` 耗时较长，其他并发 RPC 与 `event.emit` 帧依然实时返回，绝不卡死管道；**仓内已有可参照实现**：`crates/plugins/eb-plugin-acp-agent` 的 `spawn_reader` + 自增 `next_id` 分派线程（`lib.rs`），M1.2 可直接沿用该模式而非从零设计；
2. **进程状态机与冷启动竞态**：维护 `Stopped -> Starting -> Ready -> Crashed(backoff)` 状态。`on_open` 首次点击时前端可能先于 `system.init` 响应到达，`rpc.invoke` 需在 `Starting` 阶段挂起等待 `Ready` 信号（超时如 5s 返回明确错误）；进程异常退出时向前端推送 `plugin.crashed` 事件并展示【一键重启插件】，不做无休止闪退重启风暴；
3. **二进制路径与权限约束**：`plugin.json` 中的 `backend.command` 与 `workbench.web_dir` 禁止包含 `..` 或指向插件根目录之外的路径，加载时统一经 `canonicalize().starts_with(&plugin_root)` 校验。

### 5.4 协议健壮性与信任模型（源码复核后补充）

独立发版周期意味着"宿主与插件版本错配"是常态而非异常。以下三条必须在链路打通时就定死，不能留到远期：

1. **握手双向协商版本与能力**：`system.init` 除 `host_version` 外必须下发 `protocol_version` 与宿主 `capabilities` 列表；插件回执需返回 `supported_protocol` 与自身必需能力。版本或必需能力不匹配时，宿主必须给出**显式提示并保持插件入口可见**（点开可看原因与升级指引），严禁静默失败或黑屏。
2. **单帧上限、超时与大载荷外置**：NDJSON 一行一帧，而 QA 场景载荷天然偏大（测试报告、SQL 解析结果、截图 base64）。必须定义单帧上限（建议 8MB 量级）与单次 RPC 超时；超过阈值的载荷改走临时文件引用而非内联，否则写端阻塞会连带卡死读线程（与 A6 的 stderr drain 属同源问题，但 A6 只覆盖 stderr 方向）。
3. **发现与信任模型显式化**：`~/.evobuddy/plugins/<id>/bin/` 下的二进制在用户点击导航图标时即被执行，本方案采用**本地信任模型**（不引入签名 / 哈希校验），但必须在文档与实现中显式声明；`EVOBUDDY_PLUGIN_DIRS` **仅在 debug 构建启用**，避免开发态挂载目录成为生产态提权面。

---

## 6. 桥接前端 `Desktop-Server_Architecture`（零原生 C/ObjC 侵入注入）

为了**避免修改 Linux `preview_helper_linux.c` 与 macOS `WKWebView` 的底层脚本注入代码**，三端统一由 **`plugin_web_server.rs`** 提供标准化注入脚本：
1. 插件前端打包时在 `index.html`（或由服务器动态拼接在 `<head>` 首位）引入 **`<script src="./__eb_bridge.js"></script>`**（实际解析为 `/t/<token>/plugins/<plugin_id>/__eb_bridge.js`，由 `plugin_web_server` 直接根据 URL 路径中的 `<token>` 和 `<plugin_id>` 生成，零 `Referer` 依赖与 `../` 路径风险）；
2. `__eb_bridge.js` 向 `window.__EVOBUDDY_BRIDGE__` 暴露标准 API：
   * **`invoke(cmd, args)`** $\to$ `fetch('./rpc', { method: 'POST', body: JSON.stringify({ cmd, args }) })`（自动处于同源 Capability 路径 `/t/<token>/plugins/<id>/rpc` 下，**无需额外拼接 `?token=`**）；
   * **`subscribe(topic, cb)`** $\to$ 复用插件级**单条**原生 `new EventSource('./events')`（首次订阅时建立，后续订阅只在本地 topic→回调表登记），按 `event: <topic>` 分发给回调；不得每次订阅都开新流，理由见 §4.3.2 的 1~2 条流预算；
   * **`onContextOpen(cb)`** $\to$ 监听 SSE `host.context_open` 事件（接收对话侧跳转参数）；
   * **`draftChatPrompt(prompt)`** $\to$ 触发宿主预填对话草稿（不再命名易产生误导的静默发送）。

**工程收益**：在当前工作区已建好的 `frontend/services/interfaces/qa.service.ts` 下，后续只需新增一个不到 100 行的 `frontend/services/impl/evobuddy/qa.evobuddy.service.ts` 并调整 `getQaServices()` 的探测顺序（`EVOBUDDY -> TAURI -> MOCK`），**EvoQA 的 4 大 React 视图无需修改任何 UI 代码即可直接作为 EvoBuddy 独立外部插件运行**。两点前提：① 接口层除 `runtimeKind: 'mock' | 'tauri'` 需扩展出 `'evobuddy'` 外无其它运行时耦合（现有 tauri 适配器仅 40 行，可作为规模参照）；② 浏览器基线须按"远期目标"第 1 条对齐，否则页面样式在 WebKitGTK 2.28 / WebView2 109 下不成立。

---

## 7. 独立工程插件参考实现实例（`evobuddy-ext-workbench-example`）

在正式把 `EvoQA` 接进来之前，建议先建立一个**极简的独立 Git 仓库参考实例 `evobuddy-ext-workbench-example`**，用不到 200 行核心代码把 Step 1 的所有新机制（独立仓库开发、外部目录发现、全宽工作台、`stdin/stdout` 异步推流、麒麟 Wayland/Win7 WebView 渲染）全部跑通。

### 7.1 独立工程目录结构
```text
evobuddy-ext-workbench-example/       # 完全独立的仓库，不依赖 EvoBuddy 源码
├── Cargo.toml                        # 只依赖 serde / serde_json（甚至无需引入 tokio）
├── plugin.json                       # 插件清单（直接拷贝至发布目录）
├── src/
│   └── main.rs                       # 外部后端二进制：读 stdin RPC + 开线程推流 event.emit
└── web/                              # 沿用 c2j/Yat-RVT 基线 (Vite 4 + React 18 + Tailwind v3)
    ├── package.json                  # browserslist: ["chrome 86"]
    └── src/
        └── App.tsx                   # 调用 window.__EVOBUDDY_BRIDGE__
```

### 7.2 最小 Rust 后端参考实现（`src/main.rs`）
```rust
use std::io::{self, BufRead, Write};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use serde_json::{json, Value};

fn write_frame(out: &Arc<Mutex<io::Stdout>>, frame: Value) {
    let mut guard = out.lock().unwrap();
    let _ = writeln!(guard, "{}", frame);
    let _ = guard.flush();
}

fn main() {
    let stdout = Arc::new(Mutex::new(io::stdout()));
    let stdin = io::stdin();

    for line in stdin.lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() { continue; }
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let id = req.get("id").cloned();
        let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");

        match method {
            "system.init" => {
                if let Some(id) = id {
                    write_frame(&stdout, json!({ "jsonrpc": "2.0", "id": id, "result": { "ok": true } }));
                }
            }
            "rpc.invoke" => {
                let cmd = req["params"]["cmd"].as_str().unwrap_or("");
                match cmd {
                    "job.start" => {
                        let task_name = req["params"]["args"]["name"].as_str().unwrap_or("demo");
                        let job_id = format!("JOB_{}", std::process::id());
                        if let Some(id) = id {
                            write_frame(&stdout, json!({ "jsonrpc": "2.0", "id": id, "result": { "jobId": job_id } }));
                        }
                        // 模拟后台长耗时任务向前端流式推送进度
                        let out_bg = Arc::clone(&stdout);
                        let name_owned = task_name.to_string();
                        thread::spawn(move || {
                            for pct in [25, 50, 75, 100] {
                                thread::sleep(Duration::from_millis(400));
                                write_frame(&out_bg, json!({
                                    "jsonrpc": "2.0",
                                    "method": "event.emit",
                                    "params": {
                                        "topic": "job.progress",
                                        "payload": { "jobId": job_id, "name": name_owned, "pct": pct }
                                    }
                                }));
                            }
                        });
                    }
                    _ => {
                        if let Some(id) = id {
                            write_frame(&stdout, json!({
                                "jsonrpc": "2.0", "id": id,
                                "error": { "code": -32601, "message": format!("unknown cmd: {cmd}") }
                            }));
                        }
                    }
                }
            }
            "system.shutdown" => {
                if let Some(id) = id {
                    write_frame(&stdout, json!({ "jsonrpc": "2.0", "id": id, "result": { "ok": true } }));
                }
                break;
            }
            _ => {}
        }
    }
}
```

### 7.3 最小 React 前端参考实现（`web/src/App.tsx`）
```tsx
import { useEffect, useState } from 'react';

interface Bridge {
  invoke<T = unknown>(cmd: string, args?: unknown): Promise<T>;
  subscribe(topic: string, cb: (payload: any) => void): () => void;
  draftChatPrompt(prompt: string): void;
}

declare global {
  interface Window {
    __EVOBUDDY_BRIDGE__?: Bridge;
  }
}

export default function App() {
  const [logs, setLogs] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string>('');

  useEffect(() => {
    const bridge = window.__EVOBUDDY_BRIDGE__;
    if (!bridge) return;
    return bridge.subscribe('job.progress', (ev) => {
      setLogs((prev) => [...prev, `[${ev.jobId}] ${ev.name}: ${ev.pct}%`]);
    });
  }, []);

  const handleStart = async () => {
    const bridge = window.__EVOBUDDY_BRIDGE__;
    if (!bridge) return;
    const res = await bridge.invoke<{ jobId: string }>('job.start', { name: 'Kylin-Smoke' });
    setJobId(res.jobId);
  };

  return (
    <div className="p-6 font-sans text-slate-900 bg-slate-50 min-h-screen space-y-4">
      <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg p-4">
        <div>
          <h1 className="text-lg font-semibold">外部独立插件参考工作台</h1>
          <p className="text-xs text-slate-500">运行模式：EvoBuddy Out-of-Process Workbench (Tailwind v3 / chrome 86)</p>
        </div>
        <div className="flex gap-2">
          <button onClick={handleStart} className="px-3 py-1.5 bg-blue-600 text-white text-sm rounded">
            触发后台推流任务
          </button>
          <button
            onClick={() => window.__EVOBUDDY_BRIDGE__?.draftChatPrompt(`请帮分析任务 ${jobId} 的日志`)}
            className="px-3 py-1.5 border border-slate-300 text-sm rounded bg-white"
          >
            预填到对话助手
          </button>
        </div>
      </div>
      <pre className="bg-slate-900 text-slate-100 p-4 rounded-lg text-xs font-mono min-h-[160px]">
        {logs.length ? logs.join('\n') : '等待点击触发后台推流...'}
      </pre>
    </div>
  );
}
```
> **注意**：`src/main.rs` 演示代码中 `thread::spawn` 在真实插件里应记录 `JoinHandle` 并在收到 `system.shutdown` 或 `stdin EOF` 时通知子任务/子进程退出并回收，不可裸留孤儿线程或子进程；同时前端 `vite.config.ts` 必须显式配置 `base: "./"`。

### 7.4 本地调试挂载命令（无需安装进系统目录）
开发态在独立工程编完 `cargo build --release`（基于 Debian 10 `glibc 2.28` 容器或 `cargo-zigbuild`）与 `npm run build` 后，直接用环境变量把目录挂给 EvoBuddy 即可联调：
```bash
EVOBUDDY_PLUGIN_DIRS=/path/to/evobuddy-ext-workbench-example cargo run --manifest-path /path/to/EvoBuddy/Cargo.toml
```

---

## 8. 分步落地计划与验收门禁（Step 1 执行清单）

按“先 EvoBuddy 插件底座 $\to$ 再接 EvoQA 框架 $\to$ 再填内容”的顺序，**Step 1（EvoBuddy 插件机制优化）** 拆解为 4 个可独立验收的里程碑：

| 里程碑 | 涉及仓库 | 核心改动内容 | 验收标准（Gate） |
| :--- | :--- | :--- | :--- |
| **M1.1 `eb-api` 契约扩展** | `EvoBuddy/crates/eb-api/` | 新增 `WorkbenchSpec`（含 `Directory`/`Embedded` 双态）、`PluginRpcHandler`、`EventEmitter`、`ProcessSupervisor` trait | `cargo test -p eb-api` 全绿；无任何 GTK 依赖引入 |
| **M1.2 进程监管与通用外部加载器** | `EvoBuddy/crates/eb/`<br>`eb-plugin-ext-loader` | 保留旧 `NavRow` 兼容并支持 `WorkbenchSpec`；实现 `ProcessSupervisor`（含 `stderr` drain）；实现带多路 `id` 复用与状态机的 `eb-plugin-ext-loader` | 并发 RPC 不阻塞；`stderr` 高频输出不死锁；宿主异常退出/Ctrl+C 时子进程 100% 回收 |
| **M1.3 多槽位 WebView 与 SSE 服务** | `EvoBuddy/crates/eb/src/plugin_web_server.rs`<br>`preview_host.rs` | 将全局单实例 `HOST` 改为多槽位 `WebSurfaceRegistry`；实现 `/t/<token>/plugins/<id>/*` 路径鉴权、独立 SSE 流连接池与 `__eb_bridge.js` 注入 | 多文件 Vite SPA 零 403；SSE 推流不占满 32 连接池；符号链接逃逸与跨源访问返回 403 |
| **M1.4 布局栈改造 + 独立参考实例联调** | `EvoBuddy/crates/eb/src/shell.rs`<br>`preview_helper_linux.c`<br>+ `evobuddy-ext-workbench-example` | `shell.rs` 复用 `outer/inner/stack` 切入全宽模式并保活 WebView；把 helper 判定从"只接受 2.28"放宽为"接受 2.28 及以上"，并配 Wayland XWayland / 托管子窗策略 | **在不重编 EvoBuddy 的前提下，挂载第 7 节独立参考实例，在麒麟（glibc 2.28）与 Win10 上跑通 `job.start` 流式推流与对话预填**。注意验收基线：Windows CI 当前只装 `gcc/gtk3/pkg-config/zip`（`build.yml:88-92`）、无 WebView2 SDK 且 `continue-on-error: true`（`:73`），WebView2 路径从未在 CI 中真实验证，Win10 验收需先补齐该依赖 |

> 完成 M1.1–M1.4 后，即可直接沿用同样的 `plugin.json + stdio JSON-RPC + web-dist` 规范进入 **Step 2（接入 EvoQA 框架）**，彻底做到两个工程完全独立迭代。

---

## 9. 对照 `c2j/EvoBuddy` 源码的红队自审核查表（Architect Review Checklist）

以下 8 项均已逐行对照 `EvoBuddy` 仓库现有代码完成前置消缺，确保架构师评审零盲区：

| 核查编号 | 源码对照点（`c2j/EvoBuddy`） | 发现的隐蔽坑 | 本设计已落地的防呆修正 |
| :---: | :--- | :--- | :--- |
| **A1** | `crates/eb/src/preview_helper_linux.c:60` & `preview_linux.rs:162-166`（`display_is_x11()`；`:93-98` 触发 fallback，最终落到 `preview_host.rs:92`） | 硬编码 `maj == 2 && min == 28` 会拒绝 `2.30+` WebKitGTK；且 XEmbed 禁止”父 Wayland + 子 X11”混用 | 改为接受 2.28 及以上；明确 L1（同走 X11/XWayland）与 L2（纯 Wayland 拉起宿主托管独立子窗），绝不混用协议 |
| **A2** | `crates/eb/src/preview_web.rs` / `preview_linux.rs` / `preview_panel.rs` | 三端目前都是 `static HOST` 全局单实例，且写死挂在 `detail`（Artifact 面板） | 改造为按 `SurfaceKey` 管理的多槽位 `WebSurfaceRegistry`，`Views::refresh` 时保活不重刷 |
| **A3** | `crates/eb/Cargo.toml` & `preview_web_server.rs` | `tokio` 刻意裁剪无 `net/process`；`preview_web_server` 是纯 `TcpListener`（用 `serde_json`、无 HTTP 框架），无 WS 解析且总连接上限 `32` | 保留零重型依赖原则，用 HTTP SSE（`EventSource`）替代 WS、分离长连接流池，并要求桥接层单流复用，避免卡死 32 短连接池 |
| **A4** | `preview_web_server.rs` + Vite SPA 静态资源 | Query `?token=...` 在多文件 Vite SPA 加载 `./assets/*.js` 时会丢失并报 403 | 升级为路径前缀 Capability URL（`/t/<token>/plugins/<id>/...`）+ Vite `base: "./"`，天然透传所有子资源 |
| **A5** | `preview_helper_linux.c` & `preview_panel.rs` | C 语言 Linux helper 未封装文档解析前 `UserScript` 注入 API | 由 `plugin_web_server.rs` 统一提供 `/t/<token>/plugins/<id>/__eb_bridge.js`，三端零原生注入代码差异 |
| **A6** | `eb-plugin-ext-loader` 管道 I/O | 串行读 `stdout` 会被慢 RPC 死锁；Windows 匿名管道 `stderr` 不排空会堵死插件进程 | 强制 `AtomicU64` 请求多路复用 + 独立 `stdout` 分派线程 + 独立 `stderr` 日志排空线程 |
| **A7** | `host.action` 与文件访问安全 | 恶意插件可利用软链接读宿主机文件，或通过 `sendToChat` 静默触发高权限本地工具 | `canonicalize` 防符号链接逃逸 + `nosniff`/`no-store`；`host.action` 仅限预填草稿（`draft_chat_prompt`） |
| **A8** | `.github/workflows/build.yml` (`windows-x86_64`) | EvoBuddy 当前 Windows 构建走 MSYS2 `UCRT64` 且自注 `Win7 is unresolved` | 明确 Win7 终端主力由基于 `Yat-RVT`（MSVC + WebView2 109）的独立 EvoQA 安装包覆盖，不强绑 EvoBuddy Win7 历史包袱 |

---

## 10. 源码复核修订记录

本文档早期版本的若干断言与 `c2j/EvoBuddy` 源码存在偏差。以下修订均基于对本地源码（workspace 版本 `0.7.39`）的逐条核对，`文件:行号` 可直接复查。核对范围仅限 EvoBuddy 宿主侧；EvoQA 自身不在本次核对范围内。

| 编号 | 原文表述 | 源码实际 | 修订位置 |
| :---: | :--- | :--- | :--- |
| **R1** | `NavRow` 仅携带 `unbuilt_route` | `crates/eb-api/src/contrib.rs:14-21` 有 `glyph` / `label` / `badge` / `unbuilt_route` 四字段 | §1.1 |
| **R2** | 点击后统一路由到 `Unbuilt` 提示页 | `shell.rs:1739-1790` 对 `Experts · Skills · Connectors` / `Scheduled` / `Library` 有硬编码特化内容 | §1.1 |
| **R3** | `preview_helper_linux.c` 第 50 行 | 实际在第 60 行（`webkit_is_228()` 起于第 46 行） | §4.4.1、A1 |
| **R4** | 承载 `libwebkit2gtk-4.0 >= 2.28` | `build.rs:47-60` 只 pkg-config `gtk+-3.0`，无 webkit 版本声明；运行时是"只接受恰好 2.28" | §1.4、§4.4.1、M1.4 |
| **R5** | `fall_back_to_native` 位于 `preview_linux.rs` | 位于 `crates/eb/src/preview_host.rs:92`；`preview_linux.rs` 侧是 `request_fallback`（`:93-98`）与 `display_is_x11()`（`:162-166`） | §1.4、A1 |
| **R6** | `preview_web_server.rs` 是"零依赖"架构 | 使用 `serde_json`（`:21`）并复用 `crate::preview_session`（`:31-36`），准确说法是"无 HTTP 框架依赖" | §4.3、A3 |
| **R7** | （未提及） | 现有 **Host 头白名单**（`:351-354`），非 `127.0.0.1:{port}` / `[::1]:{port}` 直接 `400 bad host` | §4.3.1 |
| **R8** | `subscribe(topic, cb)` 各自 `new EventSource` | 与 §4.3.2 的"每个插件 1~2 条 SSE 流"预算冲突；EvoQA 按 `runId` 动态建 topic 会立刻超额 | §4.3.2、§6 |
| **R9** | （未提及） | `preview_server.rs:27` 固定绑定 `127.0.0.1:39473` 且**无 Token**（URL 见 `:70-76`），`plugin_panel.rs:3-6` 硬编码的正是这两个面板 | §1.2 |
| **R10** | （未提及） | `crates/plugins/eb-plugin-acp-agent` 已有 `spawn_reader` + 自增 `next_id` 分派 + stderr 读取线程（`lib.rs:676-685`，仅 debug 启用、不落盘），M1.2 可直接参照 | §3.3、§5.3 |
| **R11** | （未提及） | `bridge.rs:159` 对子进程用 `Stdio::null()` 丢弃 stderr，与"强制 stderr drain"规则冲突 | §3.3 |
| **R12** | （未提及） | Windows CI 只装 `gcc/gtk3/pkg-config/zip`（`build.yml:88-92`）、无 WebView2 SDK，且 `continue-on-error: true`（`:73`），WebView2 路径从未在 CI 中验证 | §8 M1.4 验收基线 |

> 另：`eb-plugin-acp-agent` 与 `eb-plugin-nav` 在本文档中本就作为**已存在**组件被引用（§2、§3.4），无需更正；M1.2 的工作量应按"复用既有模式"而非"从零实现"估算。

