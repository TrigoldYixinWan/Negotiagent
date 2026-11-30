# EPA 人工复核核对页与 F1 上限

建议先填写盲审卷中的 A、B，再打开本页比对。机器标记来自已经冻结的训练案裁决。下文的人工疑点是基于会前材料提出的诊断，尚未转入裁决或训练。 [盲审卷](D:/CursorRepos/Shell4Simu1/docs/reports/epa-f1-human-audit.zh.md)

## 两张卡的实际判分

| 样例 | 原始归档 | 有据点 | 有正向热点连边的展示点 | 一对一实际计入 | 原始 F1 |
| --- | --- | ---: | --- | --- | ---: |
| A | 当前 L2S 选的 `B000002` | 5/5 | 焦点、第二条条件、If–Then 建议均指向 `h012` | 1 个匹配，权重 1 | 0.03125 |
| B | 早一版策略选的 `B000001` | 4/4 | 焦点、条件、核查问题、If–Then 建议均指向 `h014` | 1 个匹配，权重 3 | 0.08451 |

两张卡均有两条建议获得自动可执行裁决。A 的精确率为 1/5，加权召回为 1/59。B 的精确率为 1/4，加权召回为 3/59。单张卡可以忠实地复述资料，能覆盖多少独立热点由另一套裁决决定。对于围绕同一问题的多个展示点，有据相关点比例分别为 3/5 和 4/4。 [冻结参考](D:/CursorRepos/Shell4Simu1/outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/train-references.json) · [已有回放对照](D:/CursorRepos/Shell4Simu1/outputs/dialectical-transcript-pilot-2026-11-29/replay-point-relevance/comparison.md)

## 人工值得复核的三个位置

1. **A 与 h012。** A 的会前引文讨论符合条件的回收、再利用、再加工副产品以及委员会的授权范围。h012 涉及权限以外的数据现代化内容能否另作声明。人的任务是判断 A 是否提供了该具体决策的准备，或仅有广义授权背景。若人工只判为背景，这张卡的自动得分可能已经偏宽。 [委员会工作方案](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/draft-approaches.txt:1) · [TSCA 修订材料](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/tsca-amendment.txt:3)
2. **B 与 h014。** B 的引文讲的是现有申报规则下非豁免物质、单一场址、相关年度与 25,000 磅门槛。h014 的选择是新方案按整条物料流聚合，还是按申报类别分别计算。B 可以作为申报门槛背景。另一份会前工业案例讨论了总铜量易测、逐化合物比例难估、以及比例如何影响门槛判定，提供了更贴近计量选择的背景。对应的候选 `B000040` 在冻结裁决中另有 h013、h014 的正向连边。 [现行申报说明](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/cdr-2016-instructions.txt:1) · [工业会前案例](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/pcb-industry-examples.txt:1)
3. **分母的任务范围和颗粒度。** h001 和 h002 含共识未达成及僵局后的报告安排，合计权重 5。会前通知提供共识目标和公众案卷渠道，可据此讨论程序准备；结果本身属于事后信息。h007、h016、h017 都涉及 Form U 第三部分，分别指向不同的数据删留或归类决定。人工可以先独立决定参考应按细决策还是按准备主题划分，再检查真正的重复。当前提取器只按规范化标签字符串去重。 [会议公告](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/meeting-notice.txt:1) · [去重与匹配规则](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/selection/transcript-scoring.mjs:230)

## 原始 F1 的冻结上限

当精确率取理想值 1 时，F1 达到 0.5 仍要求加权召回至少 1/3。因此三个样本至少需要匹配权重 49、20、9。先把各案四步内独立可达的候选合起来，按有据正向边去重计算所能覆盖的热点权重，可得一个宽松上界。这个上界允许任意多张候选同时出现，并给满分精确率。再枚举满足原展开、卡数、来源和字节约束的候选集合，用可行轨迹验证各案的最优 F1。

| 场次 | 全场参考权重 | 可达池有据热点权重 | 宽松 F1 上界 | 冻结预算内最高 F1 | 达到最高分的选卡顺序 |
| --- | ---: | ---: | ---: | ---: | --- |
| Osage | 145 | 9 | 0.11688 | **0.08805** | `B000013 → B000021 → B000020` |
| EPA | 59 | 21 | 0.52500 | **0.27160** | `B000063 → B000011 → B000005 → B000015` |
| Port St. Lucie | 27 | 5 | 0.31250 | **0.22857** | `B000022 → B000036` |
| 宏平均 | — | — | **0.31813** | **0.19608** | — |

枚举在冻结视图上保留可达的展开集合。每个合法选包集合分别用最大匹配数和最大匹配总权重给出原始 F1 上界，以覆盖原计分在同权重匹配的计数差异。各案上界均由一条实际通过硬约束并按原评分器重放的轨迹达到。在这三个快照中，展示点 ID 跨包唯一，缺乏有效正向连边的卡只增加展示点和资源消耗，可以从最高原始 F1 的搜索中剔除。这个结果限定于此冻结图、裁决和预算。 [上限审计](D:/CursorRepos/Shell4Simu1/outputs/dialectical-transcript-pilot-2026-11-29/f1-ceiling-diagnosis/summary.json) · [复核脚本](D:/CursorRepos/Shell4Simu1/outputs/dialectical-transcript-pilot-2026-11-29/f1-ceiling-diagnosis/verify-f1-ceiling.mjs)

## 优化与评测的两条独立证据

- **奖励排序不同。** EPA 当前 L2S 单卡奖励 0.7015、原始 F1 0.0312。Plan B 的 F1 更高，为 0.0899，奖励却只有 0.4825。Plan B 的较高文档与阅读开销足以反转排序。训练奖励使用预算热点 F1、有效回应和校准开销三项。
- **选择器也错过了两项都更好的路径。** EPA 的训练侧有界搜索找到一条合法四卡轨迹，奖励 1.3094、原始 F1 0.2381。该路径使用冻结裁决做事后搜索，为现有策略的改进空间提供证据。 [原有有界搜索归档](D:/CursorRepos/Shell4Simu1/outputs/dialectical-transcript-pilot-2026-11-29/retrain-l2s-review/lofo/lofo-benchmark.json)

可先用盲审卷判断卡片与具体议题的关系，再给参考热点独立标记会前可准备性。在同一背景资料与简报预算下，另取一份人工会前准备作为对照，准备者只看会前资料。它可以帮助区分来源覆盖、冻结候选构造以及机器裁决误差。全场 F1 保留作覆盖诊断。若研究目标更接近「优先准备少量可介入的决策」，可预先冻结受任务和角色约束的参考议题，并在同一规则下对全部系统重新评估。把事实支持、覆盖和简洁度拆开评估有成熟工作支撑。 [ICAT](https://aclanthology.org/2025.findings-acl.693/) · [FineSurE](https://aclanthology.org/2024.acl-long.51/)
