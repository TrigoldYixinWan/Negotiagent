# 结构前提纯与隐藏注释层

本版在原始切句之后、主题拟合和逻辑关系探索之前增加语义路由。完整来源树仍保留419个句元；167个进入活动层，252个进入注释层。默认页面为 `runs/fwb_purified_release/index.html`。

路由依据是句元在当前谈判／辩论中的作用。频率只提供检查信号，不单独触发降级。要求、条件、否定、承诺、数量、时限、特殊事件和必要角色绑定受到保护；寒暄、元数据、泛化劝说和重复模式可以转为注释。混合句若含实质信息，不因另一部分是修辞而整体降级。

| 层 | 内容与用途 | 结构参与 |
|---|---|---|
| 活动层 | 关键句、要求、理由、条件、冲突及保留的语义框架 | 参与LDA、关键词结构索引、候选、关系和推导 |
| 注释层 | 挂在同文档关键句或关键词上的背景、语气、署名、重复事件与来源限定 | 不进入LDA／IDF拟合、主题成员、句对候选或逻辑边；只有显式调用或必要来源限定才展示 |
| 原文层 | 全部文档、段落、句元、精确位置 | 可追溯来源，不因路由丢失 |

当前有52个关键词注释锚点。重复日志分别保留每个事件，而不声称它们是同一事件或独立核实同一事实。“security log”可以显式调用195条事件注释和1条来源限定。35条来源／身份／不确定性注释属于必须随相关证据携带的元数据，不会因此成为结构前提。

活动句元默认展示。UI的“显示注释层”“调用背景注释”和关键词入口用于显式查看。查看注释不会自动把句元重新加入候选空间或生成因果边；恢复活动状态需修改路由配置并生成新版本。完整来源段落仍可显式展开。

## 本批资料的复核与修订

419条路由均有原文绑定、类别、理由、锚点和审阅来源。初次审阅后，复核恢复了四类容易误判的句元：守卫自我身份与威胁的绑定、反问句内的地理事实、第一次会议之后提交更新的要求，以及对没收提议的“You got it”。两方泛泛要求“务实”的表述则统一转为注释，避免依说话者采取不同标准。

五条特殊安全日志保持活动；HfA问答中的“Yes／More than some”、六周／无食物、就业替代、具体政策和条件威胁均保留。单句／多句框架中的来源警示拆到注释上下文，实质成员保留，不因隐藏来源说明而删除整个框架。

| 指标 | 之前 | 提纯后 |
|---|---:|---:|
| 原文保留句元 | 419 | 419 |
| 默认参与结构化句元 | 419 | 167 |
| 隐藏注释句元 | 0 | 252 |
| 默认无向句对空间 | 87,571 | 13,861 |
| 旧审阅记录 | 44 | 28条活动记录、16条背景归档 |

句对空间减少84.17%，不等于已证明准确率或召回率提高。主题重新仅用活动文字拟合，段落中的隐藏文字不会间接进入LDA；主题不再由两个大量重复的纪律日志主题占据，但具体主题质量仍需按任务评价。

旧28条记录由原始语义审阅转入，并标明未在新路由下重新判断；涉及隐藏端点的16条保留在归档，不是删除。旧419句元的策略状态不直接迁移到新167句元空间。新任务注册表包括保留的审阅与独立待审队列，支持继续advance。选点恰好命中已有审阅时，反馈明确标为旧来源审阅复用，不计作新发现。

旧44份反事实输入和88条效应逐字节保持一致；本轮没有重新评分或宣称反事实效果改善。冻结检验保留原证据范围，不把原始说话者身份自动注入已改写的情景。其来源句元都受活动层保护。

## 调整与复现

- `configs/hierarchy.yaml`：启用开关及通用配置；缺省数据模型关闭提纯，保持旧运行兼容。
- `configs/purification.yaml`：保守的日常／重复模式、保护信号、关键词挂接规则。
- `configs/hierarchy.purified.fwb.yaml`：本次演示配置，引用419条审阅路由并列出18个硬保护句元。
- `runs/fwb_purification_review/reviewed_routing_v3.json`：逐句可逆决定；原版及v2保留。
- `prompts/hierarchy/purification.md`：英文ICL语义路由协议。新资料没有逐句审阅时，仅运行保守规则；不能把规则模式当成同等语义审阅。
- `purification.json`：每个句元的角色、理由、信号、注释链接和原文；`archived_annotation_relations.json`保留被降级端点的历史关系。

```powershell
python scripts/run_hierarchical.py refine --baseline runs/fwb_hierarchical_final --zip "C:/Users/crinw/Downloads/FWB-20260928T141405Z-1-001.zip" --config configs/hierarchy.purified.fwb.yaml --output runs/my-purified-run
python scripts/run_hierarchical.py query --run runs/fwb_purified_release --query "security log" --annotations --limit 250
python scripts/run_hierarchical.py query --run runs/fwb_purified_release --query "d12:p002:s001" --annotations --limit 1
python scripts/run_hierarchical.py plan-change --baseline runs/fwb_purified_release --config configs/hierarchy.purified.fwb.yaml
```

`limit`为可选背景数量，必要来源限定另行携带，所以返回注释总数可能超过limit。直接请求的句元不会被限定说明挤掉；跨包关键词搜索不会被活动层首个命中的文档局限。源ID范围调用仍保持来源范围。

改变路由／模式／保护ID后须重新提纯、拟合主题和建立候选，旧版本不覆盖。`plan-change`也检查配置引用文件的内容变化。想恢复某句参与结构化，可将它加入`protected_sentence_ids`或把相应路由改为active，再生成新运行。仅调用背景不改变活动状态。

## 验证与边界

全套324项测试通过（53.89秒），包括隐藏词汇不影响LDA／IDF、没有隐藏端点、调用来源限定、限额为1的隐藏句元恢复、跨文档关键词恢复，以及refine→advance→finalize生命周期。实际页面检查确认默认167句、显式展开后419句；关键词调用196条日志相关记录时没有新增逻辑边。检查使用Node DOM桩与JavaScript语法验证，未做浏览器交互测试。

所有句元及53,196个非空白字符保留，旧反事实文件一致；7份维护的提示词为英文。语义重要性判断经过同模型家族审阅及修订，仍是provisional；不能将324项工程测试解释为意义提纯准确率。详见运行`purification_validation.json`、`ui_purification_validation.json`及`implement-stage/hierarchy/PURIFICATION_AUDIT.json`。
