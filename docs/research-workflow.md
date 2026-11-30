# Accord Desk 研究流程与工程边界

项目的 NLP 主线是用显式语义链接组织命题反馈的 ICL 上下文，检验模型规模、时限和质量的权衡。反事实负责核验链接，辩论和人机协作谈判提供验证语境。以下记录 Accord Desk 和 Sandbox 的既有运行流程。 [研究主线](nlp-argument-annotation.zh.md) · [实验协议](reports/nlp-argument-annotation-experiments.zh.md)

当前 Plan A 主实验使用独立的训练纪要自动评分。下文的 Critic 人工偏好环保留为 Sandbox 的历史实验。 [Plan A 自动评分试点](../dialectical-pipeline/pilot/README.md#主实验自动评分)

本轮工程围绕谈判前准备展开：材料形成主题，主题组织论点，论点链接证据，证据可以回到原文。主题标题承担浏览顺序的角色。谈判中的聊天继续使用准备结果；点击、浏览和实时对话不会自动成为学习信号。

## 两个迭代环

| 环节 | 更新内容 | 固定内容 | 可检查的结果 |
| --- | --- | --- | --- |
| Critic | 人工确认的偏好记忆、检索得到的示例 | 模型参数；独立验证集的标签 | 无示例／带示例的一致率、分阶段样本数、版本与检索记录 |
| Agent | 人工编写的 D2T、T2A、A2E Skill 规则版本 | 模型参数；比较时的参考图、评分配置、模型和评估器版本 | 版本差异、三个映射阶段得分、结构化反馈、生成图 |

D2T 表示材料到主题；T2A 表示主题到论点；A2E 表示论点到证据。当前实现使用上下文示例和规则修订，不做参数微调，也不自动搜索或发布新 Skill。

## 本地操作

1. 按仓库根目录的 [SANDBOX.md](../SANDBOX.md) 完成现有 D1 migration 和 `.dev.vars` 配置。
2. 运行 `npm run dev`，打开 `http://localhost:3000/sandbox`，使用本地 researcher token 解锁。
3. 首次可加载合成案例验证流程。真实研究数据通过 **Import research cases** 导入；格式为 `{manifest, cases}`，契约见 `lib/negotiation-graph.ts` 和 `lib/sandbox/types.ts`。可选 `taskContext` 包含 `role`、`goals`、`constraints`。
4. 在 **Human feedback** 中选择训练或验证案例与映射阶段。T2A/A2E 可以加载并选择待评价的具体主题／论点。阅读同一上下文中的候选 A、B，提交 A/B/TIE/NEITHER 或完整 Candidate C，并记录理由、标注者和确认状态。
5. 在 **Learning loops → Critic** 点击 **Build memory and validate Critic**。检查无示例与带偏好示例的一致率、样本数、模型、记忆版本；历史校准可重新打开。验证标签不进入训练记忆。
6. 在 **Learning loops → Agent** 选择开发案例与 Skill，点击 **Run baseline**。可展开 **Human audit** 审阅参考图并记录质量判断，审阅记录不会改写原分数或参考图。
7. 在 **Human feedback · create a Skill revision** 修改通用规则，填写版本名、作者和修改理由，保存新版本。点击 **Compare selected Skill**，使用同一参考图比较。即使期间增加了偏好数据，这次对比的参考图和记忆仍保持固定。
8. `/session` 的准备结果使用主题目录与论点、证据浏览器。主题只显示标题，证据显示简短原文摘录；点击文件名可弹出全文、定位高亮并下载原文件。摘录的位置校验与研究评分保留在数据层，界面不再显示计数、`Quote located` 或审查提示；位置校验不代表论点语义已被人工认可。

## 研究数据边界

- 按 scenario 和 session 同时隔离 `preference_train`、`critic_validation`、`sandbox_dev`、`final_test`。
- 参考图先独立生成、保存、校验，再生成 Assistant 输出。Assistant 接收材料快照与所选 Skill，不接收隐藏参考图或未来对话。
- 校准分别记录 baseline 与带偏好示例的预测；自定义 C 与 NEITHER 不被硬塞进 A/B/TIE 一致率分母。
- Skill、校准结果、参考图和运行记录可追溯。Skill 内容变化会改变版本标识和调用缓存。
- 参考图的人工审阅是追加记录。MINOR_EDIT、MAJOR_EDIT 表示仍需修改，不表示修改已经自动完成。
- 开发比较不能访问最终测试，也不能把最终测试运行作为 Skill 修订来源。最终评测仍须显式 API 模式。

## 验证方式

```sh
npm run test:research
node node_modules/typescript/bin/tsc --noEmit
npm run build
```

本地服务器启动后可运行 `npm run research:smoke`。它在本地数据库写入明确标记的合成开发运行和 Skill 修订，验证校准、持久化、固定参考对比及标注目标选择；不自动提交真人反馈或参考审阅。

Mock 模型的回答固定，不响应 Skill 文字修改，其高分只验证软件流程。模型效果需切换已配置的真实 LLM，并使用真实标注与独立数据测量。

本轮验证（2026-10-17）：33 项离线测试通过，TypeScript 检查、变更核心文件的 lint 和生产构建通过；本地 HTTP smoke 与浏览器中的历史运行重开、Skill 对比、标注目标选择、原文高亮均已检查。桌面与 390px 窄屏截图保存在本地忽略目录 `output/playwright/`。本轮未调用付费模型或发布线上版本。

## 当前保留的边界

Critic 的偏好判断一致率与它构建参考图的质量是两个指标，不能互相替代。自动生成参考仍需人工抽查。现有 live preparation adapter 对自动选取的材料片段使用 `context` 关系，界面会提示这些论点需要证据复核。

研究 Skill 目前作用于 Sandbox 的原生图生成。正常会话保留现有准备管线，尚未提供把研究 Skill 发布为正式准备策略的入口。自动 Skill 优化、参数训练、谈判结果评价和正式用户实验仍需后续研究设计，不属于当前已验证的能力。

## 代码入口

| 目的 | 文件 |
| --- | --- |
| Skill 定义与内容版本 | `lib/assistant-skill.ts` |
| 生成时注入 Skill | `lib/task-graph.ts` |
| 偏好记忆与双条件校准 | `lib/sandbox/preferences.ts` |
| 固定参考的开发比较 | `lib/sandbox/pipeline.ts` |
| 持久化与开发数据隔离 | `lib/sandbox/store.ts`、`lib/sandbox/d1-store.ts` |
| 研究 API 与人工审阅 | `app/api/sandbox/route.ts` |
| 两个迭代环的操作页面 | `components/research-learning.tsx` |
| 主题与原文浏览 | `components/session/graph-browser.tsx`、`lib/graph-navigation.ts` |
