# 调整指南：集中配置、记录影响、保持模块边界

这个目录用于反复调整成图前管道。配置入口是 `configs/default.yaml` 或你复制出的配置；提示词入口是 `prompts/*.md`。所有管道提示词和few-shot示例用英文维护，输入文档本身可以是其他语言。

`design_registry.yaml` 对每一个配置字段列出用途、风险、为什么影响结果、需要重跑哪些阶段。注册表也包含当前关闭的可选复核模型字段。增加配置字段却没有登记影响时，测试和 `designs` 命令都会失败。

## 经常需要调整的内容

| 你可能提出的要求 | 调整入口 | 对结果的影响 |
|---|---|---|
| 抽取更细、保留特定例外 | `prompts/extract.md`、`normalize.md` | 卡片/规则改变，下游重新生成 |
| 问题只关注某种主体、时间或模态 | `prompts/probes.md` | 检验合同改变，需要新测量 |
| 更积极寻找三阶关系、替代路径 | `prompts/candidates.md`、`sampling.max_order` | 候选与覆盖改变 |
| 中文术语共现排序、英文大小写处理 | `cooccurrence.*`、候选提示 | 改变词级候选统计，不直接决定语义真假 |
| 增加背景、保持其他句式/实体类型 | `prompts/controls.md`、`background.*` | 背景期望改变，全部配对角点重新评估 |
| 增加某类语义检验示例 | `prompts/judge.md` | 评分协议改变，不能与旧角点混算 |
| 换模型、温度或输出长度 | `models.*` | 语义/截断行为改变；冻结新协议后重跑 |
| 控制调用成本或扩大覆盖 | `sampling.*`、`execution.max_backend_calls` | 可能改变未测关系和未解决比例 |
| 调整盲审/整组升级 | `review.*`、`models.escalation` | 接受协议改变，需保留整组一致性 |
| 调整质量门槛 | `quality.*` | 改变接受范围；不能据此声称原始质量提高 |

`sampling.max_order` 当前允许1至8。这个上限只是防止不受控的组合枚举，不是已验证8阶语义效果。每个k阶关系仍需要完整的2^k个角点以及固定背景和评判者。

`cooccurrence.window` 当前只支持 `segment`，共现率按句段窗口数归一化。若要加入文档/滑窗等新定义，要同时修改实现、注册表和分母测试。源实体的大小写/时间/角色不能因词统计设置而改变。

`seed` 目前用于生成合成数据；它不保证API模型确定性。输入文件固定时，不应把改seed解释成改变了LLM语义随机种子。

## 推荐的调整流程

在项目目录中执行：

```powershell
python run.py designs --json
python run.py plan-change --baseline runs/demo --config configs/default.yaml --set sampling.max_order=2
```

第二条命令读取原运行中的 `config_snapshot.json` 和 `prompt_manifest.json`，与新配置及当前提示词内容比较，输出：

- 改了哪些字段，旧值和新值是什么；
- 哪些提示词内容改变；
- 这些设计的风险、含义及下游影响；
- 哪些阶段受影响，为什么要创建新运行；
- 缓存及比较范围的限制。

这个命令只读文件，不会修改基线运行。如果要保存本次设计变更记录，可在PowerShell中归档输出：

```powershell
python run.py plan-change --baseline runs/demo --config configs/default.yaml --set sampling.max_order=2 |
  Set-Content -Encoding utf8 runs/change-plan-max-order-2.json
```

然后使用一个新的输出目录执行：

```powershell
python run.py run --input runs/demo/documents.jsonl --config configs/default.yaml --set sampling.max_order=2 --output runs/order-2
```

每个正常运行都保存 `documents.jsonl` 原文记录；也可以把 `--input` 换成自己的TXT、Markdown或符合合同的JSONL。

**当前的依赖分析是调整建议，不是局部重跑引擎。** 即使报告只列出judge及下游阶段，实际执行仍会创建新目录并运行完整管道。没有跨运行缓存复用功能，不会偷偷将旧协议响应复制到新测量中。

## 配置覆盖的规则

`--set` 支持已知字段的YAML标量，例如：

```powershell
--set sampling.max_order=2
--set sampling.complete_if_fits=false
--set execution.max_backend_calls=500
--set models.primary.temperature=null
```

列表和对象请编辑YAML文件，例如 `sampling.contexts: [empty]`。未知字段、拼错路径、重复覆盖同一路径、重复YAML键都会报错。版本1中除audit外的七个语义阶段不能关闭。

若启用复核模型，可在YAML中展开 `models.escalation`；也可以用多个标量覆盖创建这组配置：

```powershell
--set models.escalation.kind=openai_compatible
--set 'models.escalation.base_url=${LLM_ESCALATION_API_URL}'
--set 'models.escalation.model=${LLM_ESCALATION_MODEL}'
--set models.escalation.api_key_env=LLM_ESCALATION_API_KEY
```

仅保存环境变量名或引用，不把API密钥写入配置。关闭复核模型时设 `models.escalation: null`。分歧如何处理仍由 `review.escalation` 决定。

## 解耦边界

| 模块 | 可以单独调整什么 | 必须保持的接口 |
|---|---|---|
| prompts | 英文指令、英文示例、任务分解 | 每阶段JSON字段与含义 |
| config | 预算、模型、质量策略、背景数量 | 严格类型与跨字段约束 |
| providers | API或本地适配器 | `complete(task, payload, system_prompt)` |
| contracts | 结构约束与版本化字段 | 修改需同时更新提示、生产者、消费者与测试 |
| synthetic | 简单语法、生成数据与独立真值 | 真值不能进入语义评判输入 |
| pipeline/experiments | 编排、配对世界、完整角点 | 同目标、同上下文、同协议再做差分 |
| artifacts | 可追溯记录、图输入与展示 | 原始事实、背景假设、未知状态分开保存 |
| tuning | 字段登记、依赖说明和变更计划 | 新字段必须登记；不修改旧运行 |

改提示词通常不需要改核心编排。若要改变JSON结构或“0/1/null”的含义，则属于接口/语义变更，必须更新合同和测试；不能只修改提示词让下游猜测。

## 需要持续查看的记录

每次运行应结合这些记录判断下一轮如何调整：

- 原始阶段输出与结构错误：识别提示格式和字段不稳定。
- 未解析信息、覆盖与审核队列：识别否定、指代、条件或远距离关系遗漏。
- 模型分歧与整组复核记录：定位语义检验薄弱类型。
- 未测关系、无效角点、预算耗尽：区分覆盖不足和零作用。
- 配置快照、提示指纹和提供者身份：判断新旧结果是否可比。
- 独立真值评估：把“管道能跑通”与“语义效果足够好”分开。

`plan-change` 比较配置和提示内容；不会自动检测输入文档、代码或环境变量背后模型/端点的变化。即使配置仍写相同的 `${LLM_MODEL}`，实际模型换了也需要新运行并检查提供者身份。凭据值不应进入调整记录。

## 回归约束

新增字段后，必须：
1. 在类型配置中定义合法值。
2. 在注册表明确分类和下游影响。
3. 添加有意义的行为或失败路径检查。
4. 运行合同、调整跟踪和端到端测试。

若只想放宽门槛或减少调用，应同时报告覆盖率、弃权、人工介入和冲突召回的变化。调整框架保证变更可定位、可追踪；它不自动证明质量保持不变。

# Functional bindings and scopes

The functional overlay is configured independently in `configs/hierarchy.functional.fwb.yaml`; experiment recipes and budgets are in `configs/functional-experiments.fwb.yaml`. See `docs/FUNCTIONAL_PIPELINE.md` for the adjustment/impact table, exact review snapshots and fresh-run commands. Run `python scripts/run_functional.py plan-change --run runs/fwb_functional_release_v2` before a revision. Source text, probe or edit-contract changes require matching new reviews; display folding alone does not remove an act.

