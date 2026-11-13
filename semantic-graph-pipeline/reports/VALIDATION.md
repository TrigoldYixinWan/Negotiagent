# 本次构建与验证报告

完整流程和所有MUST检查已完成；自然语言效果尚未获验证。运行说明见[README](../README.md)，调整说明见[ADJUSTMENTS](../docs/ADJUSTMENTS.md)。

## 实际跑通的内容

- 全套自动测试：190 passed，46.12秒。
- 最后仅修改英文编辑复核提示后，相关provider/HTTP集成测试再次执行：35 passed，13.77秒。
- 最终演示：`python run.py demo --output runs/release_demo`，退出0。
- 模式：明确为synthetic_rules，无LLM训练，不伪装为真实模型结果。
- 两篇生成文档，18个原文节点；64个真实文本/检验状态全部与独立真值一致，响应覆盖率100%。
- 按当前候选设计导出80条交互记录，raw/background/residual最大误差均为0。
- 独立真值还定义了其他144条组合记录，本次未导出；不将这些记为零，也不声称全部交互已恢复。
- 图JSON与离线HTML已生成；图脚本通过Node语法检查，未做浏览器视觉验收。

[打开最终示例图](../runs/release_demo/graph.html)，[独立真值评估](../runs/release_demo/evaluation.json)，[机器可读摘要](validation.json)。

## 真实API与HTTP集成分别记录

真实接口检查使用现有显式配置，返回HTTP 401，没有成功模型完成。状态见[live_connectivity.json](live_connectivity.json)。未重试认证失败，不寻找其他凭据。

本地HTTP集成测试使用实际OpenAI-compatible适配器和本地模拟服务器，验证完整八阶段、JSON/Schema、重试/错误处理和图导出。服务器返回限定合成规则结果；这验证网络适配与编排接口，不验证LLM语义能力。

用户提供有效配置后，可运行README中的check-api与live命令。现有代码没有缺失的模型调用stub，fixture是公开标记的受限演示后端。

## 已集中暴露的调整设计

52个配置路径均登记用途、风险、敏感性与下游阶段。八份英文prompt可单独修改。每次运行保存配置、提示、实现指纹和设计清单。变更规划只读旧运行，实际修改后使用新目录重跑。

[可调整设计注册表](../design_registry.yaml)，[跟踪清单](../docs/TUNING_BACKLOG.md)，[实际变更计划示例](change_example.json)。

当前没有跨运行缓存或局部重跑引擎；阶段影响表给出应重新考虑的范围，不伪称可以无风险复用旧语义评分。

## 验证中修正的问题

原文引文定位、图节点类型、缺失角点、同模型盲审缓存隔离、控制替换漏审、检验合同未解决状态、部分独立通道、符号检查目标范围、协议采样设置、全文词级背景、整组复核证据、实际提供者模式、单模型标签、超限输入与只读评估均有修正与相应检查。

抽取未覆盖的原文跨度保留为不可编辑的未解析节点，原始覆盖率不会因此被美化。默认完整性门槛会使这些案例进入复核。

## 假设审查

两轮同模型家族的独立代理审查已完成。第一轮发现的问题已修复或明确声明；第二轮未发现剩余未声明语义/接口选择。状态为same-family / provisional，只表示有界范围内的假设记录核对，不表示语义正确、无损效果或研究结论通过。

[第一轮](../implement-stage/SILENT_ASSUMPTION_SWEEP_ROUND1.json)，[最终审查](../implement-stage/SILENT_ASSUMPTION_SWEEP.json)。

## 语义选择（完整记录）

以下为ask=never模式下的明确选择。即使代码测试通过，这些语义选择也仍需要真实文档校准。

| ID | Unspecified choice | Chosen | Class | Source |
|---|---|---|---|---|
| A-002 | Meaning of successful simple-data test | Separate restricted-grammar synthetic correctness, HTTP adapter integration, and any live LLM result; no natural-language accuracy claim from fixtures | semantic | default |
| A-003 | Evidence semantics | Independent support/refutation, no contradiction explosion, missing evidence differs from explicit negation; unresolved never becomes zero | semantic | default |
| A-004 | Initial inputs and editing | TXT/Markdown; source-grounded units; exact validated hide/replacement; unsupported or overlapping ambiguous edits are unresolved | semantic | default |
| A-005 | Baseline and effect definition | Local anchored finite differences on fixed probe/context/operation, raw/background/residual retained; no Shapley or full-document completeness claim | semantic | default |
| A-006 | Background definition | Fixed matched local entity-binding controls proposed before scoring; common masks; global rename is invariance, not null | semantic | default |
| A-007 | Model and review choice | Frozen pluggable OpenAI-compatible backend plus explicitly synthetic rule backend; blind two-judge protocol; escalation remeasures whole family | semantic | default |
| A-009 | Candidate and cost limits | Bounded candidate order/world/call budgets; retain all source nodes and explicitly report unmeasured families | semantic | default |
| A-010 | Evaluation | Independent generated expected labels/effects kept outside provider inputs; no automatic noninferiority claim | semantic | default |
| A-013 | Quality comparison | No silently accepted performance degradation; configurable gates and unresolved queues, no promise before evaluation | semantic | user |
| A-015 | Small-world sampling | Score complete table when it fits the configured distinct-world cap; otherwise keep only complete candidate families, with explicit uncovered families | semantic | default |
| A-016 | Reviewer independence in local/live smoke | Fixture judges are deterministic copies; existing live model may be reused for two blind requests, labeled same-model rather than independent-family evidence | semantic | default |
| A-018 | Unassigned input units | Units omitted from probe edit/withhold lists remain fixed; no source text is silently removed, but unparsed evidence prevents complete negative judgments | semantic | default |
| A-019 | Cooccurrence baseline | Segment-level normalized lexical token-pair counts, configurable case/minimum token length; tokenizer is a replaceable module, not semantic truth | semantic | default |
| A-020 | Restricted proof checking | Only three explicit permission/prohibition target pairs with fully parseable English evidence receive rule checks; disagreement yields unknown, unsupported targets receive ID/contract checks only | semantic | sweep |
| A-021 | Shared edit groups | Multi-unit edit groups require an upstream merged intervention unit; reject independent masking rather than split a declared inseparable group | semantic | sweep |
| A-022 | Background semantic acceptance | Review full original-to-control replacements before masks; failure stops the background protocol; lexical raw/control counts both use full documents regardless of probe withholding | semantic | sweep |
| A-024 | Partial independent channels | Preserve agreed positive witnesses when opposing channel alone is unknown; the default require_complete_evidence gate separately blocks ALL numeric responses if extraction coverage is incomplete, while absence always requires complete judgment coverage | semantic | sweep |
| A-025 | Escalation provenance/evaluation | Export final family proof paths with family/protocol IDs; canonical response evaluation covers base blind protocol only, final effect evaluation uses actual per-family protocol | semantic | sweep |
| A-029 | Unparsed source retention | Source spans omitted by extraction become noneditable unresolved nodes; preserve raw text without inflating the measured extraction-coverage gate | semantic | default |

## 接口选择（完整记录）

| ID | Unspecified choice | Chosen | Class | Source |
|---|---|---|---|---|
| A-001 | Integration with existing app | Separate Python project and CLI; no app changes | interface | default |
| A-008 | Configuration boundary | Typed YAML plus versioned English prompt directory, central design registry and dependency-aware change planner | interface | default |
| A-011 | Credential handling | Use operator environment or explicit env file; never persist keys in outputs, provenance, config snapshots or logs | interface | default |
| A-012 | Prompt language | All maintained pipeline instructions and few-shot prompt text English; source documents may use other languages | interface | user |
| A-014 | Live-test scale | Start with small existing-credential HTTP check, then bounded minimal document; no large paid campaign | interface | default |
| A-017 | Graph export | Bipartite JSON with source/probe/factor nodes, overlapping membership and raw/background/residual channels; HTML is an inspection view, not a truth validator | interface | default |
| A-023 | Protocol identity | Includes model settings, prompt/schema, reviewer and quality policy; unresolved probe contracts cannot produce accepted numeric responses | interface | sweep |
| A-026 | Execution-mode reporting | Mode reflects all actually used providers, including escalation; live escalation plus fixture base is mixed, not synthetic-only | interface | sweep |
| A-027 | Evaluation immutability | evaluate prints a read-only report by default; optional output must be a new path and never silently replace the baseline evaluation | interface | sweep |
| A-028 | Context resource limit | max_input_chars guards original text and full maintained prompt plus serialized stage input; oversize tasks fail explicitly rather than truncate | interface | sweep |

## 后续验证边界

目前没有自然文档人工标注、独立模型系列的质量对照或非劣实验，因此成功率和真实语料无损性仍未知。长文分块、PDF/OCR、多单元绑定组的通用编辑与大规模主动补采样尚未提供；对应边界在README和调整清单中公开。

分支：`codex/icl-semantic-pipeline`。所有改动局限于独立项目目录，原应用不依赖这些代码。

