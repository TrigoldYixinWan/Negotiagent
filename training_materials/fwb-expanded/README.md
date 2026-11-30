# 非教育谈判背景训练资料

本批按独立谈判家族组织。第一轮核对真实场次、会前资源入口和资料覆盖。第二轮逐份细读入围场次的会前原件，按一到两个主题保留直接证据及一跳材料。补充来源需给出新的立场、适用条件或实施证据。每份背景文本有原始链接、页段定位、日期、可见性和用途。 [行业和监管筛选](industry-screen.md) · [国际谈判筛选](international-screen.md) · [劳资筛选](labor-screen.md) · [技术标准筛选](technology-screen.md)

## 已制备案例

| 场次 | 核心议题 | 直接 + 一跳 | 英文词数 |
| --- | --- | ---: | ---: |
| [FDA PDUFA VII，2021-01-27](industry-fda-pdufa7-finance/README.md) | 药品审评收费、人员与资源规划 | 7 + 3 | 1,692 |
| [EPA 无机副产品数据申报，2017-09-13 至 14](industry-epa-cdr-byproducts/README.md) | 环境申报义务与替代方案 | 7 + 3 | 1,704 |
| [Osage 矿产权租赁，2013-03-13](industry-bia-osage-minerals/README.md) | 矿产委员会草案和生产商异议 | 8 + 2 | 1,678 |
| [京都气候谈判，1997-12-01 开场](international-kyoto-climate/README.md) | 承诺范围和差异化的会前方案 | 8 + 2 | 1,728 |
| [美巴运河条约谈判，1977-03-13](international-panama-canal/README.md) | 管理移交及条约安排 | 5 + 4 | 1,586 |
| [Port St. Lucie 市政劳资，2026-02-02](labor-port-st-lucie-representation/README.md) | 雇员代表与集体协商程序 | 4 + 6 | 1,686 |
| [Spokane 县劳资，2022-03-30](labor-spokane-county-payroll/README.md) | 发薪周期与经济条款 | 4 + 7 | 1,743 |
| [W3C 无障碍标准协商，2024-09-24](standards-w3c-wcag3/README.md) | 符合性模型与评估范围 | 7 + 3 | 1,745 |
| **合计** | **8 个独立家族** | **50 + 30** | **13,562** |

巴拿马与 Spokane 有原始档案曾收入项目早期资料索引。这次补齐会前来源结构及机器可读标签。跨批合并时应分别把各自的早期材料与本批对应案置于同一家族，避免同一谈判跨训练和测试。

## 文件口径

- `case.json` 记录场次、冻结主题、角色视图及证据关系。直接材料可提供规则、当事方方案或会前约束。一跳材料用 `linkedFrom` 指向某份直接材料，并写明具体联系。
- `before/*.txt` 是送入模型的背景文档。`textForm` 区分原文节录和有出处的英文简报。简报用于整理实际原件，原始机构或当事方的立场仍按来源归属。可回查的模型引文锚点落在包内文本，核验原件则看目录给出的页段。
- `target-metadata.json` 只记录正式会议日期、记录种类、保存方和目录入口。这些信息与目标会议内容均留在模型输入之外。外交会谈备忘录、正式摘要、逐人纪要和标准会议记录的颗粒度各异，应在后续评测分开处理。

角色视图含能确认该方事前收到的档案资料及当时公开材料。通过开放档案取得文件并不说明文件在历史时点就已公开。会前日期明确到年、月或日即可按已知时间边界核验。时间不明或会后材料留在参考侧。

## 导出与校验

整批须有 8–15 个独立案例。逐案校验送入模型的背景材料有 5–25 份、1,500–8,000 个英文词。低于或高于范围的案例会使导出报错。词数统计 `before` 中送入模型的文本，只计由英文字母构成的词，带撇号和连字符的单词计作一词。目录、元数据、链接和导出副本不计入词数。

```powershell
node training_materials/fwb-expanded/prepare.mjs
node training_materials/fwb-expanded/prepare.mjs --out NEW_OUTPUT_DIR --model MODEL
```

`source-supervision.jsonl` 提供案例级的文档用途、直接或一跳层级及回链，可用于 ICL 示例和文档选择监督。`manifest.json` 是无金标三臂试跑输入，其中 `test` 用于运行器分支选择。`audit.json` 给出准确数量和封存摘要。正式训练选包奖赏仍需按家族划分，并独立裁决冻结的模型输出。该批未提供谈判结果或独立的下游效用金标。

- [来源监督数据](prepared/source-supervision.jsonl)
- [三臂输入清单](prepared/manifest.json)
- [数量与快照摘要](prepared/audit.json)
