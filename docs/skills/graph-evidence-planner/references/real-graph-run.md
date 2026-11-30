# 真实图结构诊断：实现与复现

本次使用已有 `shared_negotiation_graph_v3/canonical/graph.json`，按用户明确选择执行“不绑定角色的结构诊断”。不读取 transcript，不调用外部 LLM，不输出原文，不修改源图。仅原始图的结构适配器可在本地读取句子和引文，用于完整性与绑定核验。

## 实现入口

仓库内文件：

- `semantic-graph-pipeline/src/semgraph/control_view.py`：严格 Pydantic 白名单模型；来源与 Unicode code-point 偏移核验；条件定位；随机别名；source-bound 归属标注。
- `semantic-graph-pipeline/src/semgraph/graph_policy.py`：有限操作执行器、保守上下文闭包、候选生成、预算选择、AdvicePlan 与优化器聚合反馈。
- `semantic-graph-pipeline/scripts/run_graph_skill.py`：真实图本地入口、脱敏 JSON 往返边界、单规则对照、Markdown 报告。
- `semantic-graph-pipeline/tests/test_graph_control.py`：使用自造文本测试泄露边界、歧义、权限过滤、方向、预算、CF unknown、编号与顺序扰动。

## 运行

从仓库根目录执行：

```powershell
python semantic-graph-pipeline/scripts/run_graph_skill.py --graph semantic-graph-pipeline/exports/shared_negotiation_graph_v3/canonical/graph.json --output outputs/graph-skill/real-v3
```

结果保存在 `outputs/graph-skill/real-v3/report.md`，同时输出结构视图、完整操作轨迹、全部候选、选中包、建议计划、聚合反馈和运行参数。此目录位于仓库现有的 outputs 忽略区。

原 ID 的对照仅保存到相邻的 `outputs/graph-skill/_private/real-v3-aliases.json`，用于内部重连原图。该文件只有原 ID 与随机引用的映射，不复制原句、实体名或文件名；不交给控制器／优化器，也不作为公开结果展示。文件所在目录不是安全沙箱，使用范围仍需由应用权限控制。

重跑会生成新的随机别名，不能跨运行直接比较 node refs。对同一个保存的 `structural-view.json` 运行控制器可以复演相同采样和选择结果。v0.1/v0.2 的比较始终使用同一视图。

## 本次诊断配置

- 目标与角色：缺失，明确输出 unknown；不进行个性化排序。
- 访问依据：用户授权本地分析研究快照；不声称原图含角色 ACL。
- 起点：对 conditional_commitment、timed_request 各抽最多 2 个 function；对 incompatible_requirements、contradiction 各抽最多 2 条关系的端点。抽样种子 1729。
- 一跳关系：condition、requirement、commitment、contradiction、incompatible_requirements、answer、rejection。
- R04：额外查询已收集条件节点上的两种冲突关系一轮；与关闭此步骤的同视图基线比较。
- 展示预算：15 个不同源单元，6,000 个源字符，最多 3 条计划。源字符不等于最终生成建议长度。
- 边预算：最多返回检查 120 条不同语义边；这是返回记录数，不是索引构建的 CPU 工作量。为分层抽样检查类型索引的操作单独记录。
- 完整性：闭包最多 128 个节点，超限明确 blocked。review_required 可转换为 verify_binding；缺失来源或无效证据不生成普通建议。
- 权重：reconcile_requirements 8、verify_disagreement 6、clarify_condition 5、verify_binding 3、confirm_timing 2。均为实验参数，不是已学习效用。

## 实际检查结果

首次完整运行：604 个源单元、328 个 functions、8,442 条语义边；37 处带条件引文的绑定均在声明范围内唯一定位。来源位置、函数引文、关系证据的核验未发现无效项。四条 function 的 speaker_resolution 仍为 unresolved；没有把其主体猜成任何参与方。

类型抽样得到 9 个起点；检查 29 条边，形成 19 个候选包：13 个要求兼容性检查、4 个主张分歧核实、1 个承诺条件确认、1 个时间确认。本次候选均通过当前结构完整性检查，但没有独立语义真值验证。

选中 3 个要求兼容性检查包，独立大小分别为 6、9、8 个源单元；去重并集为 14 个单元、709 个源字符。新增成本依次为 6、4、4。条件与时间确认未被选中。

R04 额外提交了 2 个条件节点，但没有返回新的冲突边；与关闭该步骤的 v0.1 相比，本次候选和最终计划未改变。不能把合成例子的提升外推到这张真实图。

## 需要补的字段与规则

1. 角色、目标、每角色文档可见性与目标关联。补齐之前只能输出结构诊断。
2. 标准化主体注册表。现有 speaker/assertor 的 source-bound 标注不自动组成参与方实体；当前匿名 attributions 的数量不是人数。
3. 必要与可选上下文的区分，以及片段可读性判定。当前闭包保守，未做文本重写或人类可读性评价。
4. R05 的意图多样性与语义去重。现有权重使冲突类占满三个位置；源节点去重并不等于建议去重。
5. 更多建议模板。当前只覆盖少量言语行为，不能把未注册类型都当作无用信息。
6. 经过人类核验的议题覆盖／建议质量标签。当前只报告执行、引用与预算事实，task_coverage 和 utility 未测量。
7. CF 的固定 probe 抽象语义。当前只核对状态与四通道有效性，不把文本干预当作实际谈判行动效果。

这些是后续开发项。此次保持 Skill v0.2 的选择规则，不通过临时改变权重或加多样性配额来制造更好看的结果。
