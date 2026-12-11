# EvoQA 总体架构、技术选型与商用合规设计

> **文档定位**：本文档定义面向测试人员的 AI 辅助长链路自动化与探索性测试平台（**EvoQA**）的顶层架构、技术栈选型、已有项目复用边界及商用许可证合规规范。

---

## 1. 设计目标与核心痛点映射

EvoQA 站在**专职测试人员（QA）**立场，重点解决企业级存量系统与复杂业务场景中的四大核心痛点：

1. **长链路“深层判真伪”痛点（痛点 A）**：一次测试不仅包含页面操作，还需先在数据库造数（Setup）、页面点击触发上下游调用、深入多个业务表与异步日志表做深层核验（Verify）、最后按血缘清理或归档数据防主键冲突（Teardown）。
2. **前一代互联网老旧系统 UI 适配痛点**：被测系统存在多层嵌套 `<iframe>`、JS 动态渲染假下拉框、表单组件强联动、`alert/confirm` 原生弹窗及非标表单提交响应。
3. **人机协同的资产沉淀痛点**：支持“人工点击录制片段 $\to$ Agent 加固/串联 $\to$ 单调调试 / 夜间无头批量执行”；同时利用夜间算力针对相似存量模块执行带安全围栏的探索性测试，蒸馏提纯后经人工审核收割为回归脚本。
4. **资产个人管理与团队流转痛点**：基于本地 `SQLite (WAL)` 管理个人运行账本、草稿与资产索引，支持脱敏提炼上传至 `OBS`（兼容 S3）共享，并支持下载团队资产二次完善后无冲突回传更新。

---

## 2. 四大核心架构原则

1. **内核与 UI 彻底解耦（UI-Agnostic `qa-core`）**：
   所有编排、数据库读写、AST 解析、Playwright 控制与 OBS 同步全部沉入纯 Rust 核心库 `qa-core`。桌面端（Tauri + React）、夜间无头跑批 CLI（`qa-runner`）、以及可选的 `EvoBuddy` ACP 协同时均调用同一套内核，避免逻辑写死在 UI 层。
2. **确定性优先，大模型只用在刀刃上**：
   日常回归与数据清理走**确定性脚本 + 参数化预编译模板**（快、稳、零 Token 开销）；大模型只负责：**历史 SQL/代码解析建档、录制脚本参数化加固、夜间探索路由决策、大段日志表异常归因、以及脚本失效后的定位器自愈 Diff**。
3. **禁止“假绿灯”，坚持多层硬软预言机（Multi-Layer Oracle）**：
   页面返回 200 或显示“提交成功”不代表案例通过，必须经过底层 HTTP/Console 异常捕获、DB 业务状态不变量、以及日志表错误语义判读。
4. **写库防灾铁律（Fail-Closed）**：
   绝不允许大模型运行时自由生成无约束 `DELETE / UPDATE / INSERT` 语句；全部写操作必须经 AST 护栏校验、动态 `run_id` 隔离、`SELECT COUNT(*)` 预演熔断，并通过 `hepta-dbcli` 审计落盘。

---

## 3. 总体系统拓扑

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                   交互与控制台层（Desktop-Server_Architecture）              │
│  [1] EvoQA Desktop (首期主选)          [2] EvoBuddy 协同入口 (可选)      │
│      Tauri v1 + React 单窗口桌面应用               通过 qa-acp-server       │
│      (零独立开浏览器；兜底: Chrome --app 窗)       触发或配置自定义 Agent    │
└──────────────────┬───────────────────────────────────┬─────────────────────┘
                   │ (Tauri IPC / Event)               │ (ACP / Agent Config)
                   ▼                                   ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                        核心引擎层：qa-core (Pure Rust)                        │
│  ┌─────────────────────┐  ┌──────────────────────┐  ┌───────────────────┐  │
│  │  四段式场景编排状态机  │  │   SQL AST 安全护栏    │  │  夜间探索蒸馏器     │  │
│  │ Setup->Run->Verify  │  │ ogsql-parser (Gauss) │  │  轨迹提纯/去重/     │  │
│  │ ->Teardown + Ledger │  │ datafusion-sqlparser │  │  反推 DB Verify     │  │
│  └──────────┬──────────┘  └──────────┬───────────┘  └─────────┬─────────┘  │
│  ┌──────────▼────────────────────────▼────────────────────────▼─────────┐  │
│  │  本地存储与云同步：SQLite (WAL) + OpenDAL (OBS) + 远端执行机调度器      │  └─────────────────────────────────────┬────────────────────────────────┘  │
└──────────────────┬─────────────────────┼───────────────────────────────────┘
                   │                     │ (WebSocket: 状态心跳 + CDP Screencast
                   │                     │  页面流/截图 + 远程接管键鼠事件)
                   ▼                     ▼
┌──────────────────────────────┐  ┌──────────────────────────────────────────┐
│ 本地执行层（按需）             │  │ 远端执行机节点 qa-runner-agent (宿主机/夜间) │
│ - hepta-dbcli (已全环境验证)  │  │ - Playwright + Midscene + Chrome/Headless│
│ - 本机 Chrome >=108 CDP 接管  │  │ - hepta-dbcli (同构/跨库验证)             │
└──────────────────────────────┘  └──────────────────────────────────────────┘
```

---

## 4. 工程技术选型与商用 License 合规清单

所有核心与第三方组件均经过核验，**严格限定商用友好协议（MIT / Apache-2.0 / Public Domain）**，显式排除 `AGPL-3.0` / `GPL` 等强传染协议及重资源框架（如明确排除 Electron）：

| 层次/能力 | 选定组件 | 开源协议 | 复用方式与角色说明 |
| :--- | :--- | :--- | :--- |
| **前端架构范式** | `c2j/Desktop-Server_Architecture` | 团队规范 | React 仅面向 `Service` 接口开发，`Mock / Tauri IPC / HTTP-Daemon` 运行时自动切换，组件零侵入 |
| **桌面容器 & 前端** | **主选**：基于 `c2j/Yat-RVT` 模板<br>(Tauri v1 + React 18 + Vite 4 + Tailwind v3)<br>**极端兜底**：`qa-daemon` + Chrome `--app=` | `MIT OR Apache-2.0` | **明确不使用 Electron**；复用 `Yat-RVT` 已在目标环境验证通过的 `webkit2gtk-4.0` + `Tailwind v3.3` + `browserslist: ["chrome 86"]` 兼容基线；启动即单桌面应用，不另开浏览器 |
| **Agent 接入方式** | 参考 `c2j/EvoBuddy` 自定义/调用模型规范 | `MIT` | 复用 EvoBuddy 的模型 Provider 配置与 ACP Agent 调用范式；对话入口按需与 EvoQA 协同 |
| **多库连接与执行底座** | `c2j/hepta-dbcli` | `MIT OR Apache-2.0` | 已验证在目标跨架构环境可用；只读 MCP 与 `--allow-write` 分离 + JSONL 审计 + `delta-diff` + `synth` |
| **GaussDB SQL 解析** | `c2j/ogsql-parser` | `MIT / Apache-2.0` | 解析 GaussDB / openGauss / 存储过程 / iBatis XML / Java 嵌入 SQL（并反推接口涉表清单） |
| **通用 SQL 解析** | `apache/datafusion-sqlparser-rs` | `Apache-2.0` | 解析 MySQL / PolarDB-X / 标准 PostgreSQL / DuckDB 的 DML 语法与 AST 改写 |
| **浏览器录制与执行** | `microsoft/playwright` | `Apache-2.0` | 支持本机 Chrome (`>= 108.0.5359.95`) CDP 接管，以及远端执行机无头回放 + `Page.startScreencast` 远程实时画面与操作回传 |
| **视觉定位兜底** | `web-infra-dev/midscene` | `MIT` | 主要部署于远端现代执行机（或可控环境）用于老系统跨层浮层/Canvas 坐标兜底与夜间探索 |
| **纯 HTTP 链路执行** | `Orange-OpenSource/hurl` | `Apache-2.0` | Rust 原生 HTTP 链式压测与变量传递（绕过页面直接验证/造数下游接口） |
| **本地库与云存储** | `rusqlite` / `apache/opendal` | `MIT` / `Apache-2.0` | 本地 SQLite WAL 存储；OpenDAL 统一 S3 协议对接华为云 OBS / MinIO |

> **明确避坑（禁止引入）**：Electron（慢且高内存占用）、`qodo-ai/qodo-cover`（`AGPL-3.0`）、Grafana Loki/Tempo/OpenObserve（`AGPL-3.0`）。  
> **合规定点提示**：`c2j/hepta-dbcli` 目前仅在 `Cargo.toml` 中声明了 `MIT OR Apache-2.0`，若随商业产品分发建议在其仓库根目录补齐标准 `LICENSE` 文件。

---

## 5. 推荐仓库目录结构（Monorepo）

```text
evo-qa/                               # 根目录直接对齐 c2j/Yat-RVT 约定，开箱兼容 tauri dev / build
├── index.html                        # 指向 /frontend/index.tsx
├── package.json                      # 前端构建与桌面脚本（打包阶段按 Yat-RVT 锁定 chrome 86）
├── vite.config.ts                    # alias 指向 ./frontend，watch 忽略 src-tauri/crates/sidecars
├── tsconfig.json                     # include: ["frontend"] + tsconfig.node.json
├── tsconfig.node.json
├── frontend/                         # [Yat-RVT 标准前端目录] React + Tailwind（遵循 Desktop-Server_Architecture）
│   ├── index.tsx                     # React 挂载入口
│   ├── App.tsx
│   ├── index.css
│   ├── api/tauri.ts                  # Tauri v1 invoke / event 轻量封装
│   ├── types/                        # env.d.ts + 领域类型重导出
│   ├── components/                   # 四大工作台视图组件
│   └── services/
│       ├── interfaces/               # 纯 TS Service 契约
│       ├── impl/mock/                # 独立前端 Mock 实现
│       ├── impl/tauri/               # [独立桌面版] Tauri v1 IPC + Event 实现
│       └── impl/evobuddy/            # [EvoBuddy 插件版] __eb_bridge / SSE 实现
├── src-tauri/                        # [Yat-RVT 标准 Tauri v1 桌面壳] EvoQA Desktop (Win7 / 离线独立版主入口)
│   ├── Cargo.toml                    # 依赖 crates/qa-core
│   ├── build.rs
│   ├── tauri.conf.json               # distDir: "../dist", beforeBuildCommand: "npm run build"
│   └── src/
│       ├── main.rs                   # Linux Wayland DMABUF 兼容注入 + ExitRequested 进程回收
│       └── lib.rs                    # Tauri Command 路由转发至 qa-core
├── crates/
│   ├── qa-core/                      # 纯 Rust 核心引擎（零 UI 依赖，被 src-tauri 与 evoqa-plugin 共用）
│   │   ├── src/engine/               # 四段式状态机、异步轮询、并发调度、Debug断点
│   │   ├── src/sql_guard/            # SqlAstGuard trait (ogsql-parser + datafusion-sqlparser)
│   │   ├── src/db_bridge/            # hepta-dbcli CLI/MCP 调度封装与 Run Ledger 账本
│   │   ├── src/browser_rpc/          # 本地 Sidecar 与远端 Runner WebSocket/CDP 视图流代理
│   │   ├── src/storage/              # SQLite WAL 持久化 + OpenDAL OBS 同步与三方冲突检测
│   │   └── src/agent/                # 参考 EvoBuddy 自定义/ACP 方式调用大模型（加固/归因/蒸馏）
│   ├── evoqa-plugin/                 # [EvoBuddy 外部插件入口] stdio JSON-RPC 2.0 产出 bin + plugin.json
│   ├── qa-runner-agent/              # 远端执行机/夜间宿主机守护程序（状态上报 + CDP Screencast）
│   ├── qa-daemon/                    # [按需/兜底] 轻量 HTTP/WS 守护进程（支撑 Chrome --app 独立窗）
│   └── qa-acp-server/                # [可选] ACP 适配器，供 EvoBuddy 对话接入
├── sidecars/
│   └── browser-driver/               # Node Sidecar：Playwright (Apache-2.0) + Midscene (MIT)
│       ├── src/recorder.ts           # codegen / CDP 接管 + HAR/Dialog 锚点捕获
│       ├── src/runner.ts             # flow 执行、断点暂停、Midscene 视觉降级、Trace 输出
│       ├── src/screencast.ts         # CDP Page.startScreencast 推流 + 远程键鼠输入转发
│       └── src/explorer.ts           # 夜间定向探索与高危动作黑名单拦截
└── docs/                             # 本设计文档目录
```

---

## 6. 进程生命周期与跨端安全边界

1. **Sidecar 孤儿进程防护**：`src-tauri`（`EvoQA Desktop` Tauri `RunEvent::ExitRequested`）、`evoqa-plugin`（EvoBuddy `ProcessSupervisor`）或远端 `qa-runner-agent` 退出/崩溃时，Rust `Drop` 必须向 `browser-driver` 发送优雅退出信号并强制回收整个进程组（Linux `PR_SET_PDEATHSIG` / Windows Job Object），避免后台残留 Chromium。
2. **`hepta-dbcli` 子进程边界隔离**：`qa-core` 通过受控子进程调用 `hepta_dbcli`：Verify 阶段复用常驻 `mcp` stdio 子进程确保严格只读；Setup/Teardown 阶段按单次显式传参 `--allow-write` 调用，完整保留读写门禁与独立 JSONL 审计账本。
3. **React 与后端隔离**：前端页面严禁直接拼装 SQL、直连数据库或直调 OBS；所有凭证（DB 密码、OBS AK/SK、系统测试账号）统一托管于本地受控配置/OS Keychain，React 仅能看到逻辑连接别名（如 `core_order_db`）。

---

## 7. 目标运行环境与构建兼容基线（已锁定决策）

1. **目标终端矩阵**：
   * **Linux**：`x86_64` 与 `arm64`（麒麟 + Wayland，`glibc >= 2.28`，老旧 `WebKitGTK`，系统预装浏览器内核 `Chrome >= 108.0.5359.95`）；
   * **Windows**：`Windows 10` / `Windows 7` on `x86_64`；
   * **远端夜间/代跑宿主机**：现代 Linux（x86_64 / arm64）服务器，承担夜间批量探索与重型 Playwright 执行。
2. **Rust 编译基线**：所有 Linux Rust 产物必须在 `glibc 2.28` 基线容器（Debian 10 / Rocky 8）或通过 `cargo-zigbuild` 指定 `--target *-unknown-linux-gnu.2.28` 构建，严禁高版本 glibc 环境直接裸编分发。
3. **桌面应用单窗打包策略（直接复用已验证的 `c2j/Yat-RVT` 基线）**：
   * **复刻 `Yat-RVT` 已验技术栈**：采用 **Tauri v1 (`1.x`) + `libwebkit2gtk-4.0-dev` + `libsoup2.4-dev`** 链接方案，直接沿用其经过目标环境实测的 `linux-arm64` / `linux-x64` / `windows-x64` 打包矩阵；
   * **编译容器提醒**：`Yat-RVT` 原 CI 跑在 `ubuntu-22.04`（glibc 2.35），EvoQA 引入 `rusqlite`、`tokio`、`opendal` 等重型 Rust 依赖后，Linux CI 建议切换为 **Debian 10 (`glibc 2.28`)** 或 `cargo-zigbuild` 钉死 `.2.28` 目标，避免编出高版本 glibc 符号；
   * **麒麟 Wayland 与 Win7 离线加固**：在 `src-tauri/src/main.rs` 开头按需注入 `WEBKIT_DISABLE_DMABUF_RENDERER=1` 预防 Wayland 合成黑屏；未预装 WebView2 的 Win7 机器通过 `fixedRuntime` 打包 WebView2 109；
   * **极端情况备用通道**：保留 `qa-daemon` + 系统 Chrome `--app=` 单窗模式及 `Desktop-Server_Architecture` `impl/http/` 作为零成本兜底。
4. **前端 CSS / JS 兼容红线（沿用 `Yat-RVT` 降级策略）**：
   * 正式落地到 `Yat-RVT` 工程时，保持 **`Tailwind CSS v3` + `PostCSS/Autoprefixer` + `browserslist: ["chrome 86"]`**（避免引入 Tailwind v4 默认 `oklch()` 等现代特性，确保老 `WebKitGTK`、Chrome 108 与 WebView2 109 稳定渲染）。
5. **浏览器自动化兼容策略**：
   * 本地模式支持通过 CDP 直接接管终端已安装的 Chrome 108+（避免老环境拉不起新版自带 Chromium）；
   * Win7 / 复杂视觉探索场景一键透明调度至**远端宿主机 (`qa-runner-agent`)** 执行，本地实时看状态、截图流并接管键鼠操作。


