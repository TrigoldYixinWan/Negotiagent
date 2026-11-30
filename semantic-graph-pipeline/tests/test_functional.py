from copy import deepcopy

import pytest

from semgraph.functional import (FunctionalConfig, build_functional_layer,
                                prepare_functional_tasks, scope_functional_annotations)
from semgraph.purification import get_annotations, purify_sentences


def hierarchy():
    texts = ["If food is withheld, I promise not to cooperate.", "Will you accept offer O1?", "Yes.", "Yeah."]
    nodes = [{"id": "corpus", "type": "corpus", "parent_id": None},
             {"id": "d1", "doc_id": "d1", "type": "document", "parent_id": "corpus", "filename": "Negotiation.docx"},
             {"id": "d1:p1", "type": "paragraph", "parent_id": "d1", "doc_id": "d1", "text": " ".join(texts)}]
    for i, text in enumerate(texts):
        nodes.append({"id": f"s{i}", "type": "sentence", "doc_id": "d1", "parent_id": "d1:p1", "text": text, "start": i*100})
    return {"nodes": nodes}


def review():
    r = {"function_id": "f1", "function_type": "conditional_commitment", "source": {"sentence_id": "s0", "quote": "I promise not to cooperate"},
         "speaker": "Guard", "status": "resolved", "target_bindings": [{"sentence_id": "s0", "quote": "not to cooperate", "relation": "commits_conditionally"}],
         "scope_sentence_ids": ["s0"], "condition_spans": [{"sentence_id": "s0", "quote": "If food is withheld"}],
         "rationale": "Explicit conditional commitment.", "reviewer": "fixture", "independence": "not_applicable"}
    return {"records": [r], "reviewed_sentence_ids": [f"s{i}" for i in range(4)]}


def test_scopes_and_targets_ground_exact_offsets_without_mutation():
    h, r = hierarchy(), review(); original = deepcopy(r)
    layer = build_functional_layer(h, FunctionalConfig(require_complete_review=True), r)
    assert r == original
    assert layer["protected_sentence_ids"] == ["s0"]
    assert layer["records"][0]["condition_spans"][0]["paragraph_start"] == 0
    assert layer["edges"][0]["target_span"]["quote"] == "not to cooperate"


@pytest.mark.parametrize("change", ["bad_quote", "outside_scope", "missing_condition", "unknown_type", "coverage", "unresolved_edge", "stale_snapshot"])
def test_reject_invalid_or_stale_bindings(change):
    r = review(); f = r["records"][0]
    if change == "bad_quote": f["source"]["quote"] = "I already delivered."
    elif change == "outside_scope": f["target_bindings"][0] = {"sentence_id": "s1", "quote": "offer O1", "relation": "commits"}
    elif change == "missing_condition": f["condition_spans"] = []
    elif change == "unknown_type": f["function_type"] = "truth"
    elif change == "coverage": r["reviewed_sentence_ids"] = []
    elif change == "unresolved_edge": f["status"] = "unresolved"
    else: r["source_sentences"] = {"s0": "Outdated source"}
    with pytest.raises(ValueError): build_functional_layer(hierarchy(), FunctionalConfig(), r)


def test_unresolved_feedback_has_candidates_and_no_asserted_edge():
    r = review(); f = r["records"][0]
    f.update(function_type="feedback", status="unresolved", target_bindings=[], source={"sentence_id": "s3", "quote": "Yeah."}, scope_sentence_ids=["s1", "s2", "s3"], condition_spans=[],
             binding_candidates=[{"sentence_id": "s1", "quote": "offer O1", "relation": "possible_feedback"}, {"sentence_id": "s2", "quote": "Yes.", "relation": "possible_feedback"}])
    layer = build_functional_layer(hierarchy(), FunctionalConfig(), r)
    assert layer["edges"] == [] and layer["protected_sentence_ids"] == []
    assert layer["records"][0]["measurement_eligibility"] == "unresolved_binding"


def test_multifunction_multitarget_is_not_collapsed_to_one_parent():
    r = review(); f = r["records"][0]
    f.update(function_type="positive_answer", source={"sentence_id": "s2", "quote": "Yes."}, scope_sentence_ids=["s1", "s2"], condition_spans=[],
             target_bindings=[{"sentence_id": "s1", "quote": "offer O1", "relation": "answers"}])
    g = deepcopy(f); g.update(function_id="f2", function_type="acceptance")
    g["target_bindings"][0]["relation"] = "accepts"
    r["records"].append(g)
    layer = build_functional_layer(hierarchy(), FunctionalConfig(), r)
    assert len(layer["records"]) == len(layer["edges"]) == 2


def test_every_source_enters_review_queue_even_when_later_folded():
    tasks = prepare_functional_tasks(hierarchy(), FunctionalConfig(document_context_chars=500))
    assert {sid for t in tasks for sid in t["sentence_ids"]} == {f"s{i}" for i in range(4)}
    assert all("package_documents" in t and "document_context_truncated" in t for t in tasks)


def test_function_protection_overrides_a_reviewed_demoting_route():
    h = hierarchy(); layer = build_functional_layer(h, FunctionalConfig(), review())
    routing = {"decisions": [{"sentence_id": "s0", "route": "annotation", "category": "ordinary", "reason": "Synthetic bad demotion"}]}
    pure = purify_sentences(h, {"enabled": True, "protected_sentence_ids": layer["protected_sentence_ids"]}, {}, routing)
    assert "s0" in pure["active_sentence_ids"]


def test_scoped_source_qualification_does_not_spread_to_unrelated_claims():
    h = hierarchy(); r = review(); f = r["records"][0]
    f.update(function_type="source_qualification", source={"sentence_id": "s3", "quote": "Yeah."}, condition_spans=[], scope_sentence_ids=["s1", "s3"],
             target_bindings=[{"sentence_id": "s1", "quote": "offer O1", "relation": "qualifies_source"}])
    layer = build_functional_layer(h, FunctionalConfig(), r)
    pure = purify_sentences(h, {"enabled": True}, {}, {"decisions": [{"sentence_id": "s3", "route": "annotation", "category": "source", "reason": "Fixture", "mandatory_context": True,"anchor_keywords":["mayor"]}]})
    scoped = scope_functional_annotations(pure, layer, FunctionalConfig())
    assert get_annotations(scoped, anchor_ids=["s0"]) == []
    assert len(get_annotations(scoped, anchor_ids=["s1"])) == 1
    assert scoped["annotations"][0]["scope"]["application"] == "functional_scope"
    assert len(get_annotations(scoped,keywords=["mayor"]))==1
    assert get_annotations(scoped,anchor_ids=["s0"],keywords=["mayor"])==[]
