# 匿名信息图示意

合成示意。实线为语义关系，虚线为检索或记录关联；不含真实原文。

```mermaid
%% Synthetic illustration only. No real source text or case identities.
flowchart LR
    concept["C01 · 检索组<br/>相关 / 对立表达"]
    condition["N3<br/>前置条件"] -->|条件| commitment["N2<br/>条件承诺"]
    commitment -->|承诺指向| request["N1<br/>请求"]
    condition <-->|要求不兼容| constraint["N4<br/>另一项要求"]
    concept -. 检索成员 .-> request
    concept -. 检索成员 .-> constraint
    commitment -. 功能绑定 .-> binding["F1 · 功能记录<br/>source: N2<br/>target: N1<br/>condition: N3<br/>scope: 必要上下文"]
    classDef source fill:#EAF2FA,stroke:#315B7D,stroke-width:1.6px,color:#182E42;
    classDef index fill:#F2F4F7,stroke:#7D8A98,stroke-width:1.3px,color:#263445;
    classDef meta fill:#E8F3EE,stroke:#39765D,stroke-width:1.6px,color:#163B2C;
    class condition,commitment,request,constraint source;
    class concept index;
    class binding meta;
```
