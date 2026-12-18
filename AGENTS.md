# AGENTS.md — EvoQA

基于 EvoBuddy 的测试工作台（Tauri + React/TypeScript 前端 + `src-tauri` Rust 后端 + `plugin/` EvoBuddy 插件 + `docs/` 设计文档）。

任何 agent 在本仓库工作时遵守以下规则。

## 项目定位与集成约束

1. **EvoQA 是 EvoBuddy 的下游**：插件（`plugin/`）与集成跟随 EvoBuddy 的发布与协议版本；EvoBuddy 的协议/schema 变更（见 EvoPlugin-Spec 仓库）必须在本仓库评估影响
2. **不得修改 EvoBuddy 仓库**来适配本仓库——集成问题向上游反馈
3. `docs/06_evobuddy_plugin_upgrade.md` 是升级边界文档——插件协议升级前先读

## 技术栈与架构

4. 前端：React + TypeScript + Vite（`frontend/`、`vite.config.ts`）；后端：Tauri（`src-tauri/`）；Agent 能力：`@google/genai`（注意其凭据管理与费用——不提交任何 key）
5. **密钥安全**：API key 只经环境变量/`.env`（`.env` 必须在 `.gitignore`）；绝不提交到仓库、绝不硬编码进源码/测试/日志
6. 遵循 `docs/` 下的架构文档（01 架构总览 → 02 核心引擎 → 03 browser sidecar → 04 存储与前端契约 → 05 UI 设计 → 06 插件升级）

## 测试与验证

7. **对抗探针**：涉及外部输入（LLM 响应、文件、用户数据）的路径按敌意输入设计——LLM 输出不信任（prompt 注入面）、文件上传校验（类型/大小/路径）
8. 密钥与凭据：不 echo、不写入日志、不在错误信息中泄露
9. 前端测试 + `src-tauri` 测试全绿后才输出完成；构建（`npm run build` / tauri build）无错误

## 执行纪律

10. **完成判定以磁盘为准**：TASK-DONE 前 `git status` 与声明一致
11. 不 commit/push（除非任务明确要求）；提交前自查 git status 无本地配置（node_modules、dist、.env 等必须在 .gitignore）
12. 报告中的每句声明与 diff 严格一致
13. 依赖变更（package.json/Cargo.toml）必须说明理由并跑 lockfile 更新
14. 遵守工作区根 AGENTS.md 的三方分工协议（如在该多仓库工作区内协作）：实施 qoder / 审核 CodeBuddy / 编排 opencode
