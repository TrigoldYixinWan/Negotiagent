# 图操作与强化学习反馈闭环

合成示意。第一版固定候选发现，训练选择与停止；第二阶段才学习探索。

```mermaid
%% Sequence of graph inspection and learning, not a semantic edge diagram.
flowchart LR
    subgraph discovery["① 候选发现 / 固定 R04"]
        direction TB
        seed["起点 N1"] --> scan["查 N1 邻居<br/>发现承诺 N2"]
        scan --> closure["补齐条件 N3"]
        closure --> conflict["查条件的冲突<br/>发现要求 N4"]
    end
    subgraph choice["② RL 选择与参数更新"]
        direction TB
        pool["合法候选包"] --> controller["策略观察结构<br/>已选集合与预算"]
        controller --> selected["SELECT 完整包<br/>更新预算后继续"]
        selected --> controller
        update["同案例多轨迹比较<br/>REINFORCE 更新"] -. 下一批 .-> controller
    end
    subgraph evaluation["③ 内部生成与评价"]
        direction TB
        renderer["生成建议<br/>仅读谈判前证据"] --> judge["议题匹配<br/>得到相似度分数"]
        transcript["实际谈判内容<br/>仅评估器可见"] --> judge
    end
    discovery -->|候选包| choice
    choice -->|STOP / 计划| evaluation
    evaluation -. 标量 reward .-> choice
    classDef source fill:#EAF2FA,stroke:#315B7D,stroke-width:1.5px,color:#182E42;
    classDef policy fill:#E8F3EE,stroke:#39765D,stroke-width:1.5px,color:#163B2C;
    classDef private fill:#FCF0E3,stroke:#B37B36,stroke-width:1.5px,color:#61431C;
    class seed,scan,closure,conflict,pool source;
    class controller,selected,update policy;
    class renderer,judge,transcript private;
    style discovery fill:#FCFDFE,stroke:#C7D4DF,stroke-width:1px
    style choice fill:#FCFDFE,stroke:#C7D4DF,stroke-width:1px
    style evaluation fill:#FFFCF7,stroke:#DCC9B0,stroke-width:1px
```
