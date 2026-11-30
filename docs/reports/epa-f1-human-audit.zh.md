# EPA 会前辅助卡人工复核样例

场景来自项目的 EPA 无机副产品规则协商训练案。系统任务是用会前资料准备「回收无机副产品的申报」及「下游信息申报职责分配」。A 和 B 是同一冻结候选池中的两张实际单卡输出。下方逐字保留卡片正文及原文索引。卡片引文来自会前快照，测试议题是评审侧从纪要提取的同一组冻结标签的中文释义。

先读卡片及引文，再给每张卡写下它能帮助核查的具体决策。对照测试议题时，可以分为「直接准备」「有用背景」「无具体对应」。直接准备可以是同一问题的有据反例、关键条件或明确核查动作。有用背景可以为讨论提供依据，但尚未针对议题中的关键选择。还可以分别圈出引文支持不足、过于泛泛或重复的展示点。

## 样例 A

```text
核心分歧
共识状态待确认
已核对原文 · 说法1的完整表述见原文，说法2的完整表述见原文。 [原文2·1行] [原文8·3行]
关键条件
已核对原文 · 说法1受「for qualifying recycled, reused or reprocessed inorganic byproducts」限定。 [原文2·1行] [原文2·1行]
已核对原文 · 说法2受「when inorganic byproducts are subsequently recycled, reused or reprocessed」限定。 [原文8·3行] [原文8·3行]
可考虑的回应
待核实 · 查看问题和依据 待核实 · 可先核对「for qualifying recycled, reused or reprocessed inorganic byproducts」所指的条件是否满足。可请相关方确认是否接受对应安排。 [原文2·1行] [原文8·3行] [原文2·1行] [原文8·3行] [原文2·1行] [原文8·3行]
AI 条件推演，非既定事实 · 若「for qualifying recycled, reused or reprocessed inorganic byproducts」、「when inorganic byproducts are subsequently recycled, reused or reprocessed」成立，可核对这项安排是否适用。 [原文2·1行] [原文8·3行] [原文2·1行] [原文8·3行]
```

卡片焦点的会前依据

- 委员会工作方案，字符区间 `[89, 204)`。「The EPA-led approach would simplify reporting for qualifying recycled, reused or reprocessed inorganic byproducts.」 [委员会工作方案](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/draft-approaches.txt)
- TSCA 修订材料，字符区间 `[446, 668)`。「Congress also directed the Administrator to use the federal negotiated rulemaking procedure to develop a rule limiting reporting by manufacturers when inorganic byproducts are subsequently recycled, reused or reprocessed.」 [TSCA 修订材料](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/tsca-amendment.txt)

## 样例 B

```text
核心分歧
共识状态待确认
已核对原文 · 说法1的完整表述见原文，说法2的完整表述见原文。 [原文9·1行] [原文1·3行]
关键条件
已核对原文 · 说法1受「a nonexempt substance reaches 25,000 pounds at any single site in one of the relevant calendar years」限定。 [原文9·1行] [原文9·1行]
可考虑的回应
待核实 · 查看问题和依据 待核实 · 可先核对「a nonexempt substance reaches 25,000 pounds at any single site in one of the relevant calendar years」所指的条件是否满足。可请相关方确认是否接受对应安排。 [原文9·1行] [原文1·3行] [原文9·1行] [原文9·1行] [原文1·3行]
AI 条件推演，非既定事实 · 若「a nonexempt substance reaches 25,000 pounds at any single site in one of the relevant calendar years」成立，可核对这项安排是否适用。 [原文9·1行] [原文1·3行] [原文9·1行]
```

卡片焦点的会前依据

- 2016 年 CDR 申报说明，字符区间 `[105, 267)`。「Manufacturers, including importers, generally check whether a nonexempt substance reaches 25,000 pounds at any single site in one of the relevant calendar years.」 [2016 年 CDR 申报说明](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/cdr-2016-instructions.txt)
- 会议公告，字符区间 `[679, 825)`。「Potentially affected parties include chemical manufacturers and importers as well as users and processors whose operations can create byproducts.」 [会议公告](D:/CursorRepos/Shell4Simu1/dialectical-pipeline/training_materials/industry-epa-cdr-byproducts/before/meeting-notice.txt)

## 测试议题

这是该案例全部 24 个冻结参考议题的中文释义。权重沿用自动抽取记录，总和为 59。

| ID | 权重 | 测试议题 |
| --- | ---: | --- |
| h001 | 3 | 企业方认为减负幅度不够，未同意方案，协商未形成共识 |
| h002 | 2 | 陷入僵局后是否发布委员会报告，以及成员能否在案卷中提交意见 |
| h003 | 3 | 燃料用途豁免的指引如何处理仅用于发电的混合物燃烧 |
| h004 | 3 | 土壤改良豁免拟涵盖处置，排除纳入售卖产品的情形 |
| h005 | 2 | 物理分离成分的豁免是否移除，或加设一次性申报 |
| h006 | 2 | CDR 是否允许选择用更宽的类别申报，以及行业是否支持 |
| h007 | 3 | 精简 Form U 第三部分时，删除复选框是否会损失土地施用和燃料用途数据 |
| h008 | 2 | 生产者和回收者能否一次性申报，什么实质变化触发重新申报 |
| h009 | 2 | 部分豁免申请若范围过广，是否造成数据缺失 |
| h010 | 3 | 将催化剂再生减负限定为现场再生时，覆盖规模有多大 |
| h011 | 2 | 再利用能否放在更广的 CDR 改革中减负，以及如何核查化学身份 |
| h012 | 1 | 委员会权限以外的 TSCA 数据现代化能否作为单列声明 |
| h013 | 3 | 复杂过渡金属混合物可用类别申报时，可识别化合物是否仍用 CAS 标识 |
| h014 | 3 | 新方案的申报阈值按整条物料流总量，还是按各申报类别的量计算 |
| h015 | 2 | 类别申报对 UVCB 是否提供减负，以及第 5 节的识别义务 |
| h016 | 2 | 下游暴露数据有限时，是否取消 Form U 第三部分的工人人数 |
| h017 | 3 | 是否合并商业和消费用途，并将消费用途作为风险排序的默认项 |
| h018 | 3 | 方案 E 中，异地催化剂再生如何符合闭环条件，是否限制储存 |
| h019 | 2 | 方案 E 的流程图如何处理现场再生和无化学变化的再生 |
| h020 | 3 | 方案 F 中，现场分离的副产品何时可因与原料或最终产品在化学上不可区分而获豁免 |
| h021 | 3 | 方案 F 的化学不可区分性如何受分析方法和杂质处理影响 |
| h022 | 3 | 方案 F 是否用替代式申报保留核查暴露可比性所需的数据 |
| h023 | 2 | TRI 与 CDR 的数据交集有限时，缩减 CDR 申报会损失哪些副产品数据 |
| h024 | 2 | 若预计影响小企业，是否启动 SBREFA 专家小组与灵活性分析 |

## 可直接填写的判断

| 样例 | 直接准备的热点 ID | 仅提供背景的热点 ID | 对目标有用的具体核查动作 | 引文、条件或重复问题 |
| --- | --- | --- | --- | --- |
| A |  |  |  |  |
| B |  |  |  |  |

最后可以标出哪些议题在会前资料中可获得足以准备的依据，哪些需要增加资料或只能在会上澄清。
