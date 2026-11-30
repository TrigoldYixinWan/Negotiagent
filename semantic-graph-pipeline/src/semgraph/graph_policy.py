"""Bounded structural-diagnostic execution of graph-evidence-planner v0.2.

Accepts only ControlView. No source text, source graph or private alias map.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, asdict
from math import isfinite
from statistics import median
from typing import Annotated, Literal

from pydantic import Field

from .control_view import ControlView, Function, Relation, Strict

INTENTS = {
    "conditional_commitment": ("clarify_condition", "confirm_condition_before_reliance"),
    "timed_request": ("confirm_timing", "confirm_requested_timing"),
    "incompatible_requirements": ("reconcile_requirements", "compare_requirements_and_check_compatibility"),
    "contradiction": ("verify_disagreement", "check_sources_and_scope"),
}
BASE_TYPES = {"condition", "requirement", "commitment", "contradiction", "incompatible_requirements", "answer", "rejection"}
CONFLICT_TYPES = {"incompatible_requirements", "contradiction"}
HARD_ERRORS = {"missing_source", "unlocatable_source", "missing_dependency", "invalid_evidence", "closure_limit"}


@dataclass(frozen=True)
class PolicyConfig:
    seed_functions_per_type: int = 2
    seed_relations_per_type: int = 2
    edge_inspection_budget: int = 120
    max_closure_nodes: int = 128
    condition_conflict_expansion: bool = True
    # Explicit experimental settings, not utilities or confidence scores.
    reconcile_requirements: int = 8
    verify_disagreement: int = 6
    clarify_condition: int = 5
    verify_binding: int = 3
    confirm_timing: int = 2


def semantic_arrow(edge: Relation):
    if edge.direction == "source_to_target":
        return {"from_ref": edge.source, "to_ref": edge.target, "directed": True}
    if edge.direction == "target_to_source":
        return {"from_ref": edge.target, "to_ref": edge.source, "directed": True}
    return {"endpoints": [edge.source, edge.target], "directed": False}


def execute_diagnostic(view: ControlView, config: PolicyConfig | None = None) -> dict:
    config = config or PolicyConfig()
    if not isinstance(view, ControlView) or view.task.mode != "structural_diagnostic":
        raise ValueError("A validated structural-diagnostic ControlView is required")
    if min(config.edge_inspection_budget, config.max_closure_nodes) < 1:
        raise ValueError("Inspection and closure budgets must be positive")
    nodes = {n.ref: n for n in view.nodes}
    source_functions = defaultdict(list)
    for f in view.functions:
        source_functions[f.source].append(f)
    trace, candidates, inspected, expanded_conditions = [], {}, set(), set()
    rejected = Counter()

    def event(op, **data):
        trace.append({"step": len(trace) + 1, "op": op, **data})

    # Diagnostic sampling is explicit; these are not user goal seeds.
    sampled_functions = []
    sampled_relations = []
    for kind in ("conditional_commitment", "timed_request"):
        available = sorted((f for f in view.functions if f.function_type == kind), key=lambda f: f.sampling_ticket)
        chosen = available[:config.seed_functions_per_type]
        sampled_functions.extend(chosen)
        event("sample_seed_stratum", pattern=kind, eligible=len(available), selected_refs=[f.ref for f in chosen])
    for kind in ("incompatible_requirements", "contradiction"):
        available = sorted((e for e in view.relations if e.relation_type == kind), key=lambda e: e.sampling_ticket)
        chosen = available[:config.seed_relations_per_type]
        sampled_relations.extend(chosen)
        event("sample_seed_stratum", pattern=kind, eligible=len(available), selected_refs=[e.ref for e in chosen])
    seeds = {f.source for f in sampled_functions} | {n for e in sampled_relations for n in (e.source, e.target)}
    event("seed", method="typed_stratified_diagnostic", goal_relevance="unknown", returned_refs=sorted(seeds))

    def expand(refs, types, phase):
        eligible = [e for e in view.relations if e.relation_type in types
                    and {e.source, e.target}.intersection(refs) and e.ref not in inspected]
        eligible.sort(key=lambda e: e.sampling_ticket)
        remaining = max(0, config.edge_inspection_budget - len(inspected))
        chosen = eligible[:remaining]
        inspected.update(e.ref for e in chosen)
        event("expand", phase=phase, from_refs=sorted(refs), relation_types=sorted(types),
              eligible_uninspected=len(eligible), returned_count=len(chosen), budget_omitted=len(eligible) - len(chosen),
              returned_edges=[{"ref": e.ref, "relation_type": e.relation_type,
                               "status": e.status, "resolution_status": e.resolution_status,
                               "semantic_direction": semantic_arrow(e)} for e in chosen])
        return chosen

    def bundle(anchor):
        is_function = isinstance(anchor, Function)
        kind = anchor.function_type if is_function else anchor.relation_type
        if kind not in INTENTS or anchor.ref in candidates:
            return
        focus = {anchor.source} if is_function else {anchor.source, anchor.target}
        members = focus | set(anchor.scope_refs) | set(anchor.evidence_refs)
        reasons, used_functions, condition_refs, used_relations = set(), {}, set(), []
        if anchor.missing_dependency:
            reasons.add("missing_dependency")
        if not anchor.evidence_valid:
            reasons.add("invalid_evidence")
        if not is_function:
            used_relations = [anchor.ref]
            if anchor.status != "reviewed" or anchor.resolution_status != "resolved":
                reasons.add("unresolved_relation")
            if anchor.direction in {"none", "unknown"}:
                reasons.add("unresolved_direction")
        if is_function:
            members.update(anchor.target_refs)
            members.update(anchor.condition_refs)
        closure_rounds = 0
        while True:
            if len(members) > config.max_closure_nodes:
                reasons.add("closure_limit")
                break
            closure_rounds += 1
            before = set(members)
            for ref in before:
                node = nodes.get(ref)
                if node is None:
                    reasons.add("missing_source")
                    continue
                members.update(node.context_refs)
                if node.evidence_state != "locatable":
                    reasons.add("unlocatable_source")
                if node.missing_dependency:
                    reasons.add("missing_dependency")
                for f in source_functions[ref]:
                    used_functions[f.ref] = f
                    members.update(f.target_refs + f.scope_refs + f.condition_refs + f.evidence_refs)
                    if f.condition_binding == "resolved":
                        condition_refs.update(f.condition_refs)
                    if f.condition_binding in {"ambiguous", "missing"}:
                        reasons.add("unresolved_condition")
                    if f.status != "resolved":
                        reasons.add("unresolved_binding")
                    if f.speaker_resolution != "resolved" or f.speaker_ref is None:
                        reasons.add("unresolved_attribution")
                    if f.missing_dependency:
                        reasons.add("missing_dependency")
                    if not f.evidence_valid:
                        reasons.add("invalid_evidence")
            if members == before:
                break
        for ref in focus:
            if ref in nodes and not nodes[ref].attribution_refs:
                reasons.add("missing_focus_attribution")
        original_intent, template = INTENTS[kind]
        status = "blocked" if reasons & HARD_ERRORS else "review_required" if reasons else "ready"
        intent = "verify_binding" if status == "review_required" else original_intent
        if intent == "verify_binding":
            template = "resolve_attribution_or_scope"
        actual_nodes = members & nodes.keys()
        candidate = {"anchor_ref": anchor.ref, "original_intent": original_intent,
                     "intent": intent, "template_id": template, "status": status, "reason_codes": sorted(reasons),
                     "focus_refs": sorted(focus), "context_refs": sorted(members - focus),
                     "source_refs": sorted(members), "function_refs": sorted(used_functions), "relation_refs": used_relations,
                     "condition_refs": sorted(condition_refs), "closure_rounds": closure_rounds,
                     "source_cost": len(members), "character_cost": sum(nodes[r].character_cost for r in actual_nodes),
                     "fragment_count": sum(nodes[r].unit_kind == "fragment" for r in actual_nodes),
                     "priority": getattr(config, intent), "sampling_ticket": anchor.sampling_ticket,
                     "focus_attributions": [{"node_ref": r, "attribution_refs": nodes[r].attribution_refs} for r in sorted(focus) if r in nodes],
                     "role_relevance": "unknown"}
        candidates[anchor.ref] = candidate
        event("assemble_bundle", anchor_ref=anchor.ref, intent=intent, status=status, reason_codes=sorted(reasons),
              source_refs=sorted(members), source_cost=candidate["source_cost"], character_cost=candidate["character_cost"],
              closure_rounds=closure_rounds)

    first_edges = expand(seeds, BASE_TYPES, "seed_neighborhood")
    discovered = seeds | {n for e in first_edges for n in (e.source, e.target)}
    found_functions = [f for f in view.functions if f.source in discovered]
    event("lookup_functions", source_refs=sorted(discovered), function_refs=[f.ref for f in found_functions],
          registered_candidate_functions=sum(f.function_type in INTENTS for f in found_functions))
    for f in found_functions:
        bundle(f)
    for e in first_edges:
        bundle(e)
    frontier = {r for c in candidates.values() for r in c["condition_refs"]}
    if config.condition_conflict_expansion and frontier:
        # One bounded second pass, not recursive global conflict traversal.
        second_edges = expand(frontier, CONFLICT_TYPES, "condition_frontier")
        expanded_conditions = frontier
        for e in second_edges:
            bundle(e)
    selected, used = [], set()
    for c in sorted(candidates.values(), key=lambda c: (-c["priority"], c["sampling_ticket"])):
        proposed = used | set(c["source_refs"])
        char_cost = sum(nodes[r].character_cost for r in proposed if r in nodes)
        if c["status"] == "blocked":
            outcome = "incomplete_evidence"
        elif len(selected) >= view.task.max_plans:
            outcome = "plan_budget"
        elif len(proposed) > view.task.source_budget:
            outcome = "source_budget"
        elif char_cost > view.task.character_budget:
            outcome = "character_budget"
        else:
            outcome = "selected"
            selected.append(c)
            used = proposed
        rejected[outcome] += 1
        event("select", anchor_ref=c["anchor_ref"], intent=c["intent"], outcome=outcome,
              proposed_union_cost=len(proposed), proposed_character_cost=char_cost)

    plans = []
    for c in selected:
        plan = {key: c[key] for key in ("anchor_ref", "intent", "template_id", "focus_refs", "context_refs",
                                       "function_refs", "relation_refs", "focus_attributions", "reason_codes")}
        plan.update(rule_ids=["R01", "R02", "R03", "R04", "R05", "R06"],
                    epistemic_mode="source_attributed_check", mode="structural_diagnostic",
                    role_relevance="unknown", actor_identity="not_normalized", readability_status="not_checked")
        plans.append(plan)
        event("emit", anchor_ref=c["anchor_ref"], intent=c["intent"], template_id=c["template_id"])
    event("stop", reason="bounded_diagnostic_complete", edge_budget_used=len(inspected),
          source_budget_used=len(used), selected_plans=len(plans))
    costs = [c["source_cost"] for c in candidates.values()]
    return {"schema_version": "graph-skill-run-1", "skill_version": "0.2" if config.condition_conflict_expansion else "0.1",
            "mode": "structural_diagnostic", "policy_config": asdict(config), "task": view.task.model_dump(),
            "trace": trace, "candidates": list(candidates.values()), "selected_bundles": selected, "plans": plans,
            "metrics": {"seed_nodes": len(seeds), "inspected_edges": len(inspected), "candidates": len(candidates),
                        "candidate_status": dict(Counter(c["status"] for c in candidates.values())),
                        "candidate_intents": dict(Counter(c["intent"] for c in candidates.values())),
                        "selection_outcomes": dict(rejected), "displayed_source_units": len(used),
                        "displayed_characters": sum(nodes[r].character_cost for r in used), "selected_plans": len(plans),
                        "displayed_unit_kinds": dict(Counter(nodes[r].unit_kind for r in used)),
                        "bundle_size_min": min(costs, default=0), "bundle_size_median": median(costs) if costs else 0,
                        "bundle_size_max": max(costs, default=0), "condition_frontier_nodes": len(frontier),
                        "condition_frontier_submitted": len(expanded_conditions),
                        "task_coverage_measured": False, "utility_measured": False}}


def optimizer_feedback(result: dict) -> dict:
    """Separate whitelist boundary; never export the instance-level execution trace."""
    metrics = result["metrics"]
    failures = Counter(code for c in result["candidates"] for code in c["reason_codes"])
    return {"schema_version": "graph-policy-feedback-1", "mode": "structural_diagnostic",
            "candidate_count": metrics["candidates"], "selected_plan_count": metrics["selected_plans"],
            "displayed_source_units": metrics["displayed_source_units"], "inspected_edges": metrics["inspected_edges"],
            "task_coverage": None, "utility": None,
            "rule_diagnostics": [{"rule_id": "R02", "failure_counts": dict(failures)},
                                 {"rule_id": "R04", "condition_frontier_nodes": metrics["condition_frontier_nodes"],
                                  "condition_frontier_submitted": metrics["condition_frontier_submitted"]},
                                 {"rule_id": "R05", "outcomes": metrics["selection_outcomes"]}]}


LocalRef = Annotated[str, Field(pattern=r"^[BSDTU][0-9]{6,}$")]
Count = Annotated[int, Field(ge=0)]
UnitScore = Annotated[float, Field(ge=0, le=1)]


class SelectionBudgets(Strict):
    maxCards: Count
    maxSources: Count
    maxBriefBytes: Annotated[int, Field(ge=2)]
    maxExpansions: Count


class SelectionNeighbor(Strict):
    id: LocalRef
    direction: Literal["forward", "backward", "both"]


class SelectionBundle(Strict):
    id: LocalRef
    sourceIds: list[LocalRef]
    documentIds: list[LocalRef]
    startDocument: LocalRef | None
    endDocument: LocalRef | None
    topicIds: Annotated[list[LocalRef], Field(min_length=1)]
    neighbors: list[SelectionNeighbor]
    hotspot: UnitScore
    action: UnitScore
    uncertainty: UnitScore
    documentHops: Count
    forwardDistance: Count | None
    backwardDistance: Count | None
    textBytes: Count
    blockedReasons: list[Literal["snapshot_mismatch", "missing_anchor", "invalid_anchor",
                                 "missing_condition_closure", "blocked_bundle", "unresolved_binding",
                                 "missing_sources", "missing_card"]]


class SubgraphControlView(Strict):
    schemaVersion: Literal["subgraph-control-1"]
    snapshotId: str
    familyId: str
    asOfTurn: Count
    budgets: SelectionBudgets
    bundles: list[SelectionBundle]
    seedIds: list[LocalRef]


def _selection_utility(rows, budgets, coefficients):
    hotspot, action, sources, documents = {}, {}, set(), set()
    repeats, uncertainty, hops, text_bytes, previous_document = 0, 0, 0, 2, None
    for row in rows:
        sources.update(row.sourceIds)
        documents.update(row.documentIds)
        text_bytes += row.textBytes + (text_bytes > 2)
        repeats += all(topic in hotspot for topic in row.topicIds)
        for topic in row.topicIds:
            hotspot[topic] = max(hotspot.get(topic, 0), row.hotspot / len(row.topicIds))
            action[topic] = max(action.get(topic, 0), row.action / len(row.topicIds))
        uncertainty += row.uncertainty
        hops += row.documentHops + (previous_document is not None and row.startDocument != previous_document)
        previous_document = row.endDocument
    cards = max(1, budgets.maxCards)
    salience, closure = sum(hotspot.values()) / cards, sum(action.values()) / cards
    overhead = (repeats / cards + uncertainty / cards + min(1, hops / max(1, budgets.maxSources))
                + (text_bytes - 2) / max(1, budgets.maxBriefBytes - 2)) / 4
    alpha, beta, gamma = coefficients
    return {"hotspotSalience": salience, "actionClosure": closure, "cognitiveOverhead": overhead,
            "scalar": alpha * salience + beta * closure - gamma * overhead,
            "costs": {"cards": len(rows), "sources": len(sources), "documents": len(documents),
                      "textBytes": text_bytes},
            "overhead": {"repeatedTopics": repeats, "uncertainty": uncertainty, "documentHops": hops}}


def execute_subgraph_selection(view: SubgraphControlView, *, plan="B", weights=None,
                               priorities=None, alpha=1.0, beta=1.0, gamma=1.0) -> dict:
    """Execute a deterministic policy on a serialized, already verified structural view."""
    if not isinstance(view, SubgraphControlView) or plan not in {"A", "B", "C"}:
        raise ValueError("A validated subgraph control view and a known plan are required")
    coefficients = alpha, beta, gamma
    if any(not isfinite(value) or value < 0 for value in coefficients):
        raise ValueError("Utility coefficients must be finite and nonnegative")
    rows = {row.id: row for row in view.bundles}
    if len(rows) != len(view.bundles) or any(edge.id not in rows for row in view.bundles for edge in row.neighbors):
        raise ValueError("Subgraph rows must be unique and all neighbors must exist")
    admitted = {row.id for row in view.bundles if not row.blockedReasons and row.sourceIds and row.documentIds and row.textBytes >= 2}
    if plan == "C":
        if priorities is None or any(key not in admitted or not isfinite(value) or not 0 <= value <= 1
                                     for key, value in priorities.items()):
            raise ValueError("Plan C requires bounded priorities for admitted alias rows")
    else:
        priorities = {}
    if weights is None:
        weights = [0, -.12, 0, alpha, beta, -gamma, .3, 0, 0, .15, 0]
    if len(weights) != 11 or any(not isfinite(weight) for weight in weights):
        raise ValueError("Invalid linear weight vector")
    budgets = view.budgets
    discovered = dict.fromkeys(ref for ref in view.seedIds if ref in admitted)
    explored, selected, trace = set(), {}, []
    score = _selection_utility([], budgets, coefficients)

    def neighbors(ref):
        return list(dict.fromkeys(edge.id for edge in rows[ref].neighbors if edge.id in admitted and edge.id not in discovered))

    def expand(ref, revealed):
        explored.add(ref)
        discovered.update(dict.fromkeys(revealed))
        trace.append({"action": "EXPAND", "bundleId": ref, "revealed": revealed})

    def choose(ref, next_score):
        selected[ref] = rows[ref]
        trace.append({"action": "SELECT", "bundleId": ref, "costs": next_score["costs"]})
        return next_score

    def feasible(ref):
        proposed = _selection_utility([*selected.values(), rows[ref]], budgets, coefficients)
        costs = proposed["costs"]
        if costs["cards"] <= budgets.maxCards and costs["sources"] <= budgets.maxSources and costs["textBytes"] <= budgets.maxBriefBytes:
            return proposed
        return None

    def result(reason):
        trace.append({"action": "STOP", "reason": reason})
        return {"snapshotId": view.snapshotId, "familyId": view.familyId, "asOfTurn": view.asOfTurn,
                "plan": plan, "bundleIds": list(selected), "trace": trace, "stopReason": reason, "utility": score}

    if plan in {"B", "C"}:
        while len(explored) < budgets.maxExpansions:
            ref = next((ref for ref in discovered if ref not in explored and neighbors(ref)), None)
            if ref is None:
                break
            expand(ref, neighbors(ref))
        while True:
            choices = [(ref, proposed, proposed["scalar"] - score["scalar"])
                       for ref in discovered if ref not in selected and (proposed := feasible(ref)) is not None]
            best = min((choice for choice in choices if choice[2] > 1e-12), key=lambda item: (
                -item[2] * (1 + priorities.get(item[0], 0)), item[1]["costs"]["sources"],
                item[1]["costs"]["textBytes"], item[0]), default=None)
            if best is None:
                return result("nonpositive_marginal_utility" if choices else "no_feasible_bundle")
            score = choose(best[0], best[1])

    def logit(features):
        return sum(weight * feature for weight, feature in zip(weights, features))

    while True:
        remaining = max(0, (budgets.maxCards - len(selected)) / max(1, budgets.maxCards))
        actions = [(logit([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, remaining]), "STOP", None, None)]
        for ref in sorted(discovered):
            row = rows[ref]
            forward = 0 if row.forwardDistance is None else 1 / (1 + row.forwardDistance)
            backward = 0 if row.backwardDistance is None else 1 / (1 + row.backwardDistance)
            next_score = feasible(ref) if ref not in selected else None
            if next_score is not None:
                delta = [next_score[key] - score[key] for key in ("hotspotSalience", "actionClosure", "cognitiveOverhead")]
                actions.append((logit([1, 0, 0, *delta, 0, forward, backward, 0, remaining]), "SELECT", ref, next_score))
            if remaining > 0 and len(explored) < budgets.maxExpansions and ref not in explored:
                revealed = neighbors(ref)
                if revealed:
                    actions.append((logit([0, 1, 0, 0, 0, 0, row.hotspot, forward, backward,
                                           min(1, len(revealed) / 5), remaining]), "EXPAND", ref, revealed))
        _, action, ref, info = max(actions, key=lambda option: option[0])
        if action == "STOP":
            return result("policy_stop" if len(actions) > 1 else "no_feasible_action")
        if action == "EXPAND":
            expand(ref, info)
        else:
            score = choose(ref, info)
