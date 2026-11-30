# 可调设计追踪表

本表记录当前最可能需要反复调整的部分。配置字段的完整机器可读清单在 `design_registry.yaml`，每次运行另保存 `adjustable_designs.json`。所有修改先看变更计划，再创建新运行，不修改历史结果。

| ID | 设计与当前选择 | 调整入口 | 当前证据/状态 | 调整后至少检查 |
|---|---|---|---|---|
| T-001 | 真实模型接入 | models.*、本地env文件 | 既有端点认证返回401；真实LLM未验证 | check-api、单篇小运行、凭据不落盘 |
| T-002 | 盲审模型独立性 | models.reviewer、review.blind_judgment | 合成是确定性后端；live.smoke为同模型两次请求 | 模型分歧、人工真值、相关错误；不得把两票当真值 |
| T-003 | 信息颗粒度与可编辑性 | extract/normalize英文提示、edit_group合同 | 单句规则示例通过；自然文档待标注 | 规则/否定/例外召回、出处、可独立编辑 |
| T-004 | 检验范围和反对命题 | probes.md、Probe合同 | 启动/自检等小例；复杂模态待校准 | 主体、时间、权限语义、直接结论泄漏 |
| T-005 | 匹配背景保持量 | controls.md、background.* | 两种局部绑定替换；实体词频不严格保持 | 原文->背景语义审查、偏差表、固定Q与敏感性 |
| T-006 | 高阶关系与成本 | candidates.md、sampling.* | 单/二/三阶中选定关系测试通过 | 完整角点、未测覆盖、替代作用符号 |
| T-007 | 语义检验示例与评分 | judge.md、contracts.Response | 四态/角色/必要条件示例；真实ICL待测 | 双侧冲突召回、部分正证据、未知率、协议变更 |
| T-008 | 质量接受与回退 | quality.*、review.*、escalation模型 | 缺失/错误路径与整组升级有回归测试 | 质量与覆盖一起比较，不能靠弃权或放宽门槛美化 |
| T-009 | 共现词元与窗口 | cooccurrence.*、cooccurrence.py | 英文词元演示；不是中文分词器 | 窗口分母、大小写、词表变化、带符号残差 |
| T-010 | 长文与复杂语义 | max_input_chars、模型上下文、提示 | 超限明确拒绝，不截断；无自动分块 | 跨段指代、例外覆盖、完整联合前提 |
| T-011 | 输出与图检查 | artifacts.py、graph输入合同 | 重叠因子/多通道离线HTML | 原文节点、复核证据、协议与未知状态 |
| T-012 | 调整后的质量比较 | 独立数据、evaluation.py、验收合同 | 合成真值与候选覆盖分开计分 | 封存自然测试集、分层结果、成本、非劣证据 |

## 记录下一次调整

每轮记录请求、旧运行、修改的配置/提示、变更计划、新运行、对照指标与是否保留。以下模板可复制到新文件：

```text
Adjustment ID:
User request:
Baseline run:
Changed configuration paths / prompt files:
Saved change-plan path:
Affected semantic assumptions:
New run:
Quality, coverage and cost comparison:
Decision / remaining questions:
```

任务文字和中文解释可以使用中文，实际LLM指令与示例继续仅在英文prompt文件维护。若需求跨越模块边界，先更新合同与假设记录，再改代码。

# Functional overlay follow-up

- [ ] Independently adjudicate the 68 imported functional records, especially the unresolved `Yeah` binding and acceptance force of `You got it`.
- [ ] Extend the current single-document act-binding contract to explicit cross-document references, preserving source attribution.
- [ ] Validate matched functional backgrounds before enabling residual effects; retain raw effects for familiar but valid relations.
- [ ] Evaluate effect directions and edit validity on held-out human-labeled cases; the 25 authored versions do not estimate generation success rate.
- [ ] Complete visual browser acceptance when local artifact navigation is available; offline DOM/JavaScript checks are recorded for this release.

Adjustment ownership and impact paths: `docs/FUNCTIONAL_PIPELINE.md`. No changes to model weights are required.

