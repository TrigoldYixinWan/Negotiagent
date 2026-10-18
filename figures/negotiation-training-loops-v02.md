# 训练关系草图 v0.2

按用户要求，将 Critic 校准和 Agent–Critic 交互分别圈出。统一人类反馈入口放在两圈外侧。此图只展示学习与评估关系，省略最终使用界面。

```mermaid
flowchart LR
    human["人类反馈：统一放在两个圈外<br/><br/>① 比较候选 A/B，或给出更好的 C<br/>② 审阅 Agent 结果，指出问题与修正"]

    subgraph criticLoop["圈一：Critic 校准"]
        direction TB
        candidates["生成比较任务<br/>案例 → 议题 / 论点 / 证据候选"]
        memory["保存人工偏好<br/>选择结果 + 修改内容 + 理由"]
        critic["校准并验证 Critic<br/>检索偏好示例，形成评价依据<br/>用独立人工标注检验一致性"]
        candidates --> memory --> critic
    end

    subgraph agentLoop["圈二：Agent—Critic 训练循环"]
        direction TB
        reference["Critic 构建参考图<br/>仅看案例与已学到的偏好<br/>独立生成后冻结"]
        agent["Agent 处理案例<br/>当前 Skill + 固定模型"]
        output["Agent 的准备结果<br/>议题 → 论点 → 证据"]
        evaluate["Sandbox 对照评估<br/>比较参考图与 Agent 结果<br/>找出遗漏、错配与证据问题"]
        improve["根据反馈修改 Skill<br/>先人工迭代，自动优化留待后续"]
        agent --> output --> evaluate --> improve --> agent
        reference --> evaluate
        reference ~~~ agent
    end

    human -->|"① 比较与偏好"| criticLoop
    human -->|"② 结果审阅与纠正"| agentLoop
    criticLoop -->|"校准后的 Critic 提供参考"| agentLoop

    classDef humanStyle fill:#fff0d8,stroke:#b47e24,stroke-width:2px,color:#49341b;
    classDef criticStyle fill:#eef3ff,stroke:#6684bd,color:#19345c;
    classDef agentStyle fill:#edf7ef,stroke:#6b9674,color:#193e23;
    class human humanStyle;
    class candidates,memory,critic criticStyle;
    class reference,agent,output,evaluate,improve agentStyle;
    style criticLoop fill:#f5f8ff,stroke:#5277ba,stroke-width:3px,rx:22,ry:22
    style agentLoop fill:#f3faf4,stroke:#538363,stroke-width:3px,rx:22,ry:22
```

## 如何阅读

- 圈一：训练案例产生可比较的候选，人类在左侧入口选择或纠正，结果进入偏好记忆；Critic 检索这些示例，并在独立人工标注集上验证。
- 圈二：校准后的 Critic 对当前评估案例独立构建参考图；Agent 生成自己的结果；Sandbox 比较两者，反馈错误类型，据此修改 Skill，再运行下一轮。
- 两个人类反馈入口合并成左侧同一块：①反馈进入 Critic 偏好记忆；②针对开发案例的明确纠正用于 Agent Skill 的人工迭代。
- “候选 → 偏好记录”表示待人工评判的候选进入记录流程，选择和理由必须来自左侧人工反馈，不是候选生成器自评。
- 本图的训练均不涉及模型权重更新。Critic 通过偏好记忆与 ICL 校准；Agent 通过 Skill 迭代改进。
- Agent 与 Critic 必须使用同一合法案例快照。参考构建器不接收 Agent 输出；只在冻结参考图后评估。
- 人工开发反馈、偏好训练集、Critic 验证集与最终测试按场景分开；最终测试结果不得用于 Skill 更新。
- 本轮为降低复杂度，暂不展示偏好记忆直接供 Agent 检索的可选路径，也不展示会前结果到 Selenite 风格界面的使用流程。
