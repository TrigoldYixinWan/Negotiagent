"""Boundary and behavioral checks using invented source text only."""
import copy
import json
import random
import re

import pytest
from pydantic import ValidationError

from semgraph.control_view import ControlView, project_graph
from semgraph.graph_policy import PolicyConfig, execute_diagnostic, optimizer_feedback, semantic_arrow


def raw_fixture():
    texts = ["🔒 PRIVATE_CANARY request.", "PRIVATE_CANARY promise.", "PRIVATE_CANARY condition.",
             "PRIVATE_CANARY prohibition.", "PRIVATE_CANARY timed request."]
    sentences, paragraphs = [], []
    for index, text in enumerate(texts, 1):
        sid, pid = f"raw-s{index}", f"raw-p{index}"
        doc = "raw-d2" if index == 4 else "raw-d1"
        paragraphs.append({"id": pid, "doc_id": doc, "type": "paragraph", "text": text})
        sentences.append({"id": sid, "doc_id": doc, "parent_id": pid, "text": text,
                          "start": 0, "end": len(text), "unit_kind": "sentence", "keywords": [{"term": "PRIVATE_CANARY"}],
                          "propositions": [{"speaker": "PRIVATE_CANARY actor", "text": "PRIVATE_CANARY interpretation", "conditions": [], "evidence": []}]})
    def span(i):
        return {"sentence_id": f"raw-s{i}", "start": 0, "end": len(texts[i-1]), "quote": texts[i-1],
                "paragraph_start": 0, "paragraph_end": len(texts[i-1])}
    functions = []
    for index, kind, targets, scope, conditions in (
        (1, "request", [1], [1], []), (2, "conditional_commitment", [1], [1,2,3], [texts[2]]),
        (3, "condition", [2], [2,3], []), (4, "prohibition", [4], [4], []),
        (5, "timed_request", [1], [1,5], [])):
        functions.append({"function_id": f"raw-f{index}", "function_type": kind, "source_sentence_id": f"raw-s{index}",
                          "source_quote": texts[index-1], "target_sentence_ids": [f"raw-s{x}" for x in targets],
                          "scope_sentence_ids": [f"raw-s{x}" for x in scope], "condition_quotes": conditions,
                          "status": "resolved", "speaker": "PRIVATE_CANARY actor", "speaker_resolution": "resolved",
                          "speaker_evidence": [span(index)]})
    edges = []
    for index, source, target, kind, direction, scope in (
        (1,1,2,"commitment","target_to_source",[1,2,3]),
        (2,2,3,"condition","target_to_source",[2,3]),
        (3,3,4,"incompatible_requirements","symmetric",[3,4]),
        (4,1,5,"requirement","target_to_source",[1,5])):
        edges.append({"edge_id": f"raw-e{index}", "source": f"raw-s{source}", "target": f"raw-s{target}",
                      "relation_type": kind, "direction": direction, "status": "reviewed", "resolution_status": "resolved",
                      "scope_sentence_ids": [f"raw-s{x}" for x in scope], "evidence": [span(source),span(target)],
                      "assertor": "PRIVATE_CANARY assertion", "rationale": "PRIVATE_CANARY reason"})
    return {"schema_version": "graded-1", "metadata": {"title": "PRIVATE_CANARY metadata"},
            "hierarchy": {"nodes": paragraphs}, "sentences": sentences, "functions": functions,
            "semantic_edges": edges, "counterfactuals": [],
            "coverage": {tier: {"universe": 10, "reviewed": 4, "unmatched": 6} for tier in ("paragraph", "document", "corpus")}}


def projected():
    return project_graph(raw_fixture(), source_budget=4, max_plans=2)


def test_whitelist_removes_content_and_preserves_separate_attributions():
    projection = projected()
    serialized = projection.view.model_dump_json()
    assert "PRIVATE_CANARY" not in serialized
    assert "raw-" not in serialized
    assert len({f.speaker_ref for f in projection.view.functions}) == 5  # No actor identity merging by name.
    assert all(a.role == "unknown" for a in projection.view.attributions)
    assert projection.view.task.role_authorized is False
    assert projection.view.coverage.assessed_pairs_exhaustive is False
    poisoned = projection.view.model_dump()
    poisoned["nodes"][0]["text"] = "PRIVATE_CANARY"
    with pytest.raises(ValidationError):
        ControlView.model_validate(poisoned)


def test_unknown_enum_is_not_a_text_channel():
    graph = raw_fixture()
    graph["functions"][0]["function_type"] = "PRIVATE_CANARY"
    graph["semantic_edges"][0]["relation_type"] = "PRIVATE_CANARY"
    view = project_graph(graph).view
    assert view.functions[0].function_type == "unknown"
    assert view.relations[0].relation_type == "unknown"
    assert "PRIVATE_CANARY" not in view.model_dump_json()


def test_unicode_source_offsets_and_invalid_span_detection():
    graph = raw_fixture()
    assert project_graph(graph).audit["invalid_source_locations"] == 0
    graph["semantic_edges"][0]["evidence"][0]["end"] += 1  # UTF-16 confusion must fail.
    assert project_graph(graph).audit["invalid_relation_evidence"] == 1
    graph["sentences"][0]["start"] = 1
    assert project_graph(graph).audit["invalid_source_locations"] == 1


@pytest.mark.parametrize("replacement,state", [("absent marker", "missing"), ("PRIVATE_CANARY", "ambiguous")])
def test_condition_resolution_never_guesses(replacement, state):
    graph = raw_fixture()
    graph["functions"][1]["condition_quotes"] = [replacement]
    projection = project_graph(graph, max_plans=5)
    function = projection.view.functions[1]
    assert function.condition_binding == state
    result = execute_diagnostic(projection.view)
    candidate = next(c for c in result["candidates"] if c["anchor_ref"] == function.ref)
    assert candidate["intent"] == "verify_binding"
    assert "unresolved_condition" in candidate["reason_codes"]


def test_filtered_required_context_does_not_become_complete():
    graph = raw_fixture()
    edge = graph["semantic_edges"][0]
    edge["relation_type"] = "incompatible_requirements"
    edge["scope_sentence_ids"].append("raw-s4")
    projection = project_graph(graph, allowed_doc_ids={"raw-d1"})
    assert len(projection.view.nodes) == 4
    assert projection.view.relations[0].missing_dependency is True
    result = execute_diagnostic(projection.view)
    anchor = projection.view.relations[0].ref
    candidate = next(c for c in result["candidates"] if c["anchor_ref"] == anchor)
    assert candidate["status"] == "blocked"
    assert all(p["anchor_ref"] != anchor for p in result["plans"])
    assert "raw-s4" not in projection.view.model_dump_json()


def test_direction_and_union_budget_and_feedback_boundary():
    view = projected().view
    assert semantic_arrow(view.relations[0])["from_ref"] == view.relations[0].target
    assert semantic_arrow(view.relations[2])["directed"] is False
    result = execute_diagnostic(view)
    union = {r for b in result["selected_bundles"] for r in b["source_refs"]}
    assert len(union) == result["metrics"]["displayed_source_units"] <= 4
    assert sum(n.character_cost for n in view.nodes if n.ref in union) == result["metrics"]["displayed_characters"]
    feedback = json.dumps(optimizer_feedback(result))
    assert "PRIVATE_CANARY" not in feedback
    assert not re.search(r"[NDFAE][0-9a-f]{12}", feedback)
    assert optimizer_feedback(result)["task_coverage"] is None


def test_budget_caps_and_incomplete_closure():
    view = projected().view
    result = execute_diagnostic(view, PolicyConfig(edge_inspection_budget=1, max_closure_nodes=1))
    assert result["metrics"]["inspected_edges"] <= 1
    assert all(c["status"] == "blocked" for c in result["candidates"])
    assert not result["plans"]


def test_no_source_mutation_and_no_raw_graph_controller_entry():
    graph = raw_fixture()
    before = copy.deepcopy(graph)
    project_graph(graph)
    assert graph == before
    with pytest.raises(ValueError):
        execute_diagnostic(graph)


def test_unresolved_speaker_generates_verification_not_false_attribution():
    graph = raw_fixture()
    graph["functions"][1].update(speaker_resolution="unresolved", speaker="unknown")
    projection = project_graph(graph)
    function = projection.view.functions[1]
    assert function.speaker_ref is None
    result = execute_diagnostic(projection.view)
    candidate = next(c for c in result["candidates"] if c["anchor_ref"] == function.ref)
    assert candidate["intent"] == "verify_binding"
    assert "unresolved_attribution" in candidate["reason_codes"]


def test_counterfactual_inventory_does_not_turn_unknown_into_zero_effect():
    graph = raw_fixture()
    graph["counterfactuals"] = [
        {"status":"validated", "edit_valid": True, "binding_ok": True, "scope_ok": True,
         "original_support": 1, "original_refutation": 1, "edited_support": 0, "edited_refutation": 0,
         "probe": "PRIVATE_CANARY"},
        {"status":"unresolved", "original_support": None, "edited_support": None, "new_text": "PRIVATE_CANARY"},
        {"status":"validated", "edit_valid": True, "binding_ok": True, "scope_ok": True,
         "original_support": True, "original_refutation": 0, "edited_support": 0, "edited_refutation": 0},
    ]
    view = project_graph(graph).view
    assert view.counterfactual_inventory.validated == 2
    assert view.counterfactual_inventory.validated_channel_checks_passed == 1
    assert view.counterfactual_inventory.unresolved == 1
    assert view.counterfactual_inventory.planning_enabled is False
    assert "PRIVATE_CANARY" not in view.model_dump_json()


def test_alias_and_collection_permutation_do_not_change_saved_lottery_decision():
    view = projected().view
    baseline = execute_diagnostic(view)
    def signature(result, reverse=None):
        reverse = reverse or {}
        return sorted((p["intent"], tuple(sorted(reverse.get(r,r) for r in p["focus_refs"] + p["context_refs"]))) for p in result["plans"])
    rng = random.Random(37)
    for _ in range(10):
        refs = list({row.ref for group in (view.nodes, view.functions, view.relations, view.attributions) for row in group}
                    | {n.doc_ref for n in view.nodes})
        rng.shuffle(refs)
        mapping = {ref: ref[0] + f"{i:012x}" for i,ref in enumerate(refs)}
        def remap(value):
            if isinstance(value, dict):
                return {key: remap(child) for key,child in value.items()}
            if isinstance(value, list):
                children = [remap(child) for child in value]
                rng.shuffle(children)
                return children
            return mapping.get(value,value) if isinstance(value,str) else value
        changed = ControlView.model_validate(remap(view.model_dump()))
        assert signature(execute_diagnostic(changed), {v:k for k,v in mapping.items()}) == signature(baseline)
