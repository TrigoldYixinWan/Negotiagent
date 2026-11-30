# 与现有 schema 的映射

本协议名为 `graded-control-view-draft-1`，是拟议的内部投影，不是对原始 `graded-1` schema 的修改。实例没有原文，不能通过原始图的完整校验器，也不应该用空字符串伪造必需引文。

后续真实适配器实现了 `graded-control-view-1`。主要差异：不虚构 goal_refs 或稳定角色注册表；`attributions` 记录每条来源归属的匿名引用，role 固定 unknown，identity_state 固定 not_normalized；task 明确为 structural_diagnostic。保留抽样 ticket、字符成本、缺失依赖状态，以及完整的类型化字段白名单。参见 [real-graph-run.md](real-graph-run.md)。

当前依据为项目内 `semantic-graph-pipeline/src/semgraph/graded_extraction.py`、`graded_counterfactual.py` 及 `exports/shared_negotiation_graph_v3/INTEGRATION_REPORT.md` 的 schema 说明。不要把应用的 `lib/negotiation-graph.ts` MappingGraph 与这个分层句子图视为同一种 schema。

## 字段来源

| 控制视图字段 | graded-1 来源 | 处理方式 |
|---|---|---|
| `nodes[].ref` | sentences[].id | 每次任务重新映射，原 ID 留在内部 |
| `doc_ref`, `unit_kind` | doc_id, unit_kind | 文档匿名化；保留 sentence/fragment 区别 |
| `relations[].ref`, `source`, `target` | semantic_edges[].edge_id/source/target | 重映射；不同时重复加载 relations 的展开项 |
| `relation_type`, `direction`, `status`, `resolution_status` | semantic_edges 对应字段 | 保留实际枚举和状态，不转换为概率 |
| `scope_refs`, `evidence_refs` | scope_sentence_ids, evidence[].sentence_id | 去重、映射，移除引文和偏移 |
| `functions[].ref`, `source`, `target_refs`, `scope_refs` | function_id, source_sentence_id, target_sentence_ids, scope_sentence_ids | 保留 source→target 绑定，不以 scope 代替 target |
| `function_type`, `status`, `speaker_resolution` | functions 对应字段 | function status 与 speaker_resolution 分开 |
| `speaker_ref`, `actors[].role` | speaker + 内部角色映射 | 新的适配层字段；自由文本 speaker 不是可靠实体 ID，不能简单相同字符串合并 |
| `condition_refs`, `condition_binding` | condition_quotes；可结合 propositions[].conditions | 新的适配层字段；在声明 scope 中定位引用，存在歧义则标 ambiguous，不能猜最近节点 |
| `nodes[].context_refs` | proposition 条件、证据及 speaker_evidence 的 sentence_id | 新的适配层依赖闭包，不输出 paraphrase 或引文 |
| `nodes[].evidence_state` | 内部 span 和来源可见性校验 | 新的状态；`locatable` 只表示可定位，不表示真实 |
| `nodes[].cost` | 内部长度计算或明确的单位成本 | 新字段；示例每个 source unit 成本 1 |
| `task.seed_refs`, `goal_refs` | 用户目标 + 内部谈判前映射 | 新字段；不使用未来 transcript 或评估标签 |
| `coverage.assessed_pairs_exhaustive` | coverage / 查询账本 | 当前真实图全局并不穷尽；区分未检查与判断为 none |

不输出 `text`、`quote`、`source_quote`、`keywords`、proposition 文本、concept labels/terms、speaker/ assertor 原字符串、文件名路径、rationale、probe、opposing_target、edited_text、old_text/new_text、模型自由文本或向量。必须使用字段白名单重建对象，不能仅删顶层 text。示例 JSON 的任意字符串也不代表可以在生产中接受模型自由字符串；生产需要枚举和引用校验。

当前图没有标准化角色、目标优先级、访问控制或谈判效用。适配器必须补上角色可见性与任务上下文。不得从某边存在、reviewed 或 CF 变化中生成“用户收益”字段。结构仍可能包含敏感关系；本草案保证的是不输出原文，而非形式化匿名性。

## 方向与缺失

- source/target 是规范存储端点，箭头由 direction 决定。检索 incident edges 不表示可以反向推理。
- 使用 semantic_edges 会保留 non-none，包括可能 unresolved 的边；根据该条 claim 自己的状态判断。
- `relations` / `queries` 用于内部检查覆盖与 none/unresolved，queries 不是用户问题列表。
- 不可访问、未检查、unresolved 和已审查 none 是不同状态。

## 保守证据闭包

1. Function anchor：加入 source、target_refs、scope_refs、condition_refs、evidence_refs。
2. Relation anchor：加入两端、scope_refs、evidence_refs。
3. 对集合里的每个节点加入其 context_refs；对 source 在集合中的每个 function，加入第 1 步的关联节点，重复至稳定。
4. 不自动加入所有以集合节点为 target 的 functions；也不沿所有语义边求连通分量。发现新问题是 R04 的职责。
5. 任一必需节点不可访问、证据不可定位或依赖绑定未解决时，标记不完整。不要从包中静默删除该节点。

这是一版保守策略，可能过宽。后续可将 scope 划分为必需／可选上下文，但需要内部审查支持，不能仅为提高覆盖率删减。检查预算耗尽则明确返回闭包未完成，不输出完整包。

完整性还应按意图检查：条件性计划需要明确的条件与主体；冲突计划需保持两端归属。未知主体仍能进入 `verify_binding`，但不能被指认为某方。示例只实现全部 resolved 且可定位的分支。

## 计划合同

```json
{
  "intent": "clarify_condition",
  "anchor_ref": "F2",
  "focus_refs": ["N2"],
  "context_refs": ["N1", "N3"],
  "function_refs": ["F1", "F2", "F3"],
  "relation_refs": [],
  "rule_ids": ["R02", "R03", "R05", "R06"],
  "template_id": "confirm_condition_before_reliance",
  "epistemic_mode": "source_attributed_check"
}
```

引用只能解析到当前角色可见的源内容。计划中的 function_refs 是包闭包涉及的来源关系，不表示每项 function 都是单独建议。来源成本按所有计划中 focus/context 的并集计算。最终用户看到的引用和文本不能计作“额外免费内容”；本例成本单位为源单元，生产应另行固定字数或 token 预算。

## 反馈合同与现有接口

现有 `lib/sandbox/feedback.ts` 仅输出分数、失败频次与固定建议标签。本草案拟增加结构化 rule diagnostics，不能向现有接口直接塞入完整轨迹。

允许输出：规则 ID、有限枚举模式、候选/错误数量与分母、覆盖率、展示成本、修订变量。禁止输出：node/case/source/goal IDs、引用列表、原文、模型自由理由。聚合诊断可以描述“有 1 个 condition 节点的 conflict 前沿未检查”，但不能返回它的匿名或真实编号。

内部评估器可以访问封存标签；控制器与优化器不能读取。此仓库示例只展示函数级分离，不建立安全执行沙箱，也不实现真实适配器、LLM 生成器或评估 API。

上段限制针对原匿名演示脚本。新增真实图 CLI 已实现本地适配器、严格 JSON 边界、受预算限制的诊断控制器及白名单聚合反馈；仍未实现 LLM 文本生成、人工标签评价、应用 API 或进程级安全沙箱。
