from semgraph.hierarchy import build_hierarchy
from semgraph.hierarchical_config import Topics, HierarchicalConfig
from semgraph.topic_index import fit_topic_index, retrieve, expand_relations
import pytest


def corpus():
    return build_hierarchy([{"doc_id":"d1","paragraphs":[{"paragraph_id":"p1","text":"Guards request food. Families need supplies."},
        {"paragraph_id":"p2","text":"A market price assessment is required."}]},
        {"doc_id":"d2","paragraphs":[{"paragraph_id":"p1","text":"Food distribution requires guards. Market food prices rose."}]}])


def test_soft_topics_and_all_sentence_indices():
    h = corpus(); x = fit_topic_index(h,Topics(count=2,iterations=3,max_fit_paragraphs_per_doc=1))
    assert len(x["fit_paragraph_ids"]) == 2
    assert len(x["sentences"]) == 5
    assert all(abs(sum(s["topic_weights"])-1) < 1e-6 for s in x["sentences"])
    assert len(x["topics"][0]["memberships"]) == 5
    assert {r["sentence_id"] for r in retrieve(h,x,"d1:p1")} == {"d1:p1:s001","d1:p1:s002"}
    assert len(retrieve(h,x,"guards")) == 2
    assert retrieve(h,x,"d1:p1:s002")[0]["sentence_id"] == "d1:p1:s002"
    assert retrieve(h,x,"Families need supplies.")[0]["sentence_id"] == "d1:p1:s002"


def test_out_of_vocabulary_token_does_not_match_inside_word():
    h = corpus(); x = fit_topic_index(h,Topics(count=2,iterations=2))
    assert not retrieve(h,x,"if")  # distribution is not the conditional token if


def test_traversal_does_not_invent_transitive_proof():
    rs = [{"pair_id":"a","source":"x","target":"y","status":"reviewed","relation_type":"topic_association"},
          {"pair_id":"b","source":"y","target":"z","status":"reviewed","relation_type":"reported_causal_claim"},
          {"pair_id":"c","source":"z","target":"w","status":"unresolved","relation_type":"reported_causal_claim"}]
    rows = expand_relations(["x"],rs,2)
    assert [r["sentence_id"] for r in rows] == ["y","z"]
    assert all(r["status"] == "retrieved_context_not_logical_proof" for r in rows)
    assert not expand_relations(["x"],rs,2,allowed_types={"reported_causal_claim"})


def test_configuration_rejects_uncontrolled_keys_and_zero_exploration():
    with pytest.raises(ValueError): HierarchicalConfig(exploration={"epsilon":0})
    with pytest.raises(ValueError): HierarchicalConfig(topics={"unknown_option":4})
