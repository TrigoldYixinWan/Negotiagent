# 功能性句元的表示与维护：文献检索记录

检索日期：2026-11-14。范围：连接其他句元、应答、确认、同意、接受、纠正、限定及表达模态的语言片段。本文是文献分析与设计建议；没有改动现有 pipeline、提纯结果或图数据。

检索以原论文、作者标注手册和作者仓库为依据，覆盖基础工作及 2024—2026 年后续工作。本地 `papers/`、`literature/` 没有提供论文；未配置的参考管理器未纳入。arXiv API 本轮未成功返回，arXiv 文献通过原始论文页面读取。没有安装、运行或复现下列外部解析器。链接可访问不等于当前环境可以直接运行。

## 核心发现

这类表达已有直接研究传统，主要位于篇章分析、对话行为、对话论证和形式语义领域。它们不能全部归为一种“逻辑符号”：连接词可以提示篇章关系；回答、接受和承诺属于不同交际行为；否定、量词和模态需要作用域；短片段还可能需要补全先行命题。

对我们此前设计最重要的修正是：**内容功能、交互功能和显示状态不应作为互斥分类。** 同一片段可以贡献命题，同时回答一个问题、接受一个提议；界面是否折叠则是另一项决定。ISO/DiAML 的多维标注、DDA 的带类型多重依赖以及 DialogBank 的分层存储都支持这一调整。这里的双轴设计是我们的整合建议，不是某个标准的原样字段。

## 原始文献与表示方式

| 工作 | 出处与状态 | 如何维护这种功能 | 对我们的意义和边界 |
|---|---|---|---|
| [SWBD-DAMSL 标注手册](https://web.stanford.edu/~jurafsky/ws97/manual.august1.html)，Jurafsky、Shriberg、Biasca，1997 | 作者标注手册 | 区分 backchannel、Agree/Accept、Yes-answer、acknowledge-answer 等 | `Yeah` 的字面形式不能决定它是同意、肯定回答还是仅表示听到了；分类仍需上下文。 |
| [Towards Finding and Fixing Fragments](https://aclanthology.org/P05-1031/)，Schlangen，2005 | ACL 2005 | 把非完整句识别和先行对象定位作为相关但不同的任务 | 识别“这是省略表达”不等于已经找到了它补充或回答的内容。 |
| [The ISO Standard for Dialogue Act Annotation, Second Edition](https://aclanthology.org/2020.lrec-1.69/)，Bunt 等，2020 | LREC 2020；介绍第二版标准 | 功能片段、说话人、交际功能与维度；functional dependence、feedback dependence、rhetorical links；可增加语义内容层 | Answer、Agreement、AcceptOffer 等需要关联相应对象；反馈理解与接受提议不能混为一类。 |
| [DialogBank](https://link.springer.com/article/10.1007/s10579-018-9436-9)，Bunt 等，2019 | Language Resources and Evaluation | stand-off 文件分开保存 token、功能片段跨度和行为标注 | 原文与分析层解耦，支持重叠、多功能及标注修订；这是一种维护规范，不是自动解析器。 |
| [STAC](https://aclanthology.org/L16-1432/)，Asher 等，2016 | LREC 2016 | SDRT 风格篇章图：EDU、复合篇章单元 CDU、篇章关系和成员关系 | 原文有一个 `kk` 同时确认三个先前否定答复的图例，说明单一父节点树会损失真实关系。 |
| [Dependency Dialogue Acts—Annotation Scheme and Case Study](https://arxiv.org/abs/2302.12944)，Cai 等，2023 | arXiv 预印本 | 把对话行为放到带类型的响应依赖边上，支持多个先行对象与多个功能 | 应保存每一个“功能—对象”配对；仅保存一组功能标签和一组无配对的目标仍会有歧义。 |
| [DDA Corpus](https://aclanthology.org/2025.findings-acl.1032/)，Cai 等，2025 | Findings of ACL 2025 | 33 段、9,000 余句元的多人对话，多重依赖标注；提供增量式 LLM 解析基线 | 论文附录将关系写成有 source、target 的类型化对象，逐轮输出新增边；有 ICL 路径，不要求我们先微调模型。标签与完整依赖解析的表现不能混报。 |
| [PDTB 3.0 原始标注手册](https://catalog.ldc.upenn.edu/docs/LDC2019T05/PDTB3-Annotation-Manual.pdf)，Webber 等 | PDTB 3.0 数据标注规范；[数据许可页面](https://catalog.ldc.upenn.edu/LDC2019T05) | relation token 保存 Arg1、Arg2、关系意义及显式连接词/其他信号跨度，也标注隐式关系 | “但是/因此”的证据跨度与关系参数分别保存。PDTB3 保留 attribution spans，但没有重标 PDTB2 那套完整 attribution 特征，不能把它当作完整来源与确信度图。 |
| [eRST](https://aclanthology.org/2025.cl-1.3/)，Zeldes 等，2025 | Computational Linguistics 51(1) | 在 RST 层级骨架上增加 secondary edges，允许并存、非投射、打破树约束的关系，并保存关系信号 | 可兼顾阅读层级与跨层关系；RST 的 satellite 表示结构角色，不等于应删除的低价值内容。基本篇章单元常细于整句。 |
| [Theoretical foundations for illocutionary structure parsing](https://journals.sagepub.com/doi/10.3233/AAC-160005)，Budzynska 等，2016 | Argument & Computation 7(1) | IAT 将话语、言语行为与命题/推理结构连接；专门讨论无显式命题的 affirmations 如何依赖前文 | 对谈判和辩论尤其直接：说出、质疑、让步、肯定与命题为真是不同层次。 |
| [DialAM-2024](https://aclanthology.org/2024.argmining-1.8/)，Ruiz-Dolz 等，2024 | ArgMining 2024 共享任务 | 统一重建命题关系和言语行为关系；AIF/IAT 图中关系也可成为节点 | 支持“针对某一推论的质疑”，而不只是句子间二元连接；完整图重建仍存在明显误差。 |
| [AMR 原始论文](https://aclanthology.org/W13-2322/)，Banarescu 等，2013；[作者指南](https://github.com/amrisi/amr-guidelines/blob/master/amr.md) | Linguistic Annotation Workshop 2013；持续维护指南 | 概念关系图；关系重化可把关系变成可修饰的对象；指南区分普通回答 Yes 与情绪性 Yes | 可借鉴关系重化；传统句级 AMR 本身不足以完成全部跨句应答绑定或量词作用域解析。 |
| [Building a Broad Infrastructure for Uniform Meaning Representations](https://aclanthology.org/2024.lrec-main.229/)，Bonn 等，2024 | LREC-COLING 2024 | UMR 区分句级图与文档级共指、时间和模态图；模态表示关联 conceiver、强度和事件 | 适合维护“谁认为哪个命题有多确定”。认知确信、实际承诺和客观事实不能由一个字段替代。 |
| [The Parallel Meaning Bank](https://aclanthology.org/E17-2039/)，Abzianidze 等，2017；[DRS Parsing 共享任务](https://aclanthology.org/W19-1201/)，2019 | EACL 2017；IWCS 2019 | DRS 的语义盒/上下文维护否定、模态、量化与命题态度的作用域 | “可能非 P”和“并非可能 P”不能仅靠给 P 加无作用域的标签区分；不同 DRS 变体的具体算子实现需依相应规范。 |
| [Arguer’s Identity and Authorization for Phatic and Emotive Moves](https://link.springer.com/article/10.1007/s10503-026-09731-1)，Konat 等，2026 | Argumentation；2026-09-16 发表 | 提议向 IAT 加入寒暄和情绪行为，以及其接受/拒绝如何影响后续论证的授权 | 命题内容少不等于没有互动作用。但该文是理论扩展和定性案例，不能当作已有可靠自动系统的证明。 |

## 研究者实际上怎样存储与维护

1. **原始语言片段保留稳定身份，语义分析另存。** DialogBank 的三文件设计很直接：原文 token 与功能片段范围、功能解释分开。句子可以是来源容器，内部再用 clause/functional segment 表达细粒度功能；原句不用因为解析变更而丢失。
2. **关系要有参数与证据。** PDTB 式 Arg1/Arg2、连接词跨度及关系意义，避免把一个泛泛的 `therefore` 节点留在图里却不知道它连接什么。无连接词时关系仍可能存在，不能只查词表。
3. **每一个功能绑定自己的对象。** ISO 区分功能依赖、反馈依赖；DDA 进一步把具体功能标在具体响应边上。一句话可以回答 A、纠正 B，同时承诺 C；不能只保存三个标签与三个无法配对的目标。
4. **集合和关系本身也可以作为对象。** STAC/CDU 可把相关片段组成复合单元。IAT/AIF 的关系节点可以承接对一个推论的质疑。这是复合节点、关系重化等成熟表示方式的用途，不要求所有东西都塞进普通句子节点。
5. **来源和作用域分开。** 一个消息来自谁、谁持某观点、某个否定或不确定性限定覆盖哪个命题，需要相应指针；不能因为限定语出现在某份文档里，就给整份文档的每个断言套上相同限定。

以上是不同框架可组合的维护模式，并不存在一个已经统一解决所有问题的标准。篇章解释关系、因果陈述和现实因果识别也不能等同：论文中的 Explanation/Cause 标签及 AMR 因果概念，不构成对现实因果效应的识别。

## 工具与数据：核验到什么程度

| 资源 | 当前可借用的部分 | 核验边界 |
|---|---|---|
| [rstWeb](https://github.com/amir-zeldes/rstWeb)、[eRST 官方页面](https://gucorpling.org/erst/)、[GUM](https://github.com/amir-zeldes/gum) | 图标注、搜索/展示与语料规范 | 不是已验证适配我们谈判材料的即用解析服务。 |
| [DisCoDisCo](https://github.com/gucorpling/DisCoDisCo)，[原论文](https://aclanthology.org/2021.disrpt-1.6/) | EDU 分段、连接词识别、关系分类组件 | 2021 年的组件系统，不能直接称为 eRST 2025 的完整自动实现。 |
| [DialogBank 资源](https://dialogbank.lsv.uni-saarland.de/?page_id=18) | DiAML 与分层标注样例 | 以规范和语料为主，非自动模型。 |
| [educe](https://github.com/irit-melodi/educe) | 篇章语料读取、结构处理，涉及 STAC 等 | 旧依赖和运行环境未在本项目复现。 |
| [DDA 官方 codebook](https://github.com/NSF-iSAT/dda-codebook) | 可版本化规则、构建提示词的规则源码 | 可访问的是 Docusaurus 规则网站；不是已验证可运行的 parser。2025 论文脚注的 [DDA-corpus](https://github.com/NSF-iSAT/DDA-corpus) 本轮直访返回 404，不能声称当前已下载核验语料或解析器，也不能据此断言从未发布。 |
| [Structured Dialogue Discourse Parsing](https://github.com/chijames/structured_dialogue_discourse_parsing)，[2023 原论文](https://arxiv.org/abs/2306.15103) | 结构化对话解析训练代码 | 论文为树解析保留最近父节点，丢弃约 6% STAC 边；无法无损满足我们的多目标要求。 |
| [DialAM 参赛实现](https://github.com/ArneBinder/dialam-2024-shared-task)、[AIFdb](https://github.com/arg-tech/AIFdb) | IAT/AIF 数据结构、论证图相关工程 | 前者是参赛队实现，不应称为组织者官方 baseline；未复现。 |
| [UMR 指南](https://github.com/umr4nlp/umr-guidelines)、[标注工具](https://github.com/umr4nlp/umr-annotation-tool)、[umrlib](https://github.com/umr4nlp/umrlib) | 文档级语义规范、标注及解析 pipeline | [2024 pipeline 论文](https://aclanthology.org/2024.textgraphs-1.3/)组合 AMR、共指、时间、模态组件；不需要重新联合训练不等于无需模型，也不等于组件错误已解决。 |
| [Neural_DRS](https://github.com/RikVN/Neural_DRS)、[DRS_parsing](https://github.com/RikVN/DRS_parsing) | DRS 研究解析器、结构有效性检查与评测 | 较旧研究环境；不能承诺当前一键运行或对谈判语言覆盖充分。 |

## 映射到现有 FWB 材料：我们的设计推论

下表是借助上述文献作出的本项目建议，不是这些论文对 FWB 原文的标注或已经完成的重新解析。

| 原片段/现象 | 建议保存的结构 | 尚不能擅自推断的部分 |
|---|---|---|
| `G[--]: Yeah.`（d16:p013:s001） | 保留原句；定位相邻对话中的响应对象；若语境不足，保存 Feedback / Agreement 等候选及 unresolved 状态；显示可折叠 | 不能仅凭 `Yeah` 宣告 G 接受上一句的立场，也不应只附到整份文档而丢失局部对象。 |
| `You find someone hoarding, I help you confiscate.` 后的 `You got it.` | 先解析条件提议及后件，再检查回复是否接受这项提议；建立具体功能—对象边 | 接受提议不等于已经履行行动；条件不能在归一化时消失。 |
| `More than some.` | 作为非完整句寻找其补充的量化命题，保存数量限定/纠正及其论元 | 不能编造精确数量或未经原文支持的阈值。 |
| `I had a call from the mayor’s office this morning.`（d01:p004:s001） | 来源/时间信息限定实际报告链条中的对应命题或段落 | 不应自动成为后续全部段落的统一来源背书。 |
| 连接词与不确定性限定 | 保存信号跨度、作用对象、关系或模态类型，必要时重化成可引用记录 | 不能把篇章解释强度当作现实因果证据，也不能把说话人确信度当作事实概率。 |

建议的最小分析记录可采用：`source_span_ids`、`speaker`、`function`、`target_ids`、`scope_ids`、`evidence_span_ids`、`resolution_status`、`annotation_confidence`。显示策略单独用 `display_role` 管理。若有不同功能指向不同对象，应创建不同记录。这里的字段是我们的整合草案；`annotation_confidence` 表示解析判断的不确定性，不能冒充说话人的确信程度。

跨文档还需另行区分共指、同一议题/命题对齐和真正的应答依赖。两篇文档立场相似，不代表后一篇作者响应了前一篇；文档顺序也不能替代实际对话证据。

## 对提纯与反事实环节的影响

推荐顺序是：完整保留来源句元 → 细分功能片段 → 定位功能与目标/作用域 → 再决定活动、折叠或背景显示 → 进行不同语义目标下的反事实检验。这是对现有方案的建议，尚未实施。

反事实检验应区分至少三种响应：命题内容是否改变、参与者的公开交互承诺是否改变、对命题的来源/模态解释是否改变。删除 `Yes` 可能几乎不改变主题关键词，却改变是否发生了接受；删除模态词可能保留实体关系，却改变断言强度。以上是我们可据文献进一步操作化的检验目标，不能当作已有模型自动可靠完成的事实。

评测也应拆开：功能识别、目标定位、作用域、功能与目标的联合正确性、多目标关系召回，以及重要条件/承诺是否在折叠时丢失。DDA 2025 的标签、边与联合指标提供了直接参考；其论文内结果不是本项目的成功率估计。

表示方法本身已有充分先例。值得验证的整合空间在于：功能依赖保护是否减少提纯误删；分层保存是否在减少可见节点的同时保留承诺与限定；反事实干预能否进一步筛选任务相关功能，而不把语言模型的推断当作原文事实。仅增加 `operator` 标签或把关系变成节点，不足以构成独立方法创新。
