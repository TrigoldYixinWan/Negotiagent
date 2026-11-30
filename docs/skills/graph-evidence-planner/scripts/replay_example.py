"""Replay a synthetic, text-free policy revision. No model, real graph, or network.

This demonstrates only resolved, locatable inputs and three registered intents.
It is not a production adapter, complete Skill interpreter, or secure sandbox.
"""
from __future__ import annotations

import argparse
import copy
import json
import random
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
INTENTS = {
    "conditional_commitment": ("clarify_condition", "confirm_condition_before_reliance", 5),
    "timed_request": ("confirm_timing", "confirm_requested_timing", 2),
    "incompatible_requirements": ("reconcile_requirements", "compare_requirements_and_check_compatibility", 8),
}
CONFLICT_TYPES = {"incompatible_requirements", "contradiction"}
NO_TEXT_KEYS = {"text", "quote", "source_quote", "rationale", "speaker", "assertor",
                "keywords", "propositions", "filename", "archive_path", "embedding",
                "probe", "opposing_target", "old_text", "new_text", "edited_text"}


def check_no_text(value):
    """Fixture sanity check, not the production whitelist serializer."""
    if isinstance(value, dict):
        if NO_TEXT_KEYS.intersection(value):
            raise ValueError("Fixture unexpectedly contains a raw-content field")
        for child in value.values():
            check_no_text(child)
    elif isinstance(value, list):
        for child in value:
            check_no_text(child)


def arrow(edge):
    direction = edge["direction"]
    if direction == "source_to_target":
        return [edge["source"], edge["target"]]
    if direction == "target_to_source":
        return [edge["target"], edge["source"]]
    if direction == "symmetric":
        return None
    raise ValueError("This demo expects non-none semantic edges")


def run_policy(view, *, condition_conflict_expansion):
    # No evaluator rubric/labels are arguments to the controller.
    nodes = {n["ref"]: n for n in view["nodes"]}
    actors = {a["ref"] for a in view["actors"]}
    trace = []
    candidates = {}

    def expand(refs, types=None):
        found = [e for e in view["relations"]
                 if {e["source"], e["target"]}.intersection(refs)
                 and (types is None or e["relation_type"] in types)]
        trace.append({"op": "expand", "refs": sorted(refs),
                      "types": sorted(types) if types else "all_observed_types",
                      "returned_relations": sorted(e["ref"] for e in found),
                      "assessed_pairs_exhaustive": view["coverage"]["assessed_pairs_exhaustive"]})
        return found

    def assemble(anchor, kind):
        key = anchor["function_type"] if kind == "function" else anchor["relation_type"]
        if key not in INTENTS:
            return
        if kind == "relation" and (anchor["status"] != "reviewed" or anchor["resolution_status"] != "resolved"):
            return
        focus = {anchor["source"]} if kind == "function" else {anchor["source"], anchor["target"]}
        members = focus | set(anchor["scope_refs"]) | set(anchor["evidence_refs"])
        used_functions = set()
        conditions = set()
        while True:
            old = members.copy()
            for ref in old:
                if ref not in nodes or nodes[ref]["evidence_state"] != "locatable":
                    raise ValueError("Incomplete bundle: missing or unlocatable source")
                members.update(nodes[ref]["context_refs"])
            for f in view["functions"]:
                if f["source"] not in old:
                    continue
                if (f["status"] != "resolved" or f["speaker_resolution"] != "resolved"
                        or f["speaker_ref"] not in actors
                        or f["condition_binding"] not in {"resolved", "not_applicable"}):
                    raise ValueError("Demo supports only resolved bundles; use verify_binding in production")
                if f["function_type"] == "conditional_commitment" and not f["condition_refs"]:
                    raise ValueError("Conditional commitment lacks a bound condition")
                for field in ("target_refs", "scope_refs", "condition_refs", "evidence_refs"):
                    members.update(f[field])
                used_functions.add(f["ref"])
                conditions.update(f["condition_refs"])
            if members == old:
                break
        intent, template, priority = INTENTS[key]
        if not any(view["task"]["goal_ref"] in nodes[ref]["goal_refs"] for ref in members):
            return
        bundle = {"bundle_id": "B_" + anchor["ref"], "anchor_ref": anchor["ref"],
                  "intent": intent, "template_id": template, "priority": priority,
                  "focus_refs": sorted(focus), "context_refs": sorted(members - focus),
                  "function_refs": sorted(used_functions),
                  "relation_refs": [anchor["ref"]] if kind == "relation" else [],
                  "condition_refs": sorted(conditions), "source_refs": sorted(members),
                  "standalone_cost": sum(nodes[ref]["cost"] for ref in members)}
        candidates[bundle["bundle_id"]] = bundle
        trace.append({"op": "assemble_bundle", "anchor_ref": anchor["ref"],
                      "source_refs": bundle["source_refs"], "standalone_cost": bundle["standalone_cost"]})

    seeds = set(view["task"]["seed_refs"])
    trace.append({"op": "seed", "goal_ref": view["task"]["goal_ref"], "returned_refs": sorted(seeds)})
    first_edges = expand(seeds)
    discovered = seeds | {ref for e in first_edges for ref in (e["source"], e["target"])}
    trace.append({"op": "lookup_functions", "source_refs": sorted(discovered)})
    for f in view["functions"]:
        if f["source"] in discovered:
            assemble(f, "function")
    for e in first_edges:
        assemble(e, "relation")
    condition_frontier = {ref for b in candidates.values() for ref in b["condition_refs"]}
    expanded_conditions = set()
    if condition_conflict_expansion and condition_frontier:
        expanded_conditions = condition_frontier
        for e in expand(condition_frontier, CONFLICT_TYPES):
            assemble(e, "relation")

    # The fixture has no score ties. A real executor must use recorded random tie-breaking.
    ranked = sorted(candidates.values(), key=lambda b: -b["priority"])
    if len({b["priority"] for b in ranked}) != len(ranked):
        raise ValueError("Demo tie policy is intentionally unspecified")
    selected, used = [], set()
    for bundle in ranked:
        union = used | set(bundle["source_refs"])
        cost = sum(nodes[ref]["cost"] for ref in union)
        if len(selected) >= view["task"]["max_plans"]:
            reason = "plan_budget"
        elif cost > view["task"]["source_budget"]:
            reason = "source_budget"
        else:
            reason = "selected"
            selected.append(bundle)
            used = union
        trace.append({"op": "select", "bundle_id": bundle["bundle_id"],
                      "outcome": reason, "proposed_union_cost": cost})
    plans = [{key: b[key] for key in ("intent", "anchor_ref", "focus_refs", "context_refs",
                                    "function_refs", "relation_refs", "template_id")}
             | {"rule_ids": ["R02", "R03", "R04", "R05", "R06"],
                "epistemic_mode": "source_attributed_check"} for b in selected]
    return {"version": "0.2" if condition_conflict_expansion else "0.1", "trace": trace,
            "candidates": ranked, "plans": plans, "used_source_refs": sorted(used),
            "source_cost": sum(nodes[ref]["cost"] for ref in used),
            "condition_frontier": sorted(condition_frontier),
            "expanded_conditions": sorted(expanded_conditions)}


def internal_evaluate(run, view):
    # Hand-authored synthetic rubric. Not derived from policy priorities, not real user labels.
    # Function separation here illustrates the boundary, not adversarial process isolation.
    required = {"clarify_condition", "reconcile_requirements"}
    emitted = {p["intent"] for p in run["plans"]}
    frontier = set(run["condition_frontier"]) - set(run["expanded_conditions"])
    missed_conflict_frontiers = {
        ref for ref in frontier if any(
            e["relation_type"] == "incompatible_requirements" and ref in (e["source"], e["target"])
            for e in view["relations"])
    }
    # Whitelisted structural output: no instance, node, actor, goal, or source identifiers.
    return {"evaluation_kind": "synthetic_hand_authored_rubric",
            "required_intents": len(required), "covered_required_intents": len(required & emitted),
            "required_intent_coverage": len(required & emitted) / len(required),
            "source_cost": run["source_cost"], "plan_count": len(run["plans"]),
            "rule_diagnostics": [{"rule_id": "R04", "pattern": "condition_adjacent_conflict",
                                  "eligible_condition_nodes": len(run["condition_frontier"]),
                                  "expanded_condition_nodes": len(run["expanded_conditions"]),
                                  "unexpanded_conflict_frontiers": len(missed_conflict_frontiers)}]}


def behavior_signature(run, inverse=None):
    inverse = inverse or {}
    return sorted((p["intent"], tuple(sorted(inverse.get(r, r) for r in p["focus_refs"] + p["context_refs"])))
                  for p in run["plans"])


def check_behavior(view, old, new):
    assert old["source_cost"] == new["source_cost"] == 4
    assert {p["intent"] for p in old["plans"]} == {"clarify_condition", "confirm_timing"}
    assert {p["intent"] for p in new["plans"]} == {"clarify_condition", "reconcile_requirements"}
    conditional = next(p for p in old["plans"] if p["intent"] == "clarify_condition")
    assert "N3" in conditional["context_refs"]  # Baseline does not drop the condition.
    assert arrow(view["relations"][0]) == ["N2", "N1"]
    assert arrow(view["relations"][2]) is None
    rng = random.Random(29)
    for _ in range(20):
        refs = [row["ref"] for key in ("nodes", "functions", "relations", "actors") for row in view[key]]
        aliases = [f"X{i}" for i in range(len(refs))]
        rng.shuffle(aliases)
        mapping = dict(zip(refs, aliases))
        def remap(value):
            if isinstance(value, dict):
                return {key: remap(child) for key, child in value.items()}
            if isinstance(value, list):
                children = [remap(child) for child in value]
                rng.shuffle(children)
                return children
            return mapping.get(value, value) if isinstance(value, str) else value
        changed = remap(view)
        inverse = {value: key for key, value in mapping.items()}
        for enabled, original in ((False, old), (True, new)):
            assert behavior_signature(run_policy(changed, condition_conflict_expansion=enabled), inverse) == behavior_signature(original)
    broken = copy.deepcopy(view)
    broken["nodes"] = [n for n in broken["nodes"] if n["ref"] != "N3"]
    try:
        run_policy(broken, condition_conflict_expansion=False)
    except ValueError as error:
        assert "Incomplete bundle" in str(error)
    else:
        raise AssertionError("Missing condition must not silently produce a complete bundle")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    view = json.loads((ROOT / "examples" / "anonymous-view.json").read_text(encoding="utf-8"))
    assert view["synthetic"] is True
    check_no_text(view)
    old = run_policy(view, condition_conflict_expansion=False)
    new = run_policy(view, condition_conflict_expansion=True)
    check_behavior(view, old, new)
    result = {"synthetic_only": True, "v0_1": old, "v0_2": new,
              "optimizer_feedback": {"v0_1": internal_evaluate(old, view), "v0_2": internal_evaluate(new, view)},
              "revision": {"rule_id": "R04", "condition_conflict_expansion": {"before": False, "after": True}},
              "regressions": {"dropped_optional_intents": ["confirm_timing"]},
              "checks": {"rename_and_permutation_trials": 20, "missing_condition_rejected": True,
                         "reverse_direction_preserved": True, "symmetric_edge_preserved": True}}
    if args.output:
        args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote {args.output}")
    print(json.dumps({"coverage": [result["optimizer_feedback"][v]["required_intent_coverage"] for v in ("v0_1", "v0_2")],
                      "source_cost": [old["source_cost"], new["source_cost"]], "checks": result["checks"]}))


if __name__ == "__main__":
    main()
