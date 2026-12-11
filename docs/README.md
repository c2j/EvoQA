# EvoQA 系统设计文档总览与自审报告

> **定位**：站在专职测试人员（QA）视角设计的 AI 辅助长链路测试、老系统录制加固、夜间探索孵化与团队资产流转平台。  
> **统一命名体系**：对话宿主平台统一称为 **EvoBuddy**；本测试工作台与独立外部插件统一称为 **EvoQA**（仓库名与插件 ID 为 `evo-qa`，独立桌面发行版如 Win7 离线包称为 **EvoQA Desktop**，本地数据目录 `~/.evo-qa/`，深链协议 `evoqa://`）。

---

## 一、设计文档目录

| 编号 | 文档 | 核心内容 |
| :---: | :--- | :--- |
| **01** | [总体架构与合规设计](./01_architecture_overview.md) | `qa-core` 与三端拓扑、`Desktop-Server_Architecture` 结合方式、`hepta-dbcli` / `EvoBuddy` 复用边界、全栈商用友好 License 清单 |
| **02** | [核心引擎、Scenario Spec 与 Run Ledger](./02_core_engine_and_specs.md) | `Setup -> Run -> Verify -> Teardown` 状态机、`Fixture/Scenario Spec` YAML、双引擎 SQL AST 护栏（`ogsql-parser` + `datafusion-sqlparser`）、Run Ledger 血缘防冲突 |
| **03** | [浏览器 Sidecar、老系统适配与夜间探索](./03_browser_sidecar_and_exploratory.md) | Playwright + Midscene JSON-RPC 协议、多层嵌套 `iframe` / 动态下拉 / `alert` 捕获、人工录制加固、夜间探索蒸馏提纯与晨间收割台 |
| **04** | [SQLite DDL、OBS 协同与前端契约](./04_storage_obs_and_frontend_contract.md) | 四类数据分层、SQLite WAL 六表 DDL、`OpenDAL` OBS 资产包与三方冲突检测、React `Service` 接口与流式订阅契约 |
| **05** | [界面设计规范与 EvoBuddy 协同线框图](./05_ui_design_and_wireframes.md) | `EvoBuddy` 对话壳与 `EvoQA` 工作台线框关系图，以及四大核心视图交互结构 |
| **06** | [第一步：EvoBuddy 插件机制优化设计](./06_evobuddy_plugin_upgrade.md) | 确立**独立工程 + 进程外插件**标准，基于 `c2j/EvoBuddy` 源码设计 `eb-api` 工作台接管、`eb-plugin-ext-loader`（`plugin.json` + `stdio` JSON-RPC）与独立插件参考实例 |

---

## 二、分期实施路线图（步步为营：底座 $\to$ 框架 $\to$ 内容）

1. **Step 1：EvoBuddy 插件机制优化（前置底座）**
   * 按 [`06_evobuddy_plugin_upgrade.md`](./06_evobuddy_plugin_upgrade.md) 升级 `eb-api`（支持 `Embedded`/`Directory` 双态 `WorkbenchSpec`、`PluginRpcHandler`、`EventEmitter`、`ProcessSupervisor`）；
   * 改造 `crates/eb` 宿主：新增通用外部加载器 `eb-plugin-ext-loader`（解析 `plugin.json` + `stdio` JSON-RPC 2.0）；`shell.rs` 支持工作台全宽模式与可折叠对话抽屉；
   * 落地独立工程参考实例 `evobuddy-ext-workbench-example`，不重编 EvoBuddy 跑通跨平台挂载、流式推流与对话联动。
2. **Step 2：接入 EvoQA 框架（独立工程双壳骨架）**
   * 创建独立的 `evo-qa` 仓库：`qa-core` 空壳状态机 + 独立插件入口（产出 `plugin.json` / `evoqa-plugin` / `web-dist` 供 EvoBuddy 按需拉起）+ 基于 `Yat-RVT`（Tauri v1）的独立桌面外壳（`EvoQA Desktop`）；
   * 在现有 `frontend/services/` 下新增 `impl/evobuddy/`，并完善 `impl/tauri/` 与 `src-tauri/` 联调，把已完成的四大 React 工作台视图原封不动接入，跑通全链路 Mock/假数据驱动。
3. **Step 3：填充 EvoQA 核心内容（逐模块点亮业务能力）**
   * **3A（执行与数据闭环）**：接入 `hepta-dbcli`、`ogsql-parser` / `datafusion-sqlparser` AST 护栏、`Run Ledger` 账本及 `browser-driver`（Playwright 录制加固与断点接管）；
   * **3B（团队协同与远端算力）**：接入 `OpenDAL`（OBS 脱敏与三方合并）、`Midscene` 视觉兜底、夜间探索收割台、以及 `qa-runner-agent` 远端执行机（CDP Screencast 实时查看与远程操作）。

---

## 三、架构自审报告（Self-Audit Log）

在完成 5 份核心设计文档后，围绕**一致性、安全性、跨端环境基线与商用合规**进行了交叉核验，并已将发现的隐患直接回写修正至对应文档：

| 审查项 | 发现的潜在漏洞 / 风险 | 已落地的修正方案 | 对应位置 |
| :--- | :--- | :--- | :--- |
| **1. 联合主键与字段超长风险** | 初稿 `run_ledger` 仅支持单列 `pk_column`，且归档模板拼接 `_ARC` 后缀在 `VARCHAR(32)` 老表极易报错或触犯外键 | 升级为 `pk_columns / pk_json` 支持联合主键；采用紧凑 `8` 位隔离码并限制 `max_len`，归档优先使用逻辑删除标记字段 | `02` §2.1 & §2.2、`04` §1.2 |
| **2. 扁平脚本无法精准打断点与局部切视觉** | `browser-driver` 若直接执行整段原始 Playwright 代码，无法暂停等待人工接管或对单步切 Midscene | 引入标准化 `step(stepId, fn)` 包装块约定，在每个步边界统一挂接断点阻塞、接管恢复与视觉兜底 | `03` §1.2 |
| **3. `hepta-dbcli` 集成编译耦合** | 直接 Rust 源码链接 `hepta-dbcli` 会拖入重度依赖，且削弱独立写闸门 | 明确通过受控子进程调用（Verify 走 `mcp` 只读子进程，Setup/Teardown 走 `--allow-write` CLI），完整保留进程边界与 JSONL 审计 | `01` §6 |
| **4. OBS 上传半成品与 SQLite 外键顺序冲突** | 若先改 `meta.json` 再传 `bundle.tar.gz` 会导致其他客户端拉取 404；下载若先插 `asset_deps` 会触发外键约束报错 | 强制“先传不可变 `v(V+1)` 包 $\to$ 最后 `If-Match: ETag` CAS 写 `meta.json`”；下载按拓扑序先子依赖、后父资产、最后写 `asset_deps` | `04` §2.3 |
| **5. 商用 License 传染排查** | 同类开源测试/日志生态混杂大量 `AGPL-3.0`（如 `qodo-cover` / Loki / Tempo），误引入将造成商用合规隐患 | 全套设计严格限定 `MIT / Apache-2.0 / Public Domain`，明确排除 Electron 与 `AGPL-3.0` 组件，提醒 `hepta-dbcli` 补齐 `LICENSE` | `01` §4 |
| **6. 老系统跨层浮层与非标响应** | 多层嵌套 `iframe` 内弹窗挂在顶层 `body`、以及老系统的 `window.alert()` 吐单号容易被常规前端测试框架漏掉 | 确立 Playwright `frameLocator` + `waitForResponse` 为主、跨层随机浮层单步切 Midscene 视觉坐标、并用 `page.on('dialog')` 统一抽锚点 | `03` §2 |
| **7. Win7 / 麒麟 Wayland / glibc 2.28 桌面单窗兼容** | 要求不另起外部浏览器、不用 Electron，而老 `WebKitGTK`（Wayland 黑屏/缺 `oklch`）与 Win7 WebView2 易踩坑 | 主选 **Tauri v1**（`glibc 2.28` 可编译、`WEBKIT_DISABLE_DMABUF_RENDERER=1`、Win7 附带 WebView2 109 离线包、CSS/JS 降级编译）；增设远端宿主机并配 CDP `Screencast` 实时页面流与接管 | `01` §7、`03` §5、`04` §3 |

