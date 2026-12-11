# 软件测试专属大模型与测试 Agent 论文库（arXiv 精选 · 21 篇）

本目录收录了 **21 篇聚焦软件测试领域**（专用测试微调/强化学习模型、测试 Oracle 与断言生成、测试预训练语料、GUI/API 测试 Agent、去污染与真实代码库基准）的 arXiv 核心论文原文 PDF（`papers/*.pdf`）及其完整中文精译文档（`papers/zh/*_zh.md`）。

> 每篇中文精译均基于论文原文提取与核验整理，包含：**完整摘要译文、核心方法/模型架构/奖励函数、关键实验数据表、以及面向专职 QA/测试 Agent 的工程落地启示**。

---

## 总览索引（按五大方向分类）

### 一、基于强化学习（RL）训练专职单元测试生成模型（4 篇）

| 论文简称 | arXiv / 发表 | 原文 PDF | 中文精译 | 核心方法与亮点 |
| :--- | :--- | :--- | :--- | :--- |
| **UTRL** | [2508.21107](https://arxiv.org/abs/2508.21107) (2025) | [PDF](./2508.21107_UTRL_Learning_to_Generate_Unit_Test_via_Adversarial_RL.pdf) | [中文译文](./zh/2508.21107_UTRL_zh.md) | 首个系统性的对抗式 RL 单元测试生成器：**Tester vs Coder 零和博弈**（生成能编译通过且能抓出 bug 的判别性测试），32B 开源模型在多个指标上打平或超越闭源前沿模型。 |
| **CURE** | [2506.03136](https://arxiv.org/abs/2506.03136) (NeurIPS 2025) | [PDF](./2506.03136_CURE_Co-Evolving_LLM_Coder_and_Unit_Tester_via_RL.pdf) | [中文译文](./zh/2506.03136_CURE_zh.md) | **Coder 与 Unit Tester 协同演化**：无需 Ground-Truth 测试标注，构建代码×测试交互矩阵计算长短板奖励（ReasonFlux-Coder-7B/14B 开源发布）。 |
| **ATGen** | [2510.14635](https://arxiv.org/abs/2510.14635) (2025) | [PDF](./2510.14635_ATGen_Adversarial_RL_for_Test_Case_Generation.pdf) | [中文译文](./zh/2510.14635_ATGen_zh.md) | 面对复杂竞赛/算法题的高精度输入输出对生成：先产出高区分度输入再多阶段蒸馏正确输出（ATGen-14B），大幅降低伪断言比例。 |
| **UTGen** | [2502.01619](https://arxiv.org/abs/2502.01619) (ACL 2025) | [PDF](./2502.01619_UTGen_Learning_to_Generate_Unit_Tests_for_Automated_Debugging.pdf) | [中文译文](./zh/2502.01619_UTGen_zh.md) | 面向“定位未知 Bug（Failed Tests）”训练专用测试生成器（**UTGen + UTDebug**）：生成失败输入并给出预测正确输出，显著提升代码修复率。 |

---

### 二、测试脚手架（Harness）、验证与变异测试引导（3 篇）

| 论文简称 | arXiv / 发表 | 原文 PDF | 中文精译 | 核心方法与亮点 |
| :--- | :--- | :--- | :--- | :--- |
| **HarnessLLM (C/KLEE)** | [2511.01104](https://arxiv.org/abs/2511.01104) (2025) | [PDF](./2511.01104_HarnessLLM_Automatic_Testing_Harness_Generation_via_RL.pdf) | [中文译文](./zh/2511.01104_HarnessLLM_RL_zh.md) | 用 RL 训练 LLM 自动为真实 C 工程编写符号执行（KLEE）/模糊测试 **Harness 驱动胶水代码**，将编译器+覆盖率反馈直接作为强化学习奖励。 |
| **HarnessLLM (Rust/Kani)** | [2607.22161](https://arxiv.org/abs/2607.22161) (2026) | [PDF](./2607.22161_HarnessLLM_Rust_Verification_Harness_Generation.pdf) | [中文译文](./zh/2607.22161_HarnessLLM_Rust_zh.md) | 将同类多轮执行反馈 RL 迁移至 **Rust 形式化验证（Kani）Harness 生成**，验证编译器诊断与证明器反馈对多轮 Agent 修复的显著增益。 |
| **MUTGEN** | [2506.02954](https://arxiv.org/abs/2506.02954) (2025) | [PDF](./2506.02954_MUTGEN_Mutation-Guided_Unit_Test_Generation.pdf) | [中文译文](./zh/2506.02954_MUTGEN_zh.md) | **“先造变异体、再按存活变异体精准补用例”**：将变异测试闭环融入测试生成，显著提升缺陷发现率与有效分支覆盖。 |

---

### 三、测试预训练模型、Oracle/断言生成与工业落地（6 篇）

| 论文简称 | arXiv / 发表 | 原文 PDF | 中文精译 | 核心方法与亮点 |
| :--- | :--- | :--- | :--- | :--- |
| **CAT-LM** | [2310.01602](https://arxiv.org/abs/2310.01602) (2023) | [PDF](./2310.01602_CAT-LM_Training_LMs_on_Aligned_Code_And_Tests.pdf) | [中文译文](./zh/2310.01602_CAT-LM_zh.md) | **对齐式预训练范式**：专建 2.7B 参数模型，严格将“源文件 $\leftrightarrow$ 测试文件”成对喂入 8K 长上下文预训练，专门服务测试文件补全。 |
| **AsserT5** | [2502.02708](https://arxiv.org/abs/2502.02708) (ICST 2025) | [PDF](./2502.02708_AsserT5_Test_Assertion_Generation.pdf) | [中文译文](./zh/2502.02708_AsserT5_zh.md) | 聚焦测试“最后一句断言”的专用轻量模型：**CodeT5 + 测试专用微调**（220M 参数在真实 Bug 检测率上超越千亿闭源模型），证明小专精模型极适合 Oracle 环节。 |
| **A3Test** | [2302.10352](https://arxiv.org/abs/2302.10352) (2023) | [PDF](./2302.10352_A3Test_Assertion-Augmented_Automated_Test_Case_Generation.pdf) | [中文译文](./zh/2302.10352_A3Test_zh.md) | **断言增强迁移学习 + 测试命名/签名校验**：先在高质量断言语料预训再迁移生成整套单测，辅以规则修复签名与命名错误。 |
| **TOGA** | [2109.09262](https://arxiv.org/abs/2109.09262) (ICSE 2022) | [PDF](./2109.09262_TOGA_Neural_Method_for_Test_Oracle_Generation.pdf) | [中文译文](./zh/2109.09262_TOGA_zh.md) | 测试 Oracle 领域奠基之作：统一推理 **异常预期（Exception Oracle）** 与 **断言（Assertion Oracle）**，实测在 EvoSuite 上抓取数十个真实 Defects4J 缺陷。 |
| **UniTSyn** | [2402.03396](https://arxiv.org/abs/2402.03396) (ISSTA 2024) | [PDF](./2402.03396_UniTSyn_Large-Scale_Dataset_for_Program_Testing.pdf) | [中文译文](./zh/2402.03396_UniTSyn_zh.md) | **基于 LSP 跨语言调用解析的多语言对齐测试语料**：覆盖 Python/Java/Go/C++/JS 等 **270 万+** 函数-测试对，打通统一测试训练基础设施。 |
| **TestGen-LLM** | [2402.09171](https://arxiv.org/abs/2402.09171) (FSE 2024) | [PDF](./2402.09171_TestGen-LLM_Automated_Unit_Test_Improvement_at_Meta.pdf) | [中文译文](./zh/2402.09171_TestGen-LLM_zh.md) | **Meta 工业级落地标杆**：以“可编译 $\to$ 可通过 $\to$ 增量覆盖率提升”四级门禁过滤保证绝对安全，75% 生成测试入库合并、0 回滚。 |

---

### 四、GUI（Web / Android）与 REST API 专项测试 Agent（5 篇）

| 论文简称 | arXiv / 发表 | 原文 PDF | 中文精译 | 核心方法与亮点 |
| :--- | :--- | :--- | :--- | :--- |
| **GUI-RCPO** | [2508.05615](https://arxiv.org/abs/2508.05615) (2025) | [PDF](./2508.05615_GUI-RCPO_Test-Time_RL_for_GUI_Grounding.pdf) | [中文译文](./zh/2508.05615_GUI-RCPO_zh.md) | 无需微调权重的 **测试时强化学习（Test-Time RL）**：通过多次采样坐标一致性作为自奖励实现界面定位自纠偏，解决 GUI 坐标漂移难题。 |
| **REBUG** | [2608.03598](https://arxiv.org/abs/2608.03598) (2026) | [PDF](./2608.03598_REBUG_Web_GUI_Bug_Reproduction_Agent.pdf) | [中文译文](./zh/2608.03598_REBUG_zh.md) | 端到端 **Web GUI Bug 自动复现 Agent**：提取 Issue 缺陷特征 + 双引擎浏览器探索 + 验证可运行复现脚本，直接赋能 QA 问题复现。 |
| **LTGDroid** | [2603.29623](https://arxiv.org/abs/2603.29623) (2026) | [PDF](./2603.29623_LTGDroid_Android_Bug_Reproduction_Visual_Effects.pdf) | [中文译文](./zh/2603.29623_LTGDroid_zh.md) | **视觉效果预评估驱动的 Android 缺陷复现**：针对移动端无障碍树缺失、图文异步等问题，将动作前后的界面视觉状态变化纳入前置判断。 |
| **ResTest** | [2506.00520](https://arxiv.org/abs/2506.00520) (2025) | [PDF](./2506.00520_ResTest_Web_GUI_Testing_Residual_Coverage.pdf) | [中文译文](./zh/2506.00520_ResTest_zh.md) | **残余覆盖率（Residual Coverage）驱动的 Web 测试 Agent**：先跑已有 E2E 套件、定位尚未测到的代码/交互残差，再定向派发 Agent 补洞。 |
| **APIPilot** | [2608.17546](https://arxiv.org/abs/2608.17546) (2026) | [PDF](./2608.17546_REST_API_Testing_LLM-Inferred_Dependencies.pdf) | [中文译文](./zh/2608.17546_APIPilot_REST_API_Testing_zh.md) | **REST API 隐式依赖推理测试框架**：用 LLM 解析文档与响应规律还原“跨接口状态链与字段约束”，替代传统 RESTler 盲搜，大幅提升端到端接口覆盖。 |

---

### 五、测试评估基准（Benchmarks）（3 篇）

| 论文简称 | arXiv / 发表 | 原文 PDF | 中文精译 | 核心方法与亮点 |
| :--- | :--- | :--- | :--- | :--- |
| **TESTEVAL** | [2406.04531](https://arxiv.org/abs/2406.04531) (NAACL 2025) | [PDF](./2406.04531_TESTEVAL_Benchmarking_LLMs_for_Test_Case_Generation.pdf) | [中文译文](./zh/2406.04531_TESTEVAL_zh.md) | 从全覆盖、指定行/分支覆盖（Targeted Coverage）、路径覆盖三维度剖析模型盲区，揭示大模型对**异常分支与深层条件**的脆弱性。 |
| **MultiFileTest** | [2502.06556](https://arxiv.org/abs/2502.06556) (2025) | [PDF](./2502.06556_MultiFileTest_Multi-File-Level_Benchmark.pdf) | [中文译文](./zh/2502.06556_MultiFileTest_zh.md) | 覆盖 Python/Java/JS 的 **60 个多文件真实项目基准**：证明 7B 模型及闭源模型最致命短板竟是导包路径与 Mock 脚手架（修复 2–6 行即暴涨 28–60 点）。 |
| **ULT** | [2508.00408](https://arxiv.org/abs/2508.00408) (2025) | [PDF](./2508.00408_ULT_UnLeakedTestbench_Real-World_Functions.pdf) | [中文译文](./zh/2508.00408_ULT_zh.md) | **高复杂度去污染基准（3,909 函数，平均圈复杂度 14.87）**：配对 PLT 对比证明训练污染可虚增 15+ 分支覆盖，多轮历史反馈比温度采样有效数倍。 |

---

## 对构建“测试人员视角专属 Test Agent”的核心架构启示

综合上述 21 篇前沿文献，如果为测试人员（QA）打造像 Claude Code / CodeBuddy 一样好用的专项测试 Agent，最值得沉淀的 **4 条工程共识** 是：

1. **不要试图用一个纯通用大模型裸奔写测试**：
   - 在真实多文件/高复杂度工程中，通用模型常栽在三件事上：**机械导包与 Mock 脚手架**（MultiFileTest）、**断言/Oracle 写错**（AsserT5 / TOGA / UTRL）、**同质化重复用例**（TESTEVAL / ULT）。
2. **用“可验证执行引擎”充当测试 Agent 的核心判别器与闭环反馈**：
   - 无论是单元测试的 `覆盖率差量 + 变异体存活报告`（TestGen-LLM / MUTGEN / ULT），还是 API 的 `响应状态链约束`（APIPilot）与 GUI 的 `视觉变化前后对照`（LTGDroid / ResTest），**确定性工具反馈永远优于让 LLM 盲目温度重试**。
3. **建立“专职轻量验证器 + 通用规划大脑”的混合架构**：
   - 用强推理大模型做需求拆解、跨模块依赖推理与 Bug 复现路径规划；用专职测试小模型（如 AsserT5 级断言模型、UTGen 级失败输入模型或经 UTRL/CURE 强化微调的模型）承担高频局部生成与校验。
4. **“先增量补洞（Residual / Mutation-Guided）、再门禁准入（Assured Filtering）”**：
   - 借鉴 **ResTest + MUTGEN + TestGen-LLM** 路线：Agent 永远先扫描现有测试资产的**残余覆盖与存活变异体**，只生成能消灭盲区且通过全部确定性门禁的用例，直接契合测试团队“防冗余、防 Flaky、强抓 Bug”的核心诉求。
