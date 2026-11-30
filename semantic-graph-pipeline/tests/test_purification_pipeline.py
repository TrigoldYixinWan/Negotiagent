"""Cross-module hidden-layer isolation, not semantic importance accuracy."""
from copy import deepcopy
import json

import pytest

from semgraph.exploration import BudgetExplorer, CandidateSpace, pair_key
from semgraph.hierarchical_config import Purification, Topics
from semgraph.hierarchical_pipeline import relation_tasks
from semgraph.hierarchy import build_hierarchy
from semgraph.purification import get_annotations, purify_sentences
from semgraph.topic_index import fit_topic_index, retrieve


@pytest.fixture
def routed_corpus():
    hierarchy = build_hierarchy([
        {"doc_id": "d1", "filename": "Negotiation letter", "paragraphs": [
            {"paragraph_id": "p0", "text": ""},
            {"paragraph_id": "p1", "text": "This forwarded statement is unverified."},
            {"paragraph_id": "p2", "text": "FWB prohibits food compensation. Pleasantryquartz pleasantryquartz. Guards require food."},
            {"paragraph_id": "p3", "text": "Politeglitter salutation."}]},
        {"doc_id": "d2", "filename": "Worker letter", "paragraphs": [
            {"paragraph_id": "p1", "text": "Workers require cash compensation."},
            {"paragraph_id": "p2", "text": "Independentorchid source is unverified."}]}])
    originals = {s["id"]: s for s in hierarchy["nodes"] if s["type"] == "sentence"}
    profile = {"ordinary_patterns": [{"id": "courtesy", "pattern": "pleasantryquartz|politeglitter",
                                       "category": "social", "keywords": ["courtesy context"]}],
               "protected_pattern": r"\b(prohibits|require)\b"}
    decisions = [{"sentence_id": sid, "sentence_text": originals[sid]["text"], "route": "annotation",
                  "category": "source_warning", "reason": "Retain source uncertainty as mandatory metadata.",
                  "anchor_keywords": ["source uncertainty"], "mandatory_context": True}
                 for sid in ("d1:p1:s001", "d2:p2:s001")]
    purity = purify_sentences(hierarchy, Purification(enabled=True, attach_limit=2), profile,
                              {"decisions": decisions})
    topics = fit_topic_index(hierarchy, Topics(count=2, iterations=3), seed=19, purification=purity)
    return hierarchy, purity, topics


def test_hidden_distinctive_vocabulary_excluded_from_topic_fit_and_default_index(routed_corpus):
    _, purity, topics = routed_corpus
    hidden_only = {"pleasantryquartz", "politeglitter", "independentorchid", "unverified", "forwarded"}
    topic_terms = {term for topic in topics["topics"] for term in topic["keywords"]}
    assert not hidden_only & topic_terms
    assert not hidden_only & topics["inverted_index"].keys()
    assert "d1:p1" not in topics["fit_paragraph_ids"]
    assert "d1:p3" not in topics["fit_paragraph_ids"]
    assert "d2:p2" not in topics["fit_paragraph_ids"]
    assert set(topics["annotation_inverted_index"]["pleasantryquartz"]) == {"d1:p2:s002"}
    assert len(topics["active_sentence_ids"]) == 3
    assert purity["summary"]["source_deletions"] == 0


def test_all_raw_sentences_and_hidden_occurrences_remain_exact(routed_corpus):
    hierarchy, purity, topics = routed_corpus
    raw = {s["id"]: s for s in hierarchy["nodes"] if s["type"] == "sentence"}
    assert {s["id"] for s in topics["sentences"]} == set(raw)
    assert len(raw) == len(purity["sentences"]) == 7
    for s in topics["sentences"]:
        assert s["text"] == raw[s["id"]]["text"]
        assert (s["start"], s["end"], s["parent_id"]) == (raw[s["id"]]["start"], raw[s["id"]]["end"], raw[s["id"]]["parent_id"])


def test_annotation_vectors_and_topic_memberships_do_not_enter_structure(routed_corpus):
    _, purity, topics = routed_corpus
    hidden = set(purity["annotation_sentence_ids"])
    for s in topics["sentences"]:
        if s["id"] in hidden:
            assert s["topic_weights"] == [0.0, 0.0]
            assert s["topic_informative"] is False
    for topic in topics["topics"]:
        assert {m["sentence_id"] for m in topic["memberships"]} == set(purity["active_sentence_ids"])
    assert "d1:p1" not in topics["parent_topic_weights"]
    assert "d1:p3" not in topics["parent_topic_weights"]


def test_adding_hidden_tokens_cannot_change_active_topic_or_idf_weights(routed_corpus):
    hierarchy, purity, topics = routed_corpus
    altered = deepcopy(purity)
    for s in altered["sentences"]:
        if s["structural_role"] == "annotation":
            s["text"] = ("food guards compensation cash " * 200) + "uniquehiddenword"
    alternative = fit_topic_index(hierarchy, Topics(count=2, iterations=3), seed=19, purification=altered)
    active = set(purity["active_sentence_ids"])
    left = {s["id"]: (s["topic_weights"], s["keywords"]) for s in topics["sentences"] if s["id"] in active}
    right = {s["id"]: (s["topic_weights"], s["keywords"]) for s in alternative["sentences"] if s["id"] in active}
    assert left == right
    assert topics["topics"] == alternative["topics"]


def test_default_retrieval_hides_annotation_and_explicit_lookup_recovers_it(routed_corpus):
    hierarchy, _, topics = routed_corpus
    assert retrieve(hierarchy, topics, "pleasantryquartz") == []
    assert retrieve(hierarchy, topics, "d1:p2:s002") == []
    assert {r["sentence_id"] for r in retrieve(hierarchy, topics, "d1:p2")} == {"d1:p2:s001", "d1:p2:s003"}
    assert {r["sentence_id"] for r in retrieve(hierarchy, topics, "pleasantryquartz", include_annotations=True)} == {"d1:p2:s002"}
    assert retrieve(hierarchy, topics, "d1:p2:s002", include_annotations=True)[0]["sentence_id"] == "d1:p2:s002"


def test_complete_candidate_universe_contains_active_pairs_only(routed_corpus):
    _, purity, topics = routed_corpus
    space = CandidateSpace(topics["sentences"], seed=9)
    assert set(space.ids) == set(purity["active_sentence_ids"])
    assert space.total_pairs == 3
    selections = BudgetExplorer(space, seed=9).select(100, policy="random")
    assert len(selections) == 3
    assert not {member for row in selections for member in row["members"]} & set(purity["annotation_sentence_ids"])
    with pytest.raises(ValueError):
        space.pair_record("d1:p2:s001", "d1:p2:s002")


def test_relation_task_projects_active_context_and_separates_source_qualification(routed_corpus):
    hierarchy, purity, topics = routed_corpus
    space = CandidateSpace(topics["sentences"])
    pair = space.pair_record("d1:p2:s001", "d1:p2:s003")
    task = relation_tasks(hierarchy, [pair], purification=purity)[0]
    assert task["context_kind"] == "active_sentence_projection"
    structural_context = json.dumps({"contexts": task["contexts"], "neighbors": task["neighbor_context"],
                                     "source": task["source"], "target": task["target"]})
    assert "Pleasantryquartz" not in structural_context
    assert "Politeglitter" not in structural_context
    assert "forwarded statement" not in structural_context
    assert len(task["annotation_context"]) == 1
    qualification = task["annotation_context"][0]
    assert qualification["sentence_id"] == "d1:p1:s001"
    assert qualification["scope"]["doc_id"] == "d1"
    assert qualification["usage"] == "attribution_and_uncertainty_metadata_only_not_structural_premise"
    assert "unverified" in qualification["text"]


def test_relation_task_rejects_hidden_endpoint_even_when_manually_requested(routed_corpus):
    hierarchy, purity, _ = routed_corpus
    pair = {"pair_id": pair_key("d1:p2:s001", "d1:p2:s002"), "source": "d1:p2:s001",
            "target": "d1:p2:s002", "scope": "paragraph"}
    with pytest.raises(ValueError):
        relation_tasks(hierarchy, [pair], purification=purity)


def test_cross_document_pair_keeps_qualifications_out_of_structural_context(routed_corpus):
    hierarchy, purity, topics = routed_corpus
    pair = CandidateSpace(topics["sentences"]).pair_record("d1:p2:s001", "d2:p1:s001")
    task = relation_tasks(hierarchy, [pair], purification=purity)[0]
    assert {a["scope"]["doc_id"] for a in task["annotation_context"]} == {"d1", "d2"}
    assert all(a["mandatory_context"] for a in task["annotation_context"])
    assert not any("unverified" in text for text in task["contexts"].values())


def test_hidden_keyword_notes_include_same_document_warning_before_limit(routed_corpus):
    _, purity, _ = routed_corpus
    notes = get_annotations(purity, anchor_ids=["d1:p2:s001"], keywords=["courtesy context"], limit=1)
    assert len([n for n in notes if not n["mandatory_context"]]) == 1
    assert len(notes) == 2  # Qualifications do not consume the optional-item budget.
    assert notes[0]["sentence_id"] == "d1:p1:s001"
    assert notes[0]["mandatory_context"] is True
    assert notes[0]["scope"]["doc_id"] == "d1"
    assert notes[0]["retrieval_status"] == "annotation_context_not_structural_evidence"


def _query_run(path,hierarchy,purity,topics):
    from semgraph.artifacts import write_json
    from semgraph.hierarchical_config import HierarchicalConfig
    for name,data in [("hierarchy.json",hierarchy),("purification.json",purity),("topics.json",topics),
                      ("config.json",HierarchicalConfig().model_dump())]:write_json(path/name,data)


def test_explicit_hidden_id_survives_limit_one_with_its_qualifier(routed_corpus,tmp_path):
    from semgraph.hierarchical_tools import query_graph
    h,p,t=routed_corpus;_query_run(tmp_path,h,p,t)
    before=(tmp_path/"purification.json").read_bytes()
    result=query_graph(tmp_path,"d1:p2:s002",limit=1,include_annotations=True)
    assert [a["sentence_id"] for a in result["annotation_matches"]]==["d1:p2:s002"]
    assert {a["sentence_id"] for a in result["mandatory_annotation_context"]}=={"d1:p1:s001"}
    assert not result["matches"] and not result["sentences"] and not result["expanded"]
    assert (tmp_path/"purification.json").read_bytes()==before


def test_global_hidden_keyword_is_independent_of_top_active_document(tmp_path):
    from semgraph.hierarchical_tools import query_graph
    h=build_hierarchy([{"doc_id":"a","paragraphs":[{"paragraph_id":"p0","text":"The source is unverified."},
        {"paragraph_id":"p1","text":"Workers request food. Hello."}]},
        {"doc_id":"b","paragraphs":[{"paragraph_id":"p1","text":"Movement requires registration."}]}])
    rows=[{"sentence_id":"a:p0:s001","route":"annotation","category":"source","reason":"Source caveat.",
           "mandatory_context":True},{"sentence_id":"a:p1:s002","route":"annotation","category":"background",
           "reason":"Test keyword annotation.","anchor_keywords":["movement"]}]
    p=purify_sentences(h,Purification(enabled=True),{}, {"decisions":rows})
    t=fit_topic_index(h,Topics(count=2,iterations=2),purification=p);_query_run(tmp_path,h,p,t)
    result=query_graph(tmp_path,"movement",limit=1,include_annotations=True)
    assert result["sentences"][0]["doc_id"]=="b"
    assert [a["sentence_id"] for a in result["annotation_matches"]]==["a:p1:s002"]
    assert {a["sentence_id"] for a in result["mandatory_annotation_context"]}=={"a:p0:s001"}
