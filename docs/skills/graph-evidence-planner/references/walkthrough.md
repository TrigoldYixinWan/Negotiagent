# 匿名例子：条件进入了简报，但条件上的冲突没有被发现

所有节点、参与方和关系均为人工构造，没有读取或改写真实图的任何句子。示例输入是 [anonymous-view.json](../examples/anonymous-view.json)，采用 schema-contract 中的拟议控制视图，而非伪装成完整 graded-1 数据。

## 1. 图与任务

当前用户为 A0，目标 G1 的起点为 N1。最多选择 2 条建议计划，最多展示 4 个不同源单元。本例每个源单元成本为 1；共享来源不重复计费。

| 节点 | 来源参与方 | function_type | 绑定 |
|---|---|---|---|
| N1 | A0 / self | request | 自绑定；目标起点 |
| N2 | A1 / counterpart | conditional_commitment | target=N1，条件定位到 N3，scope=N1,N2,N3 |
| N3 | A1 / counterpart | condition | target=N2，scope=N2,N3 |
| N4 | A2 / counterpart | prohibition | 自绑定；与 N3 有 incompatible_requirements |
| N5 | A1 / counterpart | timed_request | target=N1，scope=N1,N5 |

N1/N2/N3/N5 属于匿名文档 D1，N4 属于 D2；所有 function 的 source/targets 在同一文档内，符合现有绑定约束。跨文档的 E3 为语义关系。

```mermaid
flowchart LR
    N2["N2 条件承诺"] -->|commitment| N1["N1 目标请求"]
    N3["N3 条件"] -->|condition| N2
    N3 ---|incompatible_requirements| N4["N4 禁止"]
    N5["N5 带时间请求"] -->|requirement| N1
```

E1 在底层存为 source=N1,target=N2,direction=target_to_source，所以语义箭头是 N2→N1。E3 为 symmetric，图中无方向。未存储的边仍为未检查，不代表无关系。

## 2. 旧规则 v0.1 的图操作

```text
seed(G1)                                      → N1
expand({N1}, all_observed_types)               → E1, E4；核心节点 N1,N2,N5
lookup_functions({N1,N2,N5})                   → F1,F2,F5
assemble_bundle(F2)                           → N2 + N1 + N3
assemble_bundle(F5)                           → N5 + N1
select(B_F2, clarify_condition)                → 来源并集成本 3
select(B_F5, confirm_timing)                   → 来源并集成本 4
stop(plan_budget)
```

F2 是条件承诺，R02 自动加入其目标 N1、条件 N3 和 scope；N3 的 F3 又指回 N2，闭包稳定。这里 **N3 没有被丢弃**。问题在于 v0.1 不会继续从“作为上下文加入的条件节点”探索语义冲突，因此没有检查 E3，也没发现 N4。

| 候选包 | 源单元 | 独立成本 | 意图优先级 | 结果 |
|---|---|---:|---:|---|
| B_F2 | N1,N2,N3 | 3 | 5 | 选择 |
| B_F5 | N1,N5 | 2 | 2 | 选择；新增成本仅 1 |

优先级是示例配置，不来自关系置信度、文本判断或隐藏标签。

## 3. v0.1 的建议计划

```json
[
  {
    "intent": "clarify_condition",
    "anchor_ref": "F2",
    "focus_refs": ["N2"],
    "context_refs": ["N1", "N3"],
    "function_refs": ["F1", "F2", "F3"],
    "relation_refs": [],
    "rule_ids": ["R02", "R03", "R04", "R05", "R06"],
    "template_id": "confirm_condition_before_reliance",
    "epistemic_mode": "source_attributed_check"
  },
  {
    "intent": "confirm_timing",
    "anchor_ref": "F5",
    "focus_refs": ["N5"],
    "context_refs": ["N1"],
    "function_refs": ["F1", "F5"],
    "relation_refs": [],
    "rule_ids": ["R02", "R03", "R04", "R05", "R06"],
    "template_id": "confirm_requested_timing",
    "epistemic_mode": "source_attributed_check"
  }
]
```

不调用文本生成器也可预览匿名模板：

> 在依赖 A1 的条件承诺 N2 回应请求 N1 前，先确认条件 N3 的适用性与满足情况。

> 向 A1 确认时间请求 N5 对 N1 的适用安排；当前结构信息不表示它已逾期或无人回应。

这些是无原文的结构示意。实际应用由内部生成器解析引用填入具体内容，且不把填入后的内容返回 Skill 优化器。

## 4. 内部评估与无原文反馈

演示评估者预先手工规定两项必需意图：确认承诺条件、检查条件与另一方要求的兼容性。确认时间是可选项。此 rubric 是合成案例的设定，不是现实标注，不证明该偏好对其他谈判成立。

控制器只接收 view 和 R04 开关；rubric 留在内部 evaluate 函数，不作为选择参数传入。v0.1 命中 1/2 项。

```json
{
  "evaluation_kind": "synthetic_hand_authored_rubric",
  "required_intents": 2,
  "covered_required_intents": 1,
  "required_intent_coverage": 0.5,
  "source_cost": 4,
  "plan_count": 2,
  "rule_diagnostics": [{
    "rule_id": "R04",
    "pattern": "condition_adjacent_conflict",
    "eligible_condition_nodes": 1,
    "expanded_condition_nodes": 0,
    "unexpanded_conflict_frontiers": 1
  }]
}
```

优化器看不到 N3、N4、E3、参与方、目标 ID 或原文。它只知道条件前沿未检查，并且内部评估发现了一个相关冲突。这里不是“给条件更高分”的问题：旧策略根本没有生成该冲突候选。

## 5. 一次受控修订

```diff
 R04：从目标起点进行一跳探索，并构建完整证据包。
+ 对候选包中已绑定的条件节点，追加一轮一跳冲突检查；
+ 仅查询 incompatible_requirements / contradiction；每个条件一次。
```

其他内容保持相同：图、初始起点、R02 闭包、优先级、展示预算、计划数、评估 rubric 均不变。这是手工展示的一次反思修订；脚本不会自动调用 LLM 或训练模型。

v0.2 增加的操作：

```text
expand({N3}, {incompatible_requirements, contradiction}) → E3，发现 N4
assemble_bundle(E3)                                    → N3,N4 + N2,N1
```

冲突包不能只保留 N3,N4：N3 的 function 指向 N2，而 N2 的条件承诺指向 N1。R02 因此得到完整包 N1,N2,N3,N4。

| 候选包 | 源单元 | 优先级 | 结果 |
|---|---|---:|---|
| B_E3 | N1,N2,N3,N4 | 8 | 选择；并集成本 4 |
| B_F2 | N1,N2,N3 | 5 | 选择；新增来源成本 0，增加不同建议意图 |
| B_F5 | N1,N5 | 2 | 拒绝；计划数已满，且加入 N5 会使来源成本变成 5 |

同一证据可以支持两种不同建议，不应伪装成两份新证据。生产系统应呈现共享证据或交叉引用，并使用实际展示成本核算；这里采用源单元并集预算。

新增计划为：

```json
{
  "intent": "reconcile_requirements",
  "anchor_ref": "E3",
  "focus_refs": ["N3", "N4"],
  "context_refs": ["N1", "N2"],
  "function_refs": ["F1", "F2", "F3", "F4"],
  "relation_refs": ["E3"],
  "rule_ids": ["R02", "R03", "R04", "R05", "R06"],
  "template_id": "compare_requirements_and_check_compatibility",
  "epistemic_mode": "source_attributed_check"
}
```

匿名预览：

> 图中标记 A1 的条件 N3 与 A2 的禁止 N4 为不相容要求。在依赖承诺 N2 前，先向双方核实适用范围与是否存在兼容安排；当前图不支持直接建议任何一方让步。

另一条计划仍是 `clarify_condition`。`confirm_timing` 被挤出，必须作为代价报告，不能只报告恢复项。

| 指标 | v0.1 | v0.2 |
|---|---:|---:|
| 合成 rubric 必需意图覆盖 | 1/2 | 2/2 |
| 不同来源单元成本 | 4 | 4 |
| 建议数 | 2 | 2 |
| 条件前沿检查次数 | 0 | 1 |
| 恢复项 | — | 检查要求兼容性 |
| 失去项 | — | 可选的确认时间 |

这个变化说明该修订在本例中修复了探索遗漏。它没有证明真实议题覆盖率提高 50 个百分点，也不是已测量的 RL/GEPA 收益。

## 6. 复演与下一步验证

从仓库根目录运行：

```powershell
python docs/skills/graph-evidence-planner/scripts/replay_example.py --output docs/skills/graph-evidence-planner/examples/replay-result.json
```

脚本不访问网络、LLM 或真实 graph.json。它输出两版完整轨迹、证据包、计划与脱敏反馈，并检查：并集成本；旧版保留条件；反向／无向边处理；缺条件时拒绝；20 轮匿名编号和数组顺序扰动后两版决策均不变。它只覆盖本例的三个意图和全部 resolved 分支，不能作为生产隐私边界或完整 Skill 执行器。

`examples/replay-result.json` 保存运行产物。下一步应在内部真实开发任务上固定生成器和评估标准，对照 v0.1/v0.2，并报告条件前沿检查的额外成本、恢复项和新增遗漏。只有独立场景的评估才能支持跨场景泛化结论。
