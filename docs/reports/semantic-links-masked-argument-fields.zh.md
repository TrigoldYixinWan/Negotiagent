# 论证字段的遮盖评测协议

可用[单轮 ICL 构图](argument-icl-single-pass.zh.md)直接从原文生成本实验所需字段。下文也保留从冻结 v3 富化的基线入口。

在冻结的原文、检索材料和模型预算下，检验可追溯的论证字段能否帮助模型判断被遮盖的论证关系。重点是某一方究竟质疑了对方的结论、前提还是推理步骤，以及此判断受哪些明示条件限制。谈判和辩论都可以提供样本。本文的主要比较是 `graph_links − graph_generic`，次要比较是 `graph_generic − graph_text`。原有的检索与预算实验另见 [语义链接 ICL 原型](semantic-links-icl-mvp.zh.md)。

## 从冻结图提取论证字段

生产端在 v3 原有图之外按需输出 `argument_instances`。字段从已有文本锚点、函数、命题和语义关系确定性提取。同一输入应得到同一结果，整个过程不新增模型调用。保留原始说话者、命题、函数和关系归属，现有图无需重跑。

| 要保留的信息 | 证据要求 |
| --- | --- |
| 发起者及其论证动作 | 依据实施该动作的说话者与相应原文。引述另一方时保留引述归属。 |
| 目标及其类型 | 保存论证动作指向的原文和可核对的引用。仅在原文支持时标为结论、前提或推理步骤。 |
| 条件及其作用范围 | 每个条件保留逐字跨度和 `applies_to`。功能记录自带的条件限定该行为。命题条件只有在证据唯一锚定该命题时才挂到相应端点。 |
| 字段来源 | 能回查原句、片段和相关的已有节点或记录。对未定位或歧义字段保留未知或空值。 |

粗粒度 `rejection` 无法单独确定反驳目标的类型。共享同一组端点的多条实例各自须有独立原文证据。若冻结图中的明确目标类型覆盖为零，先报告覆盖率，再决定是否单独运行小批量 ICL 补标。反事实记录可用作单独的诊断材料，其协议验证状态只说明编辑和探测符合流程。建议在人工标注中沿用论证动作与命题分层、按目标区分攻击类型的做法，并允许标注员判为不明确。[DialAM 2024](https://aclanthology.org/2024.argmining-1.8/) · [ASPIC+](https://journals.sagepub.com/doi/10.1080/19462166.2013.869766)

从冻结 v3 做零调用投影得到 422 条实例，其中 421 条通过结构检查。39 条有可核对的发起者，累计有 118 条条件绑定。原快照中明确标注反驳目标类型的实例为零。这里的结构检查和字段覆盖仅用于核查管线，真实语义准确率由独立金标估计。

## 遮盖原文端点之间的直接关系

每题用非空 `maskedSourcePairs` 列出需遮盖的 `[sourceId, targetId]` 端点对。实验采用固定证据包，图边无权扩展或重排证据。遍历端点邻接索引时先用无向端点对过滤，所以任何关系类型和两个方向的直接边都进不了两组图提示。两端的原文照常可见，同时可使用证据包内的第三方间接关系。测试题编制时须把已知别名、重复句、重分段形成的等价直连也写入遮盖清单。

例如，原文可以说“审批函仅覆盖原交期”，另一方据此称“所以不能延期”。考题要求判断第三个发言“审批函只写了原交期，不能推出禁止延期”在质疑哪一步。题中遮盖第三个发言与“所以不能延期”之间的直接关系。原文和它们分别通往审批函句子的其他关系仍可使用。题目、检索种子和模型输入中均不提供金标关系。

## 同一证据包上的三种输入

使用 `--experiment argument-fields`。每道题独立预定有序的 `evidenceSourceIds`，它必须是 `allowedSourceIds` 的子集。三组共享相同顺序、相同引用标识和相同内容的原文。固定模型、截止时间、评测题、原有 ICL 示例与上下文上限。每题分别调用三次。细粒度字段会增加上下文，因此记录各组的实际长度和延迟。

| 组别 | 给模型的输入 |
| --- | --- |
| `graph_text` | 共享的原文证据。 |
| `graph_generic` | 共享的原文证据和未遮盖的粗粒度链接。 |
| `graph_links` | 共享的原文证据、相同粗粒度链接和可追溯的细粒度论证字段。 |

模型按题输出 `arguments`。有标注的工作负载在 `gold.arguments` 中使用相同结构。每个条目包括 `sourceId`、`targetId`、`sourceQuote`、`targetQuote`、`actor`、`targetKind` 和 `conditions`。`actor` 使用独立标注的规范标签或空值。`targetKind` 取 `premise`、`inference`、`conclusion` 或空值。`conditions` 保存精确的 `{sourceId, quote, appliesTo}` 列表，`appliesTo` 取 `source` 或 `target`。金标的引用与条件来源都须在固定证据包内。遮盖清单和金标留在模型输入之外。

主指标为全部有金标题目的严格答对率。端点、原文引文、发起者、目标类型和条件须匹配同一论证实例。超时和无法解析的输出计入分母。另报各字段及证据不足题上的分项结果、失败和超时数。同一自然题在三组之间作配对比较。工作负载格式见 [实验入口](../../scripts/semantic-link-experiment.mjs)。

## 自检与自然样本

1. 自检确认 v3 冻结、提取可复现、证据引用可回查、遮盖端点无法通过遍历或直接渲染暴露、三组的原文包一致。手写样例可以检测这些实现约束。
2. 自然样本先从独立谈判或辩论记录中建立 24 题的小型诊断集，按独立记录或情景族分组。覆盖反驳结论、质疑前提、质疑推理步骤、条件改变及证据不足的例子。第一人从原文盲标全部三组共用的题；第二人独立双标覆盖各类型的 6 题和歧义题，裁决分歧。只标回答所需的几个原文跨度和字段。开发示例、释义和反事实变体按原文分组留出。这个规模用于诊断，正式推断需减少按场景聚类的不确定性。
3. 独立抽样复核 `argument_instances` 中的每个字段，将缺失、错误与准确但无助于答题分开记录。比较三组的配对结果，并展示不同目标类型和证据不足题上的错例。探索结果报告逐记录或逐情景族的效果。后续估计总体不确定性时按记录或情景族重采样。

通过自检可确认实验程序满足这些约束。通过盲标自然样本可检验在所选模型、截止时间和材料下，细粒度字段对遮盖论证关系推断的增量价值。推理速度、较小模型能否追平较大模型以及跨场景泛化需要额外实验。

## 运行入口

以下命令从仓库根目录执行。只检查三组组包和遮盖的合成回放，无需模型配置。

```powershell
node scripts/semantic-link-experiment.mjs --experiment argument-fields --fixture tests/fixtures/semantic-argument-experiment.json
```

从发布图生成新的富化快照，输出参数指定一个新文件。工作区的 Python 环境须可导入 `semgraph`，例如在当前 PowerShell 中设置 `$env:PYTHONPATH = 'semantic-graph-pipeline/src'`。

```powershell
python semantic-graph-pipeline/scripts/project_graded_argument_instances.py --graph BASE_GRAPH --output ENRICHED_GRAPH
```

目标类型的补标可选。预先按粗关系类型和可定位的源锚点选少量未标注实例，将 ID 写入 `IDS_JSON` 的字符串数组。补标器只从已富化原文图取材料，一次调用最多覆盖 12 个实例，首轮不自动重试。投影器再次检查补标是否指向正确实例及原文范围。筛题与补标不依赖留出问题或金标。

```powershell
node --experimental-transform-types --env-file=.dev.vars scripts/semantic-link-refine-targets.mjs --graph ENRICHED_GRAPH --candidate-ids IDS_JSON --adapter scripts/semantic-link-chat-adapter.mjs --model MODEL_ID --output TARGETS_JSON
python semantic-graph-pipeline/scripts/project_graded_argument_instances.py --graph BASE_GRAPH --target-annotations TARGETS_JSON --output TYPED_GRAPH
```

首轮只配一个固定模型和时限，每题三次调用。`ENRICHED_OR_TYPED_GRAPH` 和 `HELDOUT_MANIFEST` 分别是富化图和独立留出题，输入结构可参考合成回放文件。主对照估计细粒度字段作为一个包的增量效果，分字段分数用于诊断。自然题中的等义引文和同等有效的替代解释可以二次盲审。

```powershell
node --experimental-transform-types --env-file=.dev.vars scripts/semantic-link-experiment.mjs --experiment argument-fields --graph ENRICHED_OR_TYPED_GRAPH --manifest HELDOUT_MANIFEST --adapter scripts/semantic-link-chat-adapter.mjs --model MODEL_ID --timeout-ms DEADLINE_MS
```
