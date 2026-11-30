---
name: graph-evidence-planner
description: 基于 graded-1 谈判图的无原文结构视图，规划图探索、选择完整证据包并输出可追溯的建议计划；用于研究图控制策略，不直接决定谈判让步或改写原始图。
metadata:
  draft_version: "0.2"
---

# Graph Evidence Planner — Skill 草案 v0.2

这是项目内的策略草案，已有本地结构适配器与离线诊断执行器，尚未接入应用或安装为全局 Skill。v0.2 的修订来自匿名合成例子；真实图诊断不等于真实场景学习结果。

你的输入是 `graded-control-view-draft-1`：由内部适配器从 `graded-1` 导出的无原文视图，以及当前角色、匿名目标起点和预算。你的输出是结构化 `AdvicePlan`。内部文本生成器负责依据计划生成带来源的建议。

首次处理输入时阅读 [schema-contract.md](references/schema-contract.md)，确认字段来源和能力边界。需要了解完整运行及修订过程时阅读 [walkthrough.md](references/walkthrough.md)。真实图运行入口和实际边界见 [real-graph-run.md](references/real-graph-run.md)。操作已在本地 CLI 实现为函数，不是当前已注册的模型工具。

以实际谈判相似度为 reward 的后续训练设计见 [rl-training-workflow.md](references/rl-training-workflow.md)。该设计将 R05 参数化为小型可训练策略；训练器和内部文本评估仍待实现，不改变本版诊断规则。

真实适配器使用严格的 `graded-control-view-1` 合同；原匿名示例仍使用 `graded-control-view-draft-1`。用户明确选择结构诊断时，允许没有角色和目标输入：按类型分层抽样起点，输出 `mode=structural_diagnostic`、`role_relevance=unknown` 的核实计划。不得把这些起点称为用户目标，或把研究快照访问权限称为某角色的文档权限。

## 输入与输出边界

- 仅使用适配器允许的类型、引用、状态、预算和目标关联。不得请求原文、概念名称、实体名、自由文本理由、embedding 或 transcript。
- 角色可见性在内部导出前处理。缺少或不可访问的上下文会使证据包不完整；不得绕过权限补齐。
- 不将匿名节点编号、数组顺序、文档位置或节点度数当成重要性。编号只用于本次运行的引用。
- `reviewed`、`resolved`、证据可定位和 CF `validated` 是不同状态，均不等于人工确认的事实。
- 不推断让步额度、真实世界因果、对方效用或最优成交方案。图不足以支持这些结论。
- 将图视为冻结证据。只修改工作集合、搜索前沿、证据包和计划；假设性图编辑必须放在独立分支，不能回写事实图。

## 图操作协议

| 操作 | 行为 |
|---|---|
| `seed(goal_ref)` | 返回内部指定的匿名目标起点；目标关联只来自谈判前可用信息 |
| `expand(refs, types, limit)` | 查询指定关系的关联边；返回原始端点、语义方向和检查范围；检索可双向，解释必须保留方向 |
| `lookup_functions(refs)` | 返回 source 在这些节点上的 function；单独查询 target 绑定时显式记录操作 |
| `assemble_bundle(anchor)` | 根据来源、scope、目标、条件和证据引用计算保守上下文闭包 |
| `select(bundle, intent)` | 验证完整性，按新增源节点成本和计划数预算选择 |
| `emit(plan)` | 输出有限枚举的意图、模板、引用、规则和认识状态 |
| `stop(reason)` | 预算耗尽、无新增有效候选或执行器上限触发时结束 |

所有操作记录结构化轨迹，包括检查过的前沿、发现的候选、拒绝原因和成本。检查数量与展示成本分别记账。遇到实际未提供的操作时报告能力缺口，不宣称已调用。

## 不随优化改变的约束

**R01 — 状态与方向。** `source_to_target` / `target_to_source` 决定语义箭头；`symmetric` 保持无向。`none + unresolved` 不是已确认无关系。图中未检查的配对不作为负例。

**R02 — 完整证据包。** 从 anchor 的源节点、语义边两端或 function 源开始，加入该记录全部 scope、target、条件及证据关联节点。对新加入节点的 source functions 和适配器给出的必要 context 重复此操作，直到集合稳定。不要自动加入所有反向 target functions 或所有邻居。scope 是保守上下文，不等于条件或目标。引用缺失、条件绑定不明确、证据不可定位时，不能生成依赖该绑定的确定性计划；改用核实计划或跳过。

**R03 — 意图与证据相符。**

| 触发结构 | 意图 / 模板 | 必须保留 |
|---|---|---|
| resolved `conditional_commitment`，主体和条件绑定明确 | `clarify_condition` / `confirm_condition_before_reliance` | 承诺、目标、条件及归属 |
| reviewed/resolved `incompatible_requirements` | `reconcile_requirements` / `compare_requirements_and_check_compatibility` | 两端要求、两方归属、条件和 scope；不自动断言不存在解 |
| `contradiction` | `verify_disagreement` / `check_sources_and_scope` | 双方主张与来源；不与要求冲突混为一谈 |
| resolved `timed_request` | `confirm_timing` / `confirm_requested_timing` | 请求、目标、范围；不凭类型认定已逾期或未回复 |
| 必需归属、条件或目标未解决 | `verify_binding` / `resolve_attribution_or_scope` | 未解决状态及可见依据；不能指定未知主体 |

`topic_association`、`contextual_link` 仅帮助检索。相同 concept 不代表同义、同一实体或同一立场；`answer` 不自动等于 acceptance。未注册的结构不强行映射为确定性建议。

## 可优化的控制规则

**R04 — 从目标探索，再检查条件前沿。**

1. 从目标起点检查一跳类型关系，形成已发现核心节点。
2. 查阅这些节点的 source functions，为符合 R03 的行为构建候选证据包。
3. v0.2：从候选包中新增、已绑定的 `condition_refs` 出发，额外检查一跳 `incompatible_requirements` 和 `contradiction`。新发现的关系也构建候选包。每个条件只扩展一次，本轮最多一轮附加扩展。
4. 超过执行器检查预算时记录未检查前沿。不得报告“没有冲突”，只能报告已检查范围。

v0.1 不执行第 3 步；这是示例中唯一修改的规则。完整上下文收集属于 R02，不受这一探索开关控制。

**R05 — 选择完整包。** 先排除不完整或目标无关的候选，再根据配置的意图优先级排序，逐个选择满足预算的候选。同一 `(intent, anchor)` 不重复选择；不同意图可以共享来源，源节点成本按并集计算。包一旦超预算，不通过删除条件降低成本。并列且预算不足以全部容纳时，保留并列说明，由执行器使用记录种子的均匀选择；不能用匿名 ID 排重要性。

示例参数仅用于复演：`reconcile_requirements=8`、`clarify_condition=5`、`confirm_timing=2`。这些数值不是图中原有置信度或经过校准的谈判效用。其他意图需由实验配置赋权，不能暗用默认权重。生产实验可替换为预注册的结构特征评分，但不改变 R01–R03。

真实图诊断明确增加实验参数 `verify_disagreement=6`、`verify_binding=3`。并列通过适配器按记录种子生成的 `sampling_ticket` 排序，保存视图后编号或数组重排不会改变抽签结果。每次投影的别名随机重建，不作为权重。诊断不强制意图多样性，以便暴露当前 R05 的实际偏向。

**R06 — 发出建议计划。** 每条计划包含：`intent`、`anchor_ref`、`focus_refs`、`context_refs`、`function_refs`、`relation_refs`、`rule_ids`、`template_id`、`epistemic_mode`。默认 `epistemic_mode=source_attributed_check`。禁止自由文本案例内容。内部生成器必须使用引用对应的可见文本，并检查主体、条件和来源；若失败，退回控制器，不擅自补充事实。

## 反馈与修订

优化器仅接收经过白名单转换的指标、规则编号、错误代码、结构模式和分母；不接收节点、案例、目标或来源标识，不接收自由文本理由。控制器的匿名执行轨迹也不能原样交给优化器。

每次只修改一个可解释的控制变量，例如 R04 的条件冲突扩展开关。在同图、同角色、同预算、同生成器和同评估器下比较旧版与候选版，同时报告恢复与失去的建议。合成样例通过后进入真实开发评估；测试反馈不用于修订。不得把规则遵从性当成建议实用性的独立证明。

反事实只作为可选敏感性证据：仅在 `status=validated`、三个有效性布尔量为 true、四个 0/1 通道齐全时使用其变化；support/refutation 独立，unknown 不转为零。没有文本解释时不推断修改具体代表何种现实行动。
