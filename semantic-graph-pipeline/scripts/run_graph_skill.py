"""Run a text-free structural diagnostic on a local graded-1 graph."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from semgraph.control_view import ControlView, project_graph
from semgraph.graph_policy import PolicyConfig, execute_diagnostic, optimizer_feedback


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def markdown_report(result, report, comparison):
    """Render only validated structural output; never accept a raw graph argument."""
    audit, metrics = report["adapter_audit"], report["policy_metrics"]
    lines = ["# 真实图 Skill 结构诊断", "",
             "本次按用户选择执行不绑定角色的结构诊断。没有原文输出、外部模型调用或真实谈判收益评分。",
             "起点来自类型分层抽样，不是用户目标；priority 为示例参数。所有主体引用仅表示原图的一条归属标注，尚未合并为参与方。", "",
             f"输入：{audit['documents']} 个文档、{audit['source_units']} 个源单元、{audit['functions']} 个言语行为、{audit['semantic_edges']} 条语义边。",
             f"预算：{result['task']['source_budget']} 个源单元，{result['task']['character_budget']} 个源字符，{result['task']['max_plans']} 条计划。",
             f"结果：检查 {metrics['inspected_edges']} 条语义边，构建 {metrics['candidates']} 个候选包，选择 {metrics['selected_plans']} 条计划，共用 {metrics['displayed_source_units']} 个源单元、{metrics['displayed_characters']} 个源字符。",
             "源字符预算只核算引用的原始内容，不声称等于生成后建议的总字数。", "",
             "## 图操作轨迹", "", "| 步骤 | 操作 | 结构结果 |", "|---|---|---|"]
    for t in result["trace"]:
        if t["op"] == "sample_seed_stratum":
            info = f"{t['pattern']}: {t['eligible']} 个候选，抽取 {len(t['selected_refs'])} 个"
        elif t["op"] == "seed":
            info = f"{len(t['returned_refs'])} 个匿名起点；目标相关性未知"
        elif t["op"] == "expand":
            info = f"{t['phase']}: 返回 {t['returned_count']} 条新边，预算省略 {t['budget_omitted']} 条"
        elif t["op"] == "lookup_functions":
            info = f"找到 {len(t['function_refs'])} 个 source functions，其中 {t['registered_candidate_functions']} 个匹配当前意图规则"
        elif t["op"] == "assemble_bundle":
            info = f"`{t['anchor_ref']}` → {t['intent']}；{t['source_cost']} 源单元；{t['status']}"
        elif t["op"] == "select":
            info = f"`{t['anchor_ref']}`：{t['outcome']}；拟议并集成本 {t['proposed_union_cost']}"
        elif t["op"] == "emit":
            info = f"{t['intent']} / `{t['anchor_ref']}`"
        else:
            info = t["reason"]
        lines.append(f"| {t['step']} | {t['op']} | {info} |")
    lines += ["", "完整边引用与方向见 [operation-trace.json](operation-trace.json)。", "",
              "## 选出的证据包", "", "| 包 | 意图 | 焦点 | 独立源单元 | 新增源单元 | 独立源字符 |", "|---|---|---|---:|---:|---:|"]
    used = set()
    for i,b in enumerate(result["selected_bundles"],1):
        added = set(b["source_refs"]) - used
        used.update(b["source_refs"])
        lines.append(f"| B{i} | {b['intent']} | {', '.join(b['focus_refs'])} | {b['source_cost']} | {len(added)} | {b['character_cost']} |")
    lines += ["", "共享来源按并集计费。scope/context 节点不是额外的独立证据，也不自动表示条件。", "",
              "## 建议计划", ""]
    for i,p in enumerate(result["plans"],1):
        lines += [f"### P{i}", "", "```json", json.dumps(p,ensure_ascii=False,indent=2), "```", ""]
        if p["intent"] == "reconcile_requirements":
            lines += [f"匿名模板：核实 `{p['focus_refs'][0]}` 与 `{p['focus_refs'][1]}` 两端要求的适用范围和兼容性，并保留包内条件、来源与归属；本次不识别我方，也不建议任何一方让步。", ""]
        else:
            lines += [f"匿名模板：按 `{p['template_id']}` 对焦点引用进行来源限定的核实，具体措辞须由内部文本生成器生成。", ""]
    lines += ["## 条件扩展规则检查", "",
              f"同一结构视图比较 v0.1 与 v0.2：新增候选 {comparison['new_candidate_count']} 个，选中计划改变 {comparison['selected_plans_changed']}。",
              "这是控制路径的检查，没有人工议题标签，不能推导覆盖率或收益改善。", "",
              "## 观测到的字段与规则缺口", "",
              "- 没有当前角色、目标与每角色文档权限；本次仅为获准读取研究快照的诊断。",
              "- 主体归属是 source-bound 标注，没有实体合并和角色映射。",
              f"- 条件绑定结果：`{json.dumps(audit['condition_bindings'],ensure_ascii=False)}`；本次未出现歧义时不能声称发现了条件绑定错误。",
              f"- 输出单元类型：`{json.dumps(metrics['displayed_unit_kinds'],ensure_ascii=False)}`；片段是否足够可读仍需内部文本审查。",
              f"- 本次候选意图：`{json.dumps(metrics['candidate_intents'],ensure_ascii=False)}`。现有意图权重可能挤出条件和时间确认；尚无角色效用依据。",
              "- 包选择缺少语义级重复判定与议题多样性目标；共享节点只减少成本，不代表信息没有重复。",
              "- 保守 scope 闭包需区分必要／可选上下文后才能安全缩减。",
              "- CF 仅输出数量和通道校验结果；没有固定 probe 的抽象语义时不据此推荐行动。",
              "- 没有人工核验的议题标签或建议质量标签；task_coverage 与 utility 保持未测量。", "",
              "## 文件", "",
              "- [结构视图](structural-view.json)", "- [全部候选证据包](candidate-bundles.json)",
              "- [选中证据包](selected-bundles.json)", "- [建议计划](advice-plans.json)",
              "- [优化器可见的聚合反馈](optimizer-feedback.json)", "- [运行报告](run-report.json)",
              "- [单规则比较](rule-comparison.json)", "",
              "原始 ID 对照保存在输出目录之外的本地 _private 目录，只供内部溯源，不交给控制器或优化器；没有保存原文副本。"]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--graph", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=1729)
    parser.add_argument("--source-budget", type=int, default=15)
    parser.add_argument("--character-budget", type=int, default=6000)
    parser.add_argument("--max-plans", type=int, default=3)
    args = parser.parse_args()
    payload = args.graph.read_bytes()
    original_hash = hashlib.sha256(payload).digest()
    projection = project_graph(json.loads(payload), seed=args.seed, source_budget=args.source_budget,
                               character_budget=args.character_budget, max_plans=args.max_plans)
    # A strict JSON round-trip defines the actual policy boundary. No private map is serialized.
    sanitized = projection.view.model_dump_json()
    view = ControlView.model_validate_json(sanitized)
    result = execute_diagnostic(view)
    baseline = execute_diagnostic(view, PolicyConfig(condition_conflict_expansion=False))
    baseline_candidates = {c["anchor_ref"] for c in baseline["candidates"]}
    new_candidates = {c["anchor_ref"] for c in result["candidates"]}
    comparison = {"same_structural_view": True, "changed_rule": "R04", "v0_1_metrics": baseline["metrics"],
                  "v0_2_metrics": result["metrics"], "new_candidate_count": len(new_candidates - baseline_candidates),
                  "selected_plans_changed": {p["anchor_ref"] for p in baseline["plans"]} != {p["anchor_ref"] for p in result["plans"]},
                  "task_coverage_measured": False}
    feedback = optimizer_feedback(result)
    counts = projection.audit
    report = {"adapter_audit": counts, "policy_metrics": result["metrics"],
              "input_unchanged": hashlib.sha256(args.graph.read_bytes()).digest() == original_hash,
              "raw_graph_or_text_sent_to_model": False, "llm_calls": 0,
              "strict_view_roundtrip_passed": True, "real_graph_execution": True,
              "missing_fields": ["role_and_goal_context", "normalized_actor_registry", "per_role_document_access",
                                 "goal_relevance_labels", "human_checked_evaluation_labels"],
              "rule_gaps": ["conservative_scope_closure", "no_semantic_bundle_deduplication",
                            "uncalibrated_intent_priorities", "limited_intent_coverage",
                            "counterfactual_probe_not_projected"],
              "observed_condition_binding_issues": counts["condition_bindings"].get("missing", 0) + counts["condition_bindings"].get("ambiguous", 0),
              "R04_comparison": {"new_candidate_count": comparison["new_candidate_count"],
                                 "selected_plans_changed": comparison["selected_plans_changed"]}}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "structural-view.json").write_text(sanitized + "\n", encoding="utf-8")
    save(args.output / "operation-trace.json", result["trace"])
    save(args.output / "candidate-bundles.json", result["candidates"])
    save(args.output / "selected-bundles.json", result["selected_bundles"])
    save(args.output / "advice-plans.json", result["plans"])
    save(args.output / "optimizer-feedback.json", feedback)
    save(args.output / "run-report.json", report)
    save(args.output / "execution-config.json", {"task": result["task"], "policy": result["policy_config"]})
    save(args.output / "rule-comparison.json", comparison)
    (args.output / "report.md").write_text(markdown_report(result, report, comparison), encoding="utf-8")
    private_directory = args.output.parent / "_private"
    private_directory.mkdir(parents=True, exist_ok=True)
    save(private_directory / (args.output.name + "-aliases.json"), projection.private_alias_map)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Parser/validation exceptions can include raw inputs. Never echo them on this CLI.
        print("Graph diagnostic failed; source details suppressed.", file=sys.stderr)
        raise SystemExit(1)
