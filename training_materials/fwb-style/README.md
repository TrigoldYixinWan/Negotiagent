# FWB 式实谈回溯诊断包

每案以一段真实谈判记录为锚，再回查谈判双方在目标时点之前已经交换的文件、制度约束、前轮材料，以及能说明政策缘由或公开立场的同期报道。角色视图由史料有据的收件、发放、作者身份或明确的研究快照确定。保存原件 URL、日期、角色可见依据、页码或录音时间码。保留来源本身的身份和不确定性。

**用途限于回放、例证和引用诊断。** 这批材料的议题和文档曾依据实谈内容筛选。分开存放原文和实谈只能保证运行期隔离。正式的会前训练和留出评测使用独立制备的[主题先行资料包](../fwb-topic-first/README.md)。本目录中的划分与导出只服务既有诊断复现。

| 家族 | 目标记录 | 与话题直接相关的材料 |
| --- | --- | --- |
| [学生贷款困难减免](student-debt-hardship-2024/README.md) | 教育部 2024 年 2 月 23 日下午官方逐字稿 | 会前 §30.91 V1 草案、议程、联邦公告、利益方与媒体报道。比较已有的救济资格与数据条件、会中新加的授权措辞。 |
| [North Andover 学区](north-andover-ta-2026/README.md) | 教学助理集体谈判 2026 年 10 月 7 日公开录音，目标片段机器转写 | 上一版协议、工会育儿假提案与经核对的先前问答。比较育儿假总长度、病假可否扣除和适用对象。 |
| [AHEAD 财务问责立规](ahead-accountability-2026/README.md) | 教育部 2026 年 1 月 6 日上午官方逐字稿 | 会前红线稿、议程及背景资料。比较删除债务收入比的推理依据和实谈揭示的贷款数据缺口。 |
| [Springfield 学区](springfield-teachers-2025/README.md) | 学区 2025 年 5 月 9 日正式提交的书面质询 | 工会 5 月 7 日条款和两方前轮文书。用于补充评估返班条件与流程例外。口语集不计入此案。 |

## 每案三个来源阶段

- `before/` 保存会前证据的 UTF‑8 原文摘录。模型仅见这个阶段。保留措辞和标注的文档来源，跨页或排版处理在各案注明。
- `record/` 保存目标场次的发言、手工核验程度注明的录音转写、或补充任务的直接书面往返。任何会中更新另存，保留版本及发放时点信息。
- `case.json` 汇集来源和议题对齐。`context` 可以是同期新闻、各方公开声明、官方档案索引或仅用于追溯的会后文件。用日期和 `accessBasis` 说明角色是否确定接触。该阶段留在评审侧。

议题对齐保存 `direct`（会前原文有直接依据）、`foreshadowed`（会前已有线索而关键条件待核查）和 `new_in_record`（本会前材料包尚无依据）三种判断。每条记录至少附一处实谈引文，前两类另附引文精确对齐到 `before`。这些判断是语料整理结果，评估者可以据页码复核。它们还没有经过独立盲审，也没有裁决任意模型输出的忠实度。

访谈、录音原件、后续声明和报刊链接不被写入模型输入。完整文件如放在已有原文库或可下载的存档中，以源清单位置为准。新闻用于定位立场与佐证时间，刊登事实与当事方是否读过新闻分别记录。

## 校验与导出

在仓库根目录运行离线校验，无需模型端点。

```powershell
node training_materials/fwb-style/prepare.mjs
```

生成可供 `dialectical-pipeline/run.mjs --input` 使用的会前清单及单独的评审文件。用已配置的模型 ID 替换 `MODEL`，输出目录使用新路径。默认启用语音场次，可用 `--include-written` 单独纳入书面补充案。`--evaluation-split dev` 可将试跑目标换到开发家族。提供正式混合检索模型时还需配置向量端点。

```powershell
node training_materials/fwb-style/prepare.mjs --out RUN_DIR --model MODEL
node --import tsx dialectical-pipeline/run.mjs --input RUN_DIR/model-input/manifest.json --adapter dialectical-pipeline/adapters/semantic-link-chat-adapter.mjs
```

`model-input/manifest.json` 只写入合格的 `before` 和任务描述。`review-only/source-topic-crosswalk.json` 包含原件索引、两个证据阶段的字符位置和快照摘要，用于构建独立参考。`train-only/source-topic-crosswalk.json` 物理隔离开发与测试家族，提供训练家族的来源级初标。后续按冻结的模型输出逐点评审，才可生成现有评测入口的 `--gold` 或 Plan A 使用的 `--train-references`。 [独立评测口径](../../dialectical-pipeline/evaluation/README.md) · [训练参考契约](../../dialectical-pipeline/selection/README.md)

`pilot-splits.json` 按独立谈判家族预分配。首批用于核验数据接入和标注口径，同一家族的前后记录、不同日期和角色视图继续留在同一分区。文档日期只能核实到当地某一天时，导出器按该日结束估计最晚可见时间，避免同日截点误纳。原件链接或注释更新后重新生成快照和证据跨度。
