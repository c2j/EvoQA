# 浏览器 Sidecar、老系统适配与夜间探索孵化设计

> **文档定位**：定义 `qa-core` 与 Node Sidecar（`Playwright` + `Midscene`）的通信协议、老一代互联网应用（多层嵌套 `iframe` / JS 动态下拉框 / 表单联动）的录制加固方案，以及夜间算力探索性测试与人工审核收割机制。

---

## 1. Browser Sidecar 架构与 JSON-RPC 通信契约

Rust 核心引擎通过 `stdin/stdout` 换行分隔 JSON-RPC 2.0 驱动 Node.js Sidecar（`sidecars/browser-driver`），彻底避免暴露额外端口风险，且随父进程退出自动销毁。

### 1.1 核心 RPC 方法清单

| 方法名 | 入参摘要 | 返回/流式事件 | 用途说明 |
| :--- | :--- | :--- | :--- |
| `record.start` | `start_url`, `auth_state?`, `capture_url_filters[]` | 立即返回 `session_id`；实时推送 `recorded_action` 与 `captured_network` 事件 | 拉起有头浏览器开始人工点击录制，同步旁路抓取 XHR/Fetch/Form 响应与 `alert` 弹窗 |
| `record.stop` | `session_id` | `raw_flow_ts`, `har_summary[]`, `dialogs[]` | 结束录制，返回原始 Playwright 代码片段与捕获到的业务接口候选锚点 |
| `flow.run` | `flow_id`, `script_text`, `inputs{}`, `capture_rules[]`, `headed`, `debug_breakpoints[]`, `enable_midscene_fallback` | 实时推送 `step_start`, `step_pass`, `step_pause`, `network_hit`, `console_error`；结束返回 `outputs{}`, `trace_zip_path` | 执行已加固的 `.flow.ts` 片段，抽取 `order_no / trace_id`，遇到定位器超时按配置切 Midscene 兜底 |
| `flow.resume` | `session_id`, `action` (`continue` / `step_over` / `abort`) | 继续执行并推送事件 | 人工在有头浏览器接管处理完验证码/异常弹窗后交回控制权 |
| `explore.run` | `seed_flow?`, `target_url`, `max_steps`, `forbidden_keywords[]`, `run_id`, `vlm_config` | 推送探索轨迹；结束返回 `raw_trajectory`, `hit_endpoints[]`, `filmstrip_paths[]`, `detected_errors[]` | 夜间无人值守定向探索，受安全黑名单约束 |
| `system.shutdown` | 无 | `ok` | 优雅关闭 BrowserContext 与 Chromium 进程 |

### 1.2 Flow 步骤化包装约定（支撑断点、接管与单步视觉兜底）
所有录制并加固后的 `.flow.ts` 均采用 Sidecar 注入的标准化 `step(stepId, fn)` 包装块组织（而非自由不可控的扁平脚本）：
```ts
export default async function ({ page, step, inputs, midscene }: FlowCtx) {
  await step('select_region_dropdown', async () => {
    // 1. 进入该步前检查 debug_breakpoints；若命中则推送 step_pause 并阻塞等待 flow.resume
    // 2. 执行 Playwright frameLocator + waitForResponse 动作
    // 3. 若定位超时且启用 enable_midscene_fallback，自动在该 step 边界切换 Midscene 视觉点击兜底
  });
}
```
这种结构使 Rust 端无需介入 JS AST 断点调试，即可精确在任意业务步骤前暂停、允许人工在浏览器接管操作后无缝续跑。

---

## 2. 针对“老一代互联网遗迹”的专项适配设计

企业存量老系统（如 JSP / Struts / ExtJS / jQuery EasyUI / 老旧门户）常见三大自动化杀手，Sidecar 内置统一辅助库（`legacy-helpers.ts`）予以固化解决：

### 2.1 多层嵌套 `<iframe>`（含随机动态 Frame ID & 顶层跨层浮层）
* **优先方案（Playwright `frameLocator` 惰性链）**：录制与加固阶段绝不缓存 `ElementHandle` 或写死动态 `frame[id="ext-gen102"]`，而是生成惰性链式定位（优先 `name` / `src` URL 片段 / `title` 等稳定属性，如 `page.frameLocator('iframe[src*="orderList"]').frameLocator('iframe[name="detailFrame"]')`），每次执行实时穿刺，无惧内层 frame 局部重载。
* **跨层随机浮层兜底（Midscene 纯视觉坐标模式）**：老前端框架常出现在第 3 层 `iframe` 点开下拉框，下拉列表却动态挂载到最外层 `top.document.body` 的情况。当 Playwright 定位超时时，仅对该失败步骤自动降级调用 `Midscene` 对整页光栅化截图直接视觉识别坐标点击——完全无视底层 DOM 嵌了几层 frame。

### 2.2 JS 动态渲染假下拉框与表单强联动
* **AJAX 联动绑定**：老系统“选省加载市 / 选大类联动子表单”经常靠 `onchange` 发异步请求并清空重建下级组件。录制加固器识别到点击前后存在字典 XHR 请求时，自动生成并发等待模板：
  ```ts
  await Promise.all([
    page.waitForResponse(r => r.url().includes('/dict/subItems') && r.status() === 200),
    frame.getByRole('textbox', { name: '业务大类' }).click(),
  ]);
  ```
* **完整键鼠事件触发**：禁止用 `evaluate` 直接篡改 `input.value`，强制使用真实点击、键盘输入及 `press('Tab')` 触发 `focus -> input -> change -> blur` 老式脚本事件链。

### 2.3 非标响应锚点与原生 `alert/confirm` 弹窗捕获
* 老系统往往用 `window.alert("受理成功，单号: ORD2026...")` 吐出单号，或用 Form POST 返回一段 HTML / 302 重定向 URL。
* Sidecar 默认挂载三重监听器，所有流式触发命中即写入 `Run Context`：
  1. `page.on('dialog')`：自动捕获弹窗文本（支持正数/正则抽取 `order_no`）并按策略自动 `accept()`；
  2. `page.on('response')`：支持 JSONPath、Response Header（如 `X-Trace-Id`）、URL Redirect `Location` 参数及正则从 HTML 文本提取锚点；
  3. `page.on('console')` / `page.on('pageerror')`：实时收集前端 JS 未捕获异常与 5xx 响应，作为 L1 硬预言机证据。

---

## 3. “人工录制 + Agent 加固与修复”闭环

```text
[测试人工操作老页面] ──(record.start/stop)──► [原始动作代码 + HAR响应列表]
                                                      │
                                                      ▼  (Agent Hardener 加固)
   1. 抽取硬编码输入 -> {{inputs.xxx}}（对接 Setup 变量）
   2. 替换易碎随机 ID -> 语义/相对定位 + 补全 waitForResponse 联动等待
   3. 弹窗/响应锚点推荐 -> 绑定为 {{outputs.order_no / trace_id}}
                                                      │
                                                      ▼
                            [沉淀为可复用 Flow 积木 (存入 SQLite assets)]
```

### 3.1 失败后的 Agent 脚本自愈（Healer）
当已入库 `Flow` 在夜间回归或白天单调时因前端微调报错（非业务 Bug）：
1. 采集报错瞬间的 **Playwright `trace.zip` + 失败前最后完整 DOM/Frame 快照 + 截图**；
2. Agent 定位到失效行，调用视觉辅助（或分析更新后的 DOM 属性）生成新定位器；
3. 生成**仅修改失效步骤的最小 Patch Diff**（与试跑通过证明）推给 `EvoQA` 界面，由人工点击【Accept 合入】更新版本，不擅自篡改生产回归脚本。

---

## 4. 夜间算力“探索性测试与孵化工厂”（Exploratory Harvester）

充分利用夜间空闲算力，针对存量老系统批量孵化自动化脚本，但通过**定向探索 + 轨迹蒸馏 + 三重防垃圾门禁**保证第二天早上交给人工审核的“全是干货”。

### 4.1 两种面向“相似存量模块”的定向探索策略
1. **标杆母本横向迁移（Sibling Exploration）**：测试在白天仅人工录制 1 个典型菜单（如《A 类申请单提交》）作为 `seed_flow`；夜间调度器指定同系统的 B/C/D 相似菜单目录，让探索 Agent 参考母本的“交互节奏、下拉处理方式与提交成功特征”，横向探索跑通同类表单流程。
2. **联动边界变异探索（Combinatorial Edge Exploration）**：基于已有成功 `Flow`，在夜间尝试不同的动态下拉框组合、必填项缺失校验、超长/特殊字符拦截，补全人工没时间穷举的分支。

### 4.2 安全围栏（Nightly Sandbox Guardrails）
* **高危动作黑名单**：在探索指令与 Sidecar 点击前拦截层强制配置敏感词（`删除`、`清空`、`作废`、`注销`、`生产同步`、`重置全部`），命中时**只截图记录“发现高危操作入口”并跳过点击**；
* **前缀隔离**：探索输入的所有文本/业务标题统一注入 `QA_EXP_<run_id>` 前缀，防止污染人工测试数据。

### 4.3 轨迹蒸馏提纯（Trajectory Distiller）与三重价值门禁
探索引擎运行结束后，严禁把“绕弯试错的 AI 探索路径”直接存成脚本，必须进入自动化后处理流水线：

```text
[原始探索轨迹 (含试错/视觉点击)]
       │
       ▼  1. Distiller 提纯器
  - 剪枝无效回退与重复操作，保留最短有效路径
  - 视觉坐标尽量反查 DOM/frameLocator 回填为确定性 Playwright 代码
  - 结合捕获接口 URL -> 调用 ogsql-parser (源码) 或 delta-diff (库表变化) 反推 Verify 草案
       │
       ▼  2. 三重过滤门禁（未过全部直接淘汰或转 Bug 线索）
  [Gate 1 新颖性去重]：对比已有资产接口序列与页面状态指纹，高重复度直接丢弃
  [Gate 2 脱 AI 稳定重放]：纯 Playwright 无头连续执行 2 遍均通过（防 Flaky）
  [Gate 3 有效信号判定]：覆盖新模块/分支 OR 触发新库表写入 OR 捕获 5xx/Console 报错
       │
       ▼  3. 写入本地 SQLite `explore_drafts` 等待早间审核
```

### 4.4 晨间“人工审核收割台”极简体验
早上测试人员打开 EvoQA 的【待收割队列】，每条候选脚本仅呈现：**① 新颖性标签与重放次数（`2/2 PASS`）② 4~6 张关键节点胶片缩略图 ③ 自动反推的接口与 DB 涉表变动摘要**。测试无需逐行读源码，只需一键选择：
* **【批准入库】**：正式提炼写入本地 `assets`（可随后推上 OBS）；
* **【一句话微调入库】**：如补充一句“校验 `t_apply.status = 'AUDIT'` 并加归档清理”，由 Agent 补全后入库；
* **【舍弃】**：移出队列并可选记录负向排除规则，防止下晚重复探索无效页面。

---

## 5. 远端执行机实时查看/接管与麒麟 Wayland 本地适配

### 5.1 远端执行机（`qa-runner-agent`）实时页面查看与远程操作
为支持测试人员从 Win7/老麒麟办公机调度远端现代宿主机运行，并像看本地浏览器一样实时排障与接管，采用 **轻量 CDP Screencast + 键鼠转发**（无需在执行机安装重量级 GPL VNC 服务端与桌面环境）：

```text
[EvoQA 前端工作台]  <==== WebSocket 二进制帧 / 控制事件 ====>  [远端 qa-runner-agent]
  - 节点状态心跳 (CPU/Mem/Slot)                                      │
  - 实时页面画布 <canvas>/<img>                                      ▼
  - 鼠标点击 / 键盘输入 / 滚轮   ──── Input.dispatch* ────►  [Playwright CDPSession]
  - 暂停时拉取高清单帧截图        ◄─── Page.startScreencast ──  (Headless Chromium)
```

1. **状态监控协议**：执行机每 `2s` 上报节点心跳（`node_id`、OS/架构、CPU/内存负载、并发槽位占用、当前 `run_id` 与正在执行的 `step_id`）。
2. **动态画面与高清截图双模**：
   * 正常跑批/观察期：开启 `Page.startScreencast`（低码率 JPEG 帧流 `1~5 FPS` 节流推送，对执行机 CPU 消耗极低）；
   * 命中断点暂停或手动点击【高清抓拍】时：触发 `Page.captureScreenshot` 下发无损/高清晰度截图，并高亮当前失效元素框。
3. **远程断点人工接管**：用户在 EvoQA 画面画布上的点击、输入和快捷键，按等比视口坐标换算后通过 `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` 实时透传给远端无头 Chromium；接管处理完（如过验证码/选特殊控件）点【交回继续】即可触发 `flow.resume`。

### 5.2 麒麟（Kylin）+ Wayland + Chrome `>= 108.0.5359.95` 本地执行策略
* **优先 CDP 接管系统 Chrome**：老 Linux 与 Win7 本机如需直接录制或有头单调，支持通过 `chromium.connectOverCDP` 连接系统已预装并开启 `--remote-debugging-port` 的 Chrome `>= 108.0.5359.95`（或 Win7 Chrome 109），彻底避免下载自带新版 Chromium 因缺 `glibc 2.29+` 报错。
* **Wayland 安全边界规避**：Wayland 禁止跨进程任意抓屏与伪造系统级全局键鼠坐标，因此本机录制与回放严格限定走 **Playwright DOM / CDP 协议通道**；纯视觉坐标兜底（`Midscene`）默认优先调度至远端标准执行宿主机（或 XWayland / Xvfb 容器）运行。

