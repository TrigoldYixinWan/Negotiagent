# ICL Semantic Graph Pipeline

这是一个独立的Python项目，提供从原文到反事实语义交互图的完整命令行流程。已有网站应用不依赖本项目。所有维护的LLM指令与few-shot示例均为英文；LLM参数冻结。

先运行合成演示，再接真实模型。合成后端只理解明确限定的英文规则语法，用于验证管道与数学计算；它不是LLM，不代表真实文档准确率。

## 立即运行

在已安装Python依赖的环境：

```powershell
cd D:\CursorRepos\Shell4Simu1\semantic-graph-pipeline
python run.py demo --output runs/my-demo
python -m pytest -q
```

新环境可先安装：`python -m pip install -e ".[test]"`。建议在项目独立venv中安装，不需要训练模型或GPU。

已有本次最终演示在 `runs/release_demo/graph.html`；后续新版本会保留在新的运行目录。每次指定新目录，避免覆盖已有测量。

## 实际流程与文件

| 阶段 | 执行者 | 主要产物 |
|---|---|---|
| 原文编号与位置 | Python | documents、segments |
| 抽取 | 英文ICL模板extract | units、stages/extract |
| 指代、条件和实体归一 | 英文ICL模板normalize | stages/normalize、原文映射 |
| 定义检验 | 英文ICL模板probes | probes |
| 共现统计与关系候选 | Python词级计数＋英文ICL candidates | cooccurrence、candidates |
| 固定背景 | 英文ICL controls＋程序精确替换＋独立编辑复核 | controls、control_reviews |
| 生成真实删改文本 | Python＋英文ICL edit_review | worlds |
| 支持/反对检验 | 两个盲请求，英文ICL judge | responses_A、responses_B、responses |
| 遗漏审计 | 英文ICL audit | stages/audit、review_queue、unmeasured |
| 整组疑难复核 | 可配置冻结模型，不混协议 | family_review、family_responses |
| 精确交互与成图 | Python | effects、evidence_paths、graph.json/html、graph_input |

文件扩展名是JSONL/JSON；下列项也会保存：配置、英文提示原稿及指纹、实现文件指纹、模型身份、请求/缓存/使用量、设计注册表快照、覆盖率、质量问题和错误状态。

`graph.html`可离线打开，切换检验、支持/反对通道和raw/background/residual层，点击关系查看成员、上下文、原文与协议。重叠关系使用多条因子连接表示。

## 生成简单数据与独立真值

```powershell
python run.py generate --output examples/my-data --variants 2 --seed 42
python run.py run --input examples/my-data/documents.jsonl --config configs/default.yaml --output runs/my-run
python run.py evaluate --run runs/my-run --gold examples/my-data/gold.json
```

评估默认只读并打印。要保存新报告，加 `--output runs/my-new-evaluation.json`；存在的报告不会被静默覆盖。demo会在新运行中一次性保存 `evaluation_gold.json` 与 `evaluation.json`。

真值文件在测量结束后才由评估器读取，不进入模型/合成后端的输入。该演示检查四种状态、条件链、替代关系、禁止证据、共享事实与三阶负作用；未测的候选单列，不冒充完整意义恢复。

## 接入真实LLM

1. 复制 `.env.example` 为本地 `.env`，填写自己的端点、模型与密钥。
2. 选择 `configs/live.example.yaml`；它默认要求分别配置主模型与复核模型。
3. 先检查接口，再运行小文档：

```powershell
python run.py check-api --config configs/live.example.yaml --env-file .env
python run.py run --input examples/simple_data/documents.jsonl --config configs/live.example.yaml --env-file .env --output runs/live-001
```

API兼容OpenAI Chat Completions，接收完整端点或API前缀（例如以/v1结尾），支持JSON-object输出。模型需要能遵守阶段JSON合同。适配器不会在认证失败时退回假后端。

`configs/live.smoke.yaml`可仅使用一组现有LLM_API_*变量，对同一模型发两个盲请求，限制候选和调用数；这不等于不同模型系列的独立验证。本次使用既有配置的真实接口检查得到HTTP 401，没有成功完成真实LLM测试。更换有效密钥后可重试；不要把密钥粘进配置或报告。

端点、模型与密钥只在运行时读取；密钥不会写入配置快照、请求记录或异常正文。来源文档与模型输出会保存在本地运行目录，请按自己的数据管理要求使用。

## 调整入口

```powershell
python run.py designs
python run.py designs --json
python run.py plan-change --baseline runs/release_demo --config configs/default.yaml --set sampling.max_order=2
python run.py validate-prompts
```

- 可调参数集中在 `configs/*.yaml`，字段含义和依赖集中在 `design_registry.yaml`。
- 八份英文提示及示例集中在 `prompts/*.md`，不散落在业务代码里；输出schema由类型合同附加。
- [调整指南](docs/ADJUSTMENTS.md)说明常见修改入口、影响与回归步骤。
- [待调整事项](docs/TUNING_BACKLOG.md)追踪哪些设计需要真实数据/用户偏好继续确定。
- [假设记录](implement-stage/ASSUMPTIONS.md)记录会改变结果含义的默认选择。

当前登记了所有配置叶子字段；新增字段不登记用途、风险和下游影响，会使校验失败。提示变化也会进入变更计划。每个新运行保存设计快照，便于前后对照。

`plan-change`提供依赖分析，并不是局部重跑引擎。当前实际执行仍新建目录、完整重跑；只在同一运行中缓存同协议请求，没有跨运行复用旧测量。环境引用背后的模型变化、代码和输入变化必须另外查看运行记录。

标量可用 `--set key=value`；列表/对象请编辑YAML。字段拼写错误、重复YAML键、非法类型都会报错。

## 模块边界与扩展

```text
src/semgraph/
  contracts.py      stage JSON contracts
  config.py         validated configuration
  providers.py      fixture / live model adapters
  synthetic.py      limited parser, generator, independent gold
  cooccurrence.py   replaceable lexical tokenizer and statistics
  experiments.py   exact edits, complete families, finite differences
  pipeline.py      stage orchestration and whole-family review
  artifacts.py     provenance and graph export
  evaluation.py    read-only comparison against independent gold
  tuning.py        design registry and read-only impact planning
  cli.py           commands
```

更换模型只替换provider配置；新增provider实现 `complete(task,payload,system_prompt)`。修改抽取粒度或语义示例优先改对应prompt。改变JSON结构或0/1/null含义时，必须同时更新合同、生产者、消费者和测试；不会让下游猜测新格式。

编辑单元首版要求可独立改动。声明为多项绑定组时，需要上游先合并为一个可编辑单元，否则明确拒绝独立掩码。隐藏、背景替换分开记录；尚未提供任意反事实操作的通用编辑器。TXT/Markdown支持，PDF/OCR和长文自动分块不在当前版本范围内。

## 验证状态与语义边界

- `complete` / 退出0：本次流程与已配置检查完成；不等于自然语言语义准确率已获证明。
- `needs_review` / 退出2：产物存在，但有未解决语义或质量门槛问题。
- `failed` / 退出1：结构、认证、预算等阻止执行；尽可能保留已创建的运行状态与阶段记录。

支持与反对独立，允许同时成立；已确认的一路正面证据可以保留，另一通道仍为null。没有完整证据覆盖时不输出“无证据”的0。未知不是零，负交互不自动表示矛盾。

默认开启的 `quality.require_complete_evidence` 另有一条保守门槛：抽取覆盖不完整时，所有数值通道均进入复核，因为遗漏部分可能含有例外。上述部分正证据保留适用于原文覆盖完整、但另一语义通道仍不确定的情况。

基础 `responses.jsonl`用于主/盲审协议的诊断评估。升级复核只在 `family_responses.jsonl` 中按完整实验组记录，最终effects和evidence_paths携带实际family/protocol。不能把两种协议混为一个全局分数。

当前有三类明确目标的受限英文规则检查：启动许可、自检许可、入内许可。只有对应目标且当前证据全部可解析时才核验；不同意LLM的结果会进复核，不替LLM填答案。一般自然语言只得到结构、出处和合同检查，仍需独立人工标注评价效果。

每个k阶局部差分需要完整2^k角点；背景和外部上下文固定。候选、阶数或预算受限意味着未测范围存在。基础模型训练例数和epoch均为0，推理与人工复核成本仍需统计。

## 本次记录

详见 [验证报告](reports/VALIDATION.md) 与 [构建记录](implement-stage/BUILD_NOTE.md)。全部测试是代码/数据路径验证；不能据合成成绩宣布真实语料无损、图完整或方法创新成立。

