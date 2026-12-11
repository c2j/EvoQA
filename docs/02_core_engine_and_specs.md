# 核心引擎、Scenario Spec 与 Run Ledger 规范

> **文档定位**：定义 EvoQA 解决“长链路 + 前置造数 + 跨库/日志核验 + 清理防冲突（痛点 A）”的核心执行状态机、DSL 剧本格式、双引擎 SQL 安全护栏及数据血缘账本机制。

---

## 1. 四段式场景生命周期状态机

EvoQA 将任意长链路业务场景抽象为标准四段式生命周期，并引入跨阶段的 **Run Context（变量上下文）** 与 **Run Ledger（数据血缘账本）**：

```text
 [1. Setup 前置造数] ──► [2. Run 页面/接口执行] ──► [3. Verify 跨库/日志核验] ──► [4. Teardown 清理/归档]
         │                        │                           │                            ▲
         │ 登记前置主键            │ 捕获业务单号/trace_id       │ 追加衍生主键                │
         ▼                        ▼                           ▼                            │
  Run Context (内存变量)    Run Context (ui.order_no)   Run Ledger (SQLite 持久账本) ──────┘
```

### 1.1 状态流转与断点/容错语义

| 阶段 | 执行模式 | 失败默认策略 | Run Ledger 行为 |
| :--- | :--- | :--- | :--- |
| **Init** | 生成全局唯一 `run_id`（如 `QA20261210_0842_A1F3`）并注入动态隔离变量 | 立即中止，不产生脏数据 | 在 `runs` 表创建运行记录 |
| **Setup** | 调用 `Fixture Spec` + `hepta-dbcli --allow-write`（或造数 Hurl 接口） | 中止后续步骤；执行**已插入部分的逆序回滚** | 每成功执行一条模板，立即落盘初始主键值 |
| **Run** | 按序执行 `Flow`（Playwright/Midscene）或 `Hurl` API 链；提取网络/Dialog 锚点 | 若开启调试断点则暂停等待人工接管；若为已知定位器故障可触发 Healer 自愈或标记 `FAIL` | 记录捕获的 `order_no` / `trace_id` 至 `runs.context_json` |
| **Verify** | 按拓扑链依次通过 `hepta-dbcli` 只读查询业务表与日志表，支持异步退避轮询 | 任一断言失败或轮询超时 $\to$ 判定 `FAIL`，保留完整 SQL 快照与日志原文供定界 | **将 Verify 阶段新查出的衍生表主键（如订单流水 ID）追记入账本** |
| **Teardown** | 根据运行模式与结果决定清理或冻结 | 若清理语句预演行数超限 $\to$ **熔断挂起**等待人工确认 | **Pass 时按策略自动清理/归档**；**Fail 时默认冻结保留现场**（单调与夜跑均不毁尸灭迹，靠 `run_id` 隔离保证下一条不冲突） |

---

## 2. Scenario Spec 与 Fixture Spec 规范（YAML）

为保证 **SQLite 索引可检索、OBS 可打包、未来可零痛点迁入 Gerrit**，所有剧本均以可读纯文本 YAML 格式存储。

### 2.1 受控造数与清理模板（`Fixture Spec` 示例）

```yaml
kind: fixture
id: fixture.order.vip_expired_user
version: 2
dialect: gaussdb                    # gaussdb | mysql | oracle | polardb | duckdb
connection: core_order_db           # 逻辑别名，映射到本地 hepta-dbcli 连接名
description: "造一个会员刚过期且带可用满减券的测试用户"

variables:
  # 短紧凑 8 位随机隔离码，配合字段长度校验避免超出 VARCHAR(32) 等老表长度上限
  short_tag: { generator: "compact_id", length: 8, seed_from: "run_id" }
  user_id:   { generator: "seq_id", prefix: "QAU_{{vars.short_tag}}", max_len: 32 }
  phone:     { generator: "unique_phone", seed_from: "run_id" }
  coupon_id: { generator: "seq_id", prefix: "QAC_{{vars.short_tag}}", max_len: 32 }

setup_steps:
  - id: insert_user
    table: t_user
    pk_columns: [user_id]           # 支持数组以兼容老系统联合主键，如 [order_id, item_seq]
    pk_value_exprs: ["{{vars.user_id}}"]
    sql: |
      INSERT INTO t_user (user_id, phone, vip_expire_at, balance)
      VALUES (:user_id, :phone, NOW() - INTERVAL '1 day', 500.00);
    teardown:
      action: delete                # delete | archive | none
      # 由 SqlAstGuard 校验并绑定精确主键谓词（不支持全表或模糊条件）
      sql: "DELETE FROM t_user WHERE user_id = :pk_user_id;"

  - id: insert_coupon
    table: t_user_coupon
    pk_columns: [coupon_id]
    pk_value_exprs: ["{{vars.coupon_id}}"]
    depends_on: [insert_user]       # 决定 Teardown 时逆序先删子表再删主表
    sql: |
      INSERT INTO t_user_coupon (coupon_id, user_id, discount_amt, status)
      VALUES (:coupon_id, :user_id, 50.00, 'UNUSED');
    teardown:
      action: archive               # 优先使用逻辑标记字段；若需释放唯一键须先校对外键与字段最大长度
      sql: |
        UPDATE t_user_coupon
        SET status = 'ARCHIVED', is_deleted = 1
        WHERE coupon_id = :pk_coupon_id;
```

### 2.2 端到端四段式场景剧本（`Scenario Spec` 示例）

```yaml
kind: scenario
id: scenario.order.vip_expired_checkout
version: 3
system_domain: "订单交易域"
tags: ["smoke", "nightly", "cross_system"]

# 1. 前置造数引用
setup:
  - ref: fixture.order.vip_expired_user
    alias: vip_data

# 2. 页面/API 串联执行
run:
  - step: ui_login
    type: flow
    ref: flow.legacy.sso_login
    inputs:
      phone: "{{setup.vip_data.phone}}"

  - step: submit_order
    type: flow
    ref: flow.legacy.order_submit
    inputs:
      coupon_id: "{{setup.vip_data.coupon_id}}"
    capture_outputs:
      - name: order_no
        source: network_json        # network_json | network_header | dialog_text | dom_text
        url_pattern: "/api/order/create"
        json_path: "$.data.orderNo"
      - name: trace_id
        source: network_header
        url_pattern: "/api/order/create"
        header_name: "X-Trace-Id"

# 3. 跨系统/跨库/日志表链式核验（支持异步轮询）
verify:
  - step: check_main_order
    connection: core_order_db
    poll:
      enabled: true
      interval_ms: 2000
      timeout_sec: 30
      until_expr: "rows.length == 1 && rows[0].status in ['PAID', 'RISK_HOLD']"
    sql: |
      SELECT order_id, order_no, pay_amount, status, third_seq
      FROM t_order
      WHERE order_no = :order_no;
    register_derived_ledger:        # 追记衍生数据进 Run Ledger（映射为 run_ledger.pk_json），供 Teardown 清理
      - table: t_order
        pk_fields: { order_id: "$.order_id" }
        teardown_action: archive
        teardown_sql: "UPDATE t_order SET is_deleted = 1 WHERE order_id = :pk_order_id;"
    asserts:                        # L2 确定性不变量断言
      - expr: "rows[0].pay_amount == 450.00"
        message: "实付金额未按预期扣减或错享 VIP 折扣"
    exports:
      third_seq: "$.rows[0].third_seq"

  - step: check_downstream_callback_and_logs
    connection: risk_log_db
    poll:
      enabled: true
      interval_ms: 3000
      timeout_sec: 45
      until_expr: "rows.length > 0"
    sql: |
      SELECT log_id, trace_id, level, err_code, payload
      FROM t_risk_callback_log
      WHERE trace_id = :trace_id OR biz_seq = :third_seq
      ORDER BY created_at ASC;
    asserts:
      - expr: "none(rows, r => r.level == 'ERROR')"
        message: "下游风控回调日志出现 ERROR 记录"
    llm_oracle:                     # L3 大模型语义判读（仅当日志含复杂非结构化堆栈/JSON时启用）
      enabled: true
      prompt_hint: "判断 payload 报文是否表明风控正常放行或合理拦截，排除假成功与隐性降级"

# 4. 后置清理策略
teardown:
  on_pass: auto                     # auto | manual
  on_fail: preserve                 # preserve (强烈推荐：保留现场供排查，靠按钮一键清理)
  max_affected_rows_per_stmt: 20    # 熔断上限：超过 20 行拒绝自动执行并弹窗确认
```

---

## 3. 双引擎 SQL AST 安全护栏（`SqlAstGuard`）

为彻底杜绝 AI 或手工误配置引发“无条件删表/跨库误写”，所有数据库 SQL 在交给 `hepta-dbcli` 执行前必须通过 `qa-core::sql_guard`：

### 3.1 方言路由策略
* **`GaussDB / openGauss / Oracle-like` $\to$ `c2j/ogsql-parser`（MIT / Apache-2.0）**：
  * 处理高斯特有 DML/DDL、`(+)` 外连接及 `PL/pgSQL` 匿名块/存储过程；
  * **源码涉表反推增强**：当连接后端 Java / iBatis XML 源码目录时，利用 `ogsql-parser` 提取接口对应的全部 SQL 与涉表/字段清单，自动辅助生成 `Verify` 查询与 `Run Ledger` 清理表清单。
* **`MySQL / PolarDB-X / 标准 PostgreSQL / DuckDB` $\to$ `apache/datafusion-sqlparser-rs`（Apache-2.0）**。

### 3.2 四道强制静态与运行时拦截规则
1. **阶段权限隔离**：
   * `Verify` 阶段：仅允许单条 `SELECT` / `WITH ... SELECT` 查询（并强制走 `hepta-dbcli` 只读约束），自动检查或追加 `LIMIT` 防止大表全扫 OOM。
   * `Setup` 阶段：仅允许 `INSERT`（或白名单内可控存储过程 `CALL`）。
   * `Teardown` 阶段：仅允许 `DELETE` 或 `UPDATE`，且 AST 必须解析出明确的 `WHERE <pk_column> IN (...)` 或 `<pk_column> = :val` 结构，**无 `WHERE` 条件、含 `1=1`、含 `LIKE` 模糊删除一律静态拒收**。
2. **禁止 DDL / DCL**：双引擎均拦截任何 `DROP`、`TRUNCATE`、`ALTER`、`CREATE`、`GRANT`。
3. **预演行数熔断（Dry-Run Check）**：在 `Teardown` 实际发给 `hepta-dbcli --allow-write` 之前，由 AST 将 `DELETE FROM T WHERE ...` 自动改写为 `SELECT COUNT(*) FROM T WHERE ...` 先查一遍；若影响行数 `> max_affected_rows_per_stmt`（默认 20），立即挂起触发桌面审批或 CLI 报错中止。
4. **审计溯源**：底层执行依赖 `hepta-dbcli` 的 Fail-closed JSONL 审计账本，若无法落盘审计日志直接拒绝写库。

---

## 4. Run Ledger 血缘账本与“防脏数据”闭环

1. **为什么仅记录 Setup 主键不够？**  
   因为页面点击与上下游异步调用会在 `t_order`、`t_pay_flow`、`t_audit_log` 中**衍生出新的记录**。
2. **血缘追踪两重保障**：
   * **显式追记（主通道）**：通过 Scenario 中声明的 `register_derived_ledger` 自动把 Verify 查到的主键值写入 `run_ledger`；
   * **隐式探查（辅助排雷）**：当首次配置陌生场景不确定衍生了哪些表时，可在调试模式下开启 `hepta-dbcli delta-diff` 对指定表在 `Setup 前` 与 `Run 后` 做增量对比，自动提示测试人员哪些表新增了行，一键补充进剧本。
3. **Fail 留现场与防碰撞共存**：
   * 每次运行的所有造数均带唯一隔离前缀（`run_id`）。即便上一次调试 `Fail` 后故意冻结保留了数据库现场供研发排查，下一次重试仍会生成全新的 `QA_<new_run_id>`，**绝不会报主键或唯一键冲突**；待问题闭环后，测试在报告详情点【一键清理本轮残留】即可按 `run_ledger` 逆序精准清理。

---

## 5. 双运行态行为规范（单调执行 vs 夜间批量）

| 能力项 | 单调执行（Debug Mode，桌面端） | 夜间批量（Nightly Batch，`qa-runner` CLI） |
| :--- | :--- | :--- |
| **执行参数** | `headed = true`, `step_pause = optional` | `headed = false`, `--concurrency N` |
| **交互控制** | 支持在任意步骤前暂停；支持触发【人工接管】手工处理验证码/复杂弹窗后点继续 | 全程无人值守；遇失败自动干净重跑（最多 `retry_flaky = 1`）排除网络瞬断抖动 |
| **脚本自愈** | 定位器失败时弹窗展示 Midscene 视觉兜底与修复代码 Diff，测试点确认立即合入 | 默认只记录失败原因与自愈候选补丁（不擅自自动改正式库剧本），次日早报待人工一点合入 |
| **实时推送** | 通过 Tauri Event 实时向前端推送每个节点状态、SQL 返回行预览与日志高亮 | 落盘结构化 JSON 晨报 + 本地 `.qa-artifacts/<run_id>/trace.zip`（可选按策略上传 OBS） |
