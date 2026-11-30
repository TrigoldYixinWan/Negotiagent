from copy import deepcopy

import pytest

from semgraph.functional_counterfactual import (
    FunctionalExperimentConfig, apply_source_patches, build_functional_worlds,
    measure_functional_worlds, semantic_task,
)


def prepared():
    ss = [{"id": "s0", "type": "sentence", "text": "Do you accept Friday delivery?", "start": 0},
          {"id": "s1", "type": "sentence", "text": "Yes.", "start": 40}]
    layer = {"records": [{"function_id": "accept", "source": {"sentence_id": "s1"},
                           "target_bindings": [{"sentence_id": "s0"}]}]}
    recipe = {"recipe_id": "r", "function_ids": ["accept"], "sentence_ids": ["s0", "s1"],
              "probe": {"question": "Does B accept Friday delivery?", "support_rule": "Friday and an acceptance.",
                        "refutation_rule": "Explicit refusal.", "limits": "Synthetic contract fixture.", "target_kind": "acceptance"},
              "edit_contract": "Change only date and acceptance.",
              "factors": [{"factor_id": "date", "on_edits": [], "off_edits": [{"sentence_id": "s0", "old_text": "Friday", "new_text": "Monday"}]},
                          {"factor_id": "act", "on_edits": [], "off_edits": [{"sentence_id": "s1", "old_text": "Yes.", "new_text": "I understand the offer."}]}],
              "diagnostics": [{"variant_id": "unbound", "edits": [{"sentence_id": "s0", "old_text": ss[0]["text"], "new_text": "", "operation": "hide"}]}]}
    return build_functional_worlds({"nodes": ss}, layer, [recipe], FunctionalExperimentConfig(recipes_path="fixture"))


def reviews(plan):
    semantic = []; validity = []
    for w in plan["worlds"]:
        value = 1 if w["variant_id"] == "11" else 0
        semantic.append({"world_id": w["world_id"], "reviewed_text": w["text"], "support": value, "refutation": 0,
                         "evidence": [{"channel": "support", "sentence_id": "s1", "quote": "Yes."}] if value else [],
                         "reviewer": "fixture", "independence": "not_applicable", "rationale": "Explicit fixture labels."})
        validity.append({"world_id": w["world_id"], "reviewed_text": w["text"], "reviewed_original_text": w["original_text"],
                         "reviewed_edit_contract": w["edit_contract"], "edit_valid": None if w["variant_id"] == "unbound" else True,
                         "reviewer": "fixture_edit", "independence": "not_applicable", "rationale": "Fixture validity."})
    return semantic, validity


def test_mixed_content_function_effects_and_no_invented_background():
    plan = prepared(); s, v = reviews(plan); measured = measure_functional_worlds(plan, s, v)
    joint = next(e for e in measured["effects"] if len(e["members"]) == 2 and e["channel"] == "support")
    assert joint["raw_effect"] == 1
    assert joint["residual_effect"] is None and joint["background_effect"] is None
    assert joint["operation"] == "typed_source_span_replacement"
    assert measured["summary"]["edit_valid"] == 4
    assert measured["summary"]["edit_unresolved"] == 1
    assert measured["summary"]["original_versions"] == 1
    assert measured["summary"]["edited_versions"] == 4
    assert measured["summary"]["edited_valid"] == 3
    unbound = next(w for w in measured["worlds"] if w["variant_id"] == "unbound")
    assert unbound["dangling_source_bindings"] and unbound["review"]["support"] is None


def test_invalid_corner_propagates_unknown_instead_of_zero():
    plan = prepared(); s, v = reviews(plan); v[0]["edit_valid"] = False
    measured = measure_functional_worlds(plan, s, v)
    joint = next(e for e in measured["effects"] if len(e["members"]) == 2 and e["channel"] == "support")
    assert joint["raw_effect"] is None
    assert measured["worlds"][0]["review"]["support"] is None


@pytest.mark.parametrize("which", ["semantic_text", "original_text", "edit_contract", "hidden_evidence", "boolean_score", "duplicate"])
def test_stale_or_unsupported_reviews_rejected(which):
    plan = prepared(); s, v = reviews(plan)
    if which == "semantic_text": s[0]["reviewed_text"] = "old"
    elif which == "original_text": v[0]["reviewed_original_text"] = "old"
    elif which == "edit_contract": v[0]["reviewed_edit_contract"] = "old"
    elif which == "hidden_evidence": s[0].update(support=1, evidence=[{"channel": "support", "sentence_id": "missing", "quote": "Yes."}])
    elif which == "boolean_score": s[0]["support"] = True
    else: s.append(deepcopy(s[0]))
    with pytest.raises(ValueError): measure_functional_worlds(plan, s, v)


def test_overlapping_patch_factors_and_unchanged_patches_rejected():
    ss = [{"id": "s", "text": "If needed, I will help.", "start": 0}]
    with pytest.raises(ValueError):
        apply_source_patches(ss, [{"sentence_id": "s", "old_text": "If needed", "new_text": "Always"},
                                  {"sentence_id": "s", "old_text": "needed", "new_text": "requested"}])
    with pytest.raises(ValueError): apply_source_patches(ss, [{"sentence_id": "s", "old_text": "needed", "new_text": "needed"}])
    result, _ = apply_source_patches(ss, [{"sentence_id": "s", "old_text": "help", "new_text": "assist"}])
    assert result[0]["text"] == "If needed, I will assist."
    assert ss[0]["text"] == "If needed, I will help."


def test_semantic_judge_does_not_receive_original_graph_or_expected_treatment():
    payload = semantic_task(prepared()["worlds"][0])
    assert set(payload) == {"world_id", "text", "probe"}
    assert "Friday" in payload["probe"]["question"]  # A fixed target, not the current world's date.


def test_actual_conflicting_evidence_can_support_both_channels():
    plan = prepared(); s, v = reviews(plan)
    # Arithmetic contract: both labels cite current source evidence. This does
    # not claim that this synthetic utterance naturally expresses a conflict.
    s[-2].update(support=1, refutation=1, evidence=[{"channel": c, "sentence_id": "s1", "quote": "Yes."} for c in ("support", "refutation")])
    m = measure_functional_worlds(plan, s, v)
    assert m["summary"]["both_supported_and_refuted"] == 1


def test_document_provenance_is_citable_in_every_corner():
    # Reuse a prepared recipe while adding a real input document identity.
    from semgraph.functional_counterfactual import apply_source_patches
    ss=[{"id":"s","type":"sentence","doc_id":"d","text":"I agree.","start":0}]
    h={"nodes":[{"id":"d","type":"document","filename":"Message from Director.docx"},*ss]}
    layer={"records":[{"function_id":"f","source":{"sentence_id":"s"},"target_bindings":[{"sentence_id":"s"}]}]}
    recipe={"recipe_id":"r","function_ids":["f"],"sentence_ids":["s"],"probe":{k:k for k in ("question","support_rule","refutation_rule","limits","target_kind")},
            "edit_contract":"Only change the function.","factors":[{"factor_id":"a","on_edits":[],"off_edits":[{"sentence_id":"s","old_text":"I agree.","new_text":"I understand."}]}]}
    p=build_functional_worlds(h,layer,[recipe],FunctionalExperimentConfig(recipes_path="fixture",effect_contexts=["empty","full"]))
    assert len(p["families"])==1  # identical empty/full context deduplicated
    for w in p["worlds"]:
        assert "Message from Director.docx" in semantic_task(w)["text"]
        assert w["current_evidence"][0]["sentence_id"]=="document:d"


def test_external_completion_accounting_uses_review_execution():
    p=prepared();s,v=reviews(p)
    s[0]["execution"]="external_api";v[0]["execution"]="external_api"
    m=measure_functional_worlds(p,s,v)
    assert m["summary"]["external_model_completions"]==2
