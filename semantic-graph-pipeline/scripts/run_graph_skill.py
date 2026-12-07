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
    lines = ["# Real Graph Skill Structural Diagnostic", "",
             "Executed a role-unbound structural diagnostic per configuration. No raw source text, external model calls, or real negotiation utility scores were produced.",
             "Seeds come from type-stratified sampling rather than user goals; priorities are example parameters. All actor references represent source-bound attributions and are not merged into canonical parties.", "",
             f"Inputs: {audit['documents']} documents, {audit['source_units']} source units, {audit['functions']} speech-act functions, {audit['semantic_edges']} semantic edges.",
             f"Budgets: {result['task']['source_budget']} source units, {result['task']['character_budget']} source characters, {result['task']['max_plans']} plans.",
             f"Results: inspected {metrics['inspected_edges']} semantic edges, built {metrics['candidates']} candidate bundles, selected {metrics['selected_plans']} plans using {metrics['displayed_source_units']} source units and {metrics['displayed_characters']} source characters.",
             "Source-character budget accounts only for quoted source spans and does not equate to rendered response word counts.", "",
             "## Graph Operation Trace", "", "| Step | Operation | Structural Result |", "|---|---|---|"]
    for t in result["trace"]:
        if t["op"] == "sample_seed_stratum":
            info = f"{t['pattern']}: {t['eligible']} candidates, sampled {len(t['selected_refs'])}"
        elif t["op"] == "seed":
            info = f"{len(t['returned_refs'])} anonymous seeds; goal relevance unknown"
        elif t["op"] == "expand":
            info = f"{t['phase']}: returned {t['returned_count']} new edges, budget omitted {t['budget_omitted']}"
        elif t["op"] == "lookup_functions":
            info = f"found {len(t['function_refs'])} source functions ({t['registered_candidate_functions']} matched current intent rules)"
        elif t["op"] == "assemble_bundle":
            info = f"`{t['anchor_ref']}` -> {t['intent']}; {t['source_cost']} source units; {t['status']}"
        elif t["op"] == "select":
            info = f"`{t['anchor_ref']}`: {t['outcome']}; proposed union cost {t['proposed_union_cost']}"
        elif t["op"] == "emit":
            info = f"{t['intent']} / `{t['anchor_ref']}`"
        else:
            info = t["reason"]
        lines.append(f"| {t['step']} | {t['op']} | {info} |")
    lines += ["", "Full edge references and directions are in [operation-trace.json](operation-trace.json).", "",
              "## Selected Evidence Bundles", "", "| Bundle | Intent | Focus | Unique Source Units | Added Source Units | Unique Source Chars |", "|---|---|---|---:|---:|---:|"]
    used = set()
    for i,b in enumerate(result["selected_bundles"],1):
        added = set(b["source_refs"]) - used
        used.update(b["source_refs"])
        lines.append(f"| B{i} | {b['intent']} | {', '.join(b['focus_refs'])} | {b['source_cost']} | {len(added)} | {b['character_cost']} |")
    lines += ["", "Shared sources are billed by union. Scope/context nodes are not extra independent evidence and do not automatically denote conditions.", "",
              "## Advice Plans", ""]
    for i,p in enumerate(result["plans"],1):
        lines += [f"### P{i}", "", "```json", json.dumps(p,ensure_ascii=False,indent=2), "```", ""]
        if p["intent"] == "reconcile_requirements":
            lines += [f"Anonymous template: verify the scope and compatibility of requirements at `{p['focus_refs'][0]}` and `{p['focus_refs'][1]}` while preserving bundle conditions, provenance, and attribution; neither party is identified nor urged to concede.", ""]
        else:
            lines += [f"Anonymous template: run source-scoped verification on focus refs using `{p['template_id']}`; exact wording must be rendered by an internal text generator.", ""]
    lines += ["## Conditional Expansion Rule Check", "",
              f"Comparing v0.1 vs v0.2 on the same structural view: {comparison['new_candidate_count']} new candidates, selected_plans_changed={comparison['selected_plans_changed']}.",
              "This checks the control path only; without human topic labels, coverage or utility gains cannot be inferred.", "",
              "## Observed Fields & Rule Gaps", "",
              "- No active role, goal, or per-role document ACL; this diagnostic runs only on an authorized research snapshot.",
              "- Actor attributions are source-bound labels without entity resolution or role mapping.",
              f"- Condition bindings: `{json.dumps(audit['condition_bindings'],ensure_ascii=False)}`; zero ambiguity here does not establish universal binding correctness.",
              f"- Displayed unit kinds: `{json.dumps(metrics['displayed_unit_kinds'],ensure_ascii=False)}`; readability still requires internal text review.",
              f"- Candidate intents: `{json.dumps(metrics['candidate_intents'],ensure_ascii=False)}`. Current intent weights may crowd out conditional/temporal checks without role utility evidence.",
              "- Bundle selection lacks semantic deduplication and topic-diversity objectives; shared nodes reduce cost only and do not guarantee non-redundancy.",
              "- Conservative scope closure needs required-vs-optional context distinction before safe trimming.",
              "- CF outputs counts and channel checks only; without fixed probe semantics, actions cannot be recommended.",
              "- No human-verified topic labels or advice-quality labels; task_coverage and utility remain unmeasured.", "",
              "## Files", "",
              "- [Structural View](structural-view.json)", "- [All Candidate Bundles](candidate-bundles.json)",
              "- [Selected Bundles](selected-bundles.json)", "- [Advice Plans](advice-plans.json)",
              "- [Optimizer-Visible Aggregate Feedback](optimizer-feedback.json)", "- [Run Report](run-report.json)",
              "- [Single-Rule Comparison](rule-comparison.json)", "",
              "Original ID mappings are stored outside the output directory in local `_private/` purely for internal provenance (never exposed to the controller or optimizer); no raw source copies are stored."]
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
