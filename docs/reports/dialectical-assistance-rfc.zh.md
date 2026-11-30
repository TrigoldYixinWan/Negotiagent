# 辩证图、选图技能与谈判辅助文本 RFC

集中维护的实现、运行入口及模块说明见[流水线总 README](../../dialectical-pipeline/README.md)。

本 RFC 记录首版决策。训练参考接口、PCST 风格保底、同视图技能演化、受限措辞和三臂共同核查界面以各模块的当前 README 为准。 [选择与训练](../../dialectical-pipeline/selection/README.md) · [措辞](../../dialectical-pipeline/rendering/README.md) · [真人实验](../../dialectical-pipeline/study/README.md)

基线提交 `cc62738bdae9e5de814989aff043025bc794c3f0`。目标是在一个离线 CLI 中复现同场会前快照的双层图、选图轨迹、决策卡、两档 Chatbot 对照及去标识实验包。

## 盘点与改动边界

| 现有入口 | 改动与兼容策略 |
| --- | --- |
| `argument-context.mjs`、`build-argument-graph.mjs`、`semantic-links.mjs` | 保留旧 `sentences/argument_instances` CLI、批次及遮盖夹具。新快照输入导向命题与原文双层图，新读取器使用双层邻接。 |
| `graph_policy.py`、`assistant-skill.ts`、`sandbox/pipeline.ts` | 保留旧 ControlView 诊断及沙盒固定参考结果。新选择器和规则进化复用独立、去文本且结构化的执行反馈。 |
| `prepared-graph.ts` | 保留已有研究图投影的调用方式。新决策卡读取命题级引用，提供 HTML 渐进披露和 Markdown 渲染。 |
| `negotiation-prep-replay.mjs`、`semantic-link-experiment.mjs`、`semantic-argument-evaluation.mjs` | 兼容现有合成回放和严格评分，扩展原子诊断、宽松跨度匹配、独立装包基线和真人实验包。 |

## 契约与实现选择

1. **快照与引用。** `caseId/familyId/snapshotId/roleId/asOfTurn` 随产物传递。`documents[]` 含文档 ID、原文、可见时点、允许角色和话段。构图前过滤权限与截止，快照另存授权原文摘要。跨阶段锚点统一为 `{documentId,start,end,quote}`，使用原文 Unicode 码点半开区间。旧的句内偏移继续由旧入口处理。无法定位的条目不可进入事实、证据池或用户卡片。语义充分性需要忠实度审核，字符核对只证明引用可回查。
2. **双层图。** `dialectical-1` 包括 `documents/passages/propositions/contains/edges/clusters/candidatePairs`。Plan A 用混合候选主题簇与簇内全配对批判。Plan B 用扩大话轮邻域、回指和混合远邻，并支持粗标签。主题冲突、跨方提及、未决依赖在构图产物中记录。独立的人类参考对只进入召回审计，正式门槛为跨话轮召回至少 85%。合成夹具只能验证审计器。
3. **选图。** `subgraph-control-1` 只向策略暴露匿名候选、邻接、成本和结构特征。所有 Plan 共用权限、跨度、条件闭包和预算掩码。Plan A 用冻结模型之外的线性策略训练。Plan B 用带成本惩罚的边际覆盖贪心。Plan C 在沙盒开发家族评估与反思文本规则，保留 Pareto 候选。选包动作和实谈参考都不修改图。
4. **渲染。** 新入口从合格证据包生成四槽位卡。事实状态指可核查的原文记录或立场。开放依赖可提出问题，假设分支须带原文基线与触发条件。HTML 与 Markdown 共享一个预算后产物。图与检索技术字段不进入人类正文。
5. **评估。** Chatbot 基线从授权原文进入相同模型适配器，长上下文读取完整可容纳的快照，混合基线独立检索与重排。每个系统独立计算装包和资源，提供同限额结果与覆盖失败状态。自动核算热点、回应与认知代理，真人准确率、核验时间和 NASA-TLX 独立记录。实验导出只接收已经冻结的对照产物，去标识并隔离探针金标。
6. **验证。** 无注册的真实模型和私有语料参与本次离线冒烟。构图、选择、渲染、基线和导出各自有本地测试，最后用同场合成快照端到端核查。旧夹具保留并运行回归测试。

## 离线执行

```powershell
$runDir = Join-Path ([System.IO.Path]::GetTempPath()) ("dialectical-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $runDir | Out-Null
node --import tsx dialectical-pipeline/run.mjs --fixture --output-dir (Join-Path $runDir 'research') --study-public (Join-Path $runDir 'participants') --study-key (Join-Path $runDir 'private-key.json')
```

`research` 包含三个带引用互动的 HTML、对应 Markdown、冻结的 `comparison-snapshot-*.json` 和 `research-report.json`。实验包把被试任务资产与独立答案键分开。`syntheticFixture: true` 标记这些结果来自确定性夹具。独立跨话轮攻击审计和真人研究用于测量实际效用。

### 数据、模型与运行配置

- `--input` 读取 `{cases, familySplits, config}`。每个案例含 `snapshot`、`query` 和可选 `study`。`familySplits` 将家族唯一映射到 `train`、`dev` 或 `test`。`config` 可选 `builderModel`、`chatbotModel`、`graph.plan`、`selector.plan`、`chatbotBudgets` 和 `chatbotArmBudgets`，并提供 `budgets.maxCards/maxSources/maxBriefBytes/maxExpansions`。两套 Chatbot 共用 `chatbotModel`。长上下文输入完整授权文档，超过独立输入预算时记录失败。混合 RAG 将 BM25 与冻结向量排序做倒数秩融合，随后使用查询覆盖或注入的重排函数。实际输入由配置的计数器测量，默认使用 UTF‑8 字节。
- `--adapter scripts/semantic-link-chat-adapter.mjs` 使用已有聊天适配器。Plan A 和 Hybrid RAG 可以从 `EMBEDDING_API_URL`、`EMBEDDING_MODEL` 和可选 `EMBEDDING_API_KEY` 读取冻结向量接口。模型接口按照既有 `LLM_*` 配置接入。Plan B 可从已有文本召回降级，混合基线的稀疏降级必须显式配置并标记。离线夹具不需要这些配置。
- 决策卡和两个 Chatbot 默认使用简体中文，原文引证保留来源语言。可在开发集调试并冻结两臂共享的 `chatbotBudgets.guidance`。冻结配置随实验存档。
- 训练与留出测试由家族隔离。若 `selector.plan` 为 `A` 且未提供权重，CLI 从 `train` 家族建立匿名控制视图后训练，权重随报告写出。可独立用 `node scripts/train-subgraph-policy.mjs --input TRAIN_VIEWS --output POLICY_FILE`。`selector.plan: B` 运行确定性覆盖贪心。`selector.plan: C` 可载入通过 `evolveSandboxSkills` 进化的版本化规则，由冻结模型读取匿名特征并生成优先权，再交同一硬门控执行。开发家族中的 GEPA 风格进化记录裁决反馈、规则版本与非支配前沿。
- `--gold` 文件按 `bySnapshot[snapshotId]` 保存可选 `attackPairs`、`claimAudit` 和 `reference`。对照系统先冻结结果，再读取金标。`reference` 绑定 `caseId/familyId/snapshotId/sourceSha256`，各臂共用 `hotspots: [{id,weight}]`。每臂分别给出 `assessments: [{id,grounded,actionable,concise,reasonableContingency}]` 与 `hotspotMatches: [{atomId,hotspotId,score}]`。未裁决的语义项保留缺失状态。热点召回按参考权重计分，精确率以展示的原子项为分母。总文本字节、独立待核查单元、按呈现顺序的证据文档跳转是界面代理。

### 单独核对构图召回

```powershell
node dialectical-pipeline/graph/audit-dialectical-graph.mjs --graph GRAPH_JSON --gold INDEPENDENT_ATTACK_PAIRS_JSON --threshold 0.85
```

人工参考对可用 `from/to` 指明发起与目标话段，并标明 `crossTurn`。审计独立报告覆盖与漏召回，未过门槛返回退出码 2。命题审计以另行冻结的逐条 `entailed/decontextualized` 判定和可核查元素映射输出三项指标。字符级宽松 IoU 与严格匹配并列，保留端点及条件绑定限制。宽松跨度命中只说明引文大致重合。

### 真人实验包

每个案例准备一条常规任务、一个有明确合成误导刺激的探针、一个材料不足的探针。至少三个独立家族才能做三条件交叉平衡。被试看到别名化的来源、证据位置与对应的冻结输出，实验条件键、题型和参考答案另存。人工审阅去标识文本，位置保持型替换维持可核查引用。公开包也包含卡片端 HTML、任务时限、顺序表和事件 schema。事件分为打开展示卡、点击出处、展开二级材料、焦点变化、提交答案、计时和 NASA‑TLX。接收端按参与者序列校验事件，答题表现和主观负荷按人类实验单独统计。

## 研究来源与工程对应

- 可核查识别、歧义拦截和去语境化借鉴 Claimify。独立命题与原文层采用 PropRAG、ProStruct-RAG 和 HippoRAG 2 的建模思想。抗辩对象使用 ASPIC+ 的前提、推理和结论分类，角色与话轮区分参考 DialAM。 [Claimify](https://aclanthology.org/2025.acl-long.348/) · [PropRAG](https://aclanthology.org/2025.emnlp-main.317/) · [ProStruct-RAG](https://aclanthology.org/2026.emnlp-main.294/) · [HippoRAG 2](https://proceedings.mlr.press/v267/gutierrez25a.html) · [ASPIC+](https://doi.org/10.1080/19462166.2013.869766) · [DialAM](https://aclanthology.org/2024.argmining-1.8/)
- 确定性选包采用允许的代价惩罚覆盖贪心。图的方向距离进入轻量策略，规则层支持自然语言反思。 [G-Retriever](https://proceedings.neurips.cc/paper_files/paper/2024/hash/efaf1c9726648c8ba363a5c927440529-Abstract-Conference.html) · [SubgraphRAG](https://arxiv.org/abs/2410.20724) · [GEPA](https://arxiv.org/abs/2507.19457)
- 辅助文本以情境拆解和选择性核查为核心。点击引用降低核查路径的操作成本。条件推演保留触发前提与原文基线。 [谈判共创](https://arxiv.org/abs/2410.09139) · [Fok 与 Weld](https://doi.org/10.1002/aaai.12182) · [Buçinca 等](https://arxiv.org/abs/2102.09692) · [Vasconcelos 等](https://arxiv.org/abs/2212.06823) · [ExplainMeetSum](https://aclanthology.org/2023.acl-long.731/)
- 原子评测分别衡量热点覆盖、忠实度、可执行性和简洁度。真人试验记录决策正确性、校准和核查时间。 [ICAT](https://aclanthology.org/2025.findings-acl.693/) · [FineSurE](https://aclanthology.org/2024.acl-long.51/) · [ACE](https://aclanthology.org/2024.emnlp-main.709/) · [人工决策的解释效用](https://aclanthology.org/2024.findings-emnlp.439/)
