# 谈判准备助手：框架草图 v0.1

这是待讨论的研究设计，不代表当前代码已经实现。实线表示主要流程；虚线表示条件性反馈或待验证的改进路径。模型参数固定，学习体现在偏好记忆、检索示例及 Skill 的变化。

```mermaid
flowchart TB
    training["训练案例"] --> workbench["人类偏好工作台<br/>Critic 生成三阶段 A/B 候选<br/>人选择、说明理由或创建 C"]
    workbench --> memory["偏好记忆<br/>按阶段保存情境与纠正"]
    snapshot["任务输入快照<br/>文档与来源 · 角色 · 目标 · 约束"] --> assistant
    memory -. "ICL 示例：待验证" .-> assistant["① 会前准备 Assistant<br/>文档 → 议题 → 论点 → 证据<br/>固定模型 + 可迭代 Skill"]
    assistant --> infoGraph["结构化信息图<br/>议题归属 · 论证关系 · 证据出处<br/>反方观点 · 假设 · 信息缺口"]
    infoGraph --> overview["② 浏览界面：借鉴 Selenite<br/>议题目录 → 论点提纲 → 原文依据<br/>全局概览与局部材料对应"]
    overview --> confirmed["人工整理与确认<br/>合并拆分 · 调整归属 · 排序<br/>保存会前版本"]
    confirmed --> live["③ 谈判时查阅<br/>沿用议题目录与访问路径<br/>实时辅助规则由人工设置"]
    confirmed -. "明确纠正，经确认入库" .-> memory
    infoGraph -->|"Assistant 图"| sandbox["④ 独立 Sandbox<br/>Critic 参考构建模式 → 冻结参考图<br/>评估议题、论点、证据三类映射"]
    snapshot -->|"同一评估快照"| sandbox
    memory -->|"校准 Critic"| sandbox
    sandbox --> feedback["脱敏得分与错误类型<br/>先人工修改 Skill<br/>后续再研究自动优化"]
    feedback -. "开发集验证后更新" .-> assistant

    classDef input fill:#eef6f1,stroke:#547761,color:#162d20;
    classDef model fill:#edf3fb,stroke:#537496,color:#182f49;
    classDef human fill:#fff4e6,stroke:#a9844b,color:#49341b;
    classDef data fill:#f3effa,stroke:#827099,color:#322642;
    classDef evaluation fill:#f3f4f6,stroke:#7a818c,color:#262c36;
    class snapshot,training input;
    class assistant model;
    class workbench,overview,confirmed,live human;
    class infoGraph,memory data;
    class sandbox,feedback evaluation;
```


## 设计边界

- 主要使用场景是会前准备；实时辅助规则由人工配置，不纳入学习目标。
- 议题既是分类单元，也是访问入口；浏览路径不等于实际谈判议程。
- Assistant 和 Critic 均不更新模型参数。偏好记忆直接供 Assistant 检索，是本草图提出的待验证方案；也可以先只校准 Critic，再通过评估反馈改进 Skill。
- Critic 的候选生成与参考构建使用独立调用与上下文。参考构建启用前，先在独立人工偏好验证集上检验一致性，并持续人工抽查参考图。
- 图中“输入快照 → 参考构建”只发生于评估运行；实际使用无需为每次会前准备生成参考答案。
- 评估时 Assistant 和参考构建器获得相同的合法任务信息。参考图必须独立生成并在评估前冻结，不得读取 Assistant 输出。
- 训练、Critic 验证、Sandbox 开发、最终测试按谈判场景/会话隔离；最终测试结果不用于迭代。
- 当前案例的界面修改直接更新该案例；只有人明确确认具有偏好含义的纠正才进入记忆。隐藏或未点击不自动视为负反馈。
- 在冻结评估运行中，参考图与偏好记忆版本固定；测试案例反馈不得回流训练。

## 三阶段的职责

| 阶段 | 输入与输出 | 主要需要人的判断 |
| --- | --- | --- |
| 文档 → 议题 | 有出处的材料与角色目标 → 议题集合、标题和边界 | 覆盖、粒度、区分度、浏览时能否预判内容 |
| 议题 → 论点 | 议题、上下文与目标 → 可用论点及潜在反方观点 | 是否切题、是否有准备价值、是否归在合适的位置 |
| 论点 → 证据 | 论点与材料 → 支持/反驳/限定关系及来源 | 引用真实、关系成立、关键限制没有遗漏 |

三个箭头是概念上的映射，不要求一次单向执行。缺乏证据可以触发论点收窄或标记信息缺口；论点暴露议题重叠时可以重新归类。不得为了补齐结构而生成不存在的事实。

## Selenite 在本项目中的位置

借鉴全局概览、局部材料对应和按主题导航。我们将它用于会前建立谈判材料的组织结构，并在实时查阅时沿用。这里的三栏界面是我们的设计提案，不是对 Selenite 原界面的复刻。

Selenite 主要提供通用比较维度，再关联局部段落；我们的议题应由案例材料与谈判目标约束。通用知识可提示“可能遗漏的议题”，但必须与已有材料支持的内容区分。

Selenite 的主题关联不等于我们的论点—证据支持关系。我们需要另外验证支持、反驳和限定。

论文：https://lxieyang.github.io/assets/files/pubs/selenite-chi-2024/selenite-chi-2024.pdf

## 界面概念草图

| 左：议题目录 | 中：论点提纲 | 右：证据与来源 |
| --- | --- | --- |
| 通行条件 | 受监管通行应与无限制通行区分 | 来源原文、定位与关系解释 |
| 监管责任 | 对方可能质疑监管是否有效 | 限定：程序存在不等于效果已证实 |
| 执行成本 | 尚需核实监管成本及承担方 | 信息缺口与待补充材料 |

这是示例内容，不是实际案例事实。默认保持标题与提纲简短，重要限制可见，长篇原文按需展开。后台允许同一论点关联多个议题，前台是否设置主要归属仍待讨论。

## 评估分两层

1. 核心 Sandbox：结构覆盖、归属、论点有效性、来源真实性和证据关系。参考图允许合理替代，避免把表达一致当作正确。
2. 后续界面验证：固定界面比较不同生成策略，再固定结构比较不同浏览设计。观察找信息的时间、正确率和遗漏，区别学习收益与界面收益。此项不是 Sandbox v1 的前置依赖。

## 本轮保留的三个设计问题

1. 议题标题的粒度：宽泛领域、具体争议问题，还是两级目录？
2. 偏好如何影响 Assistant：直接检索示例，还是只通过 Critic 反馈修改 Skill？
3. 是否让同一论点在多个议题下出现，以及如何避免重复阅读？
