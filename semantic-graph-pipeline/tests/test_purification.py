from copy import deepcopy
from types import SimpleNamespace
import pytest

from semgraph.hierarchy import build_hierarchy
from semgraph.purification import get_annotations, purify_sentences


def hierarchy():
    return build_hierarchy([
        {"doc_id":"d1","paragraphs":[
            {"paragraph_id":"p0","text":""},
            {"paragraph_id":"p1","text":"Hi there,"},
            {"paragraph_id":"p2","text":"Guards must receive food. If no food arrives, guards will not cooperate."},
            {"paragraph_id":"p3","text":"Thanks."}]},
        {"doc_id":"d2","paragraphs":[{"paragraph_id":"p1","text":"Hi there,"},
            {"paragraph_id":"p2","text":"FWB prohibits food compensation."}]}])


PROFILE={"ordinary_patterns":[
    {"id":"greet","pattern":r"^Hi there,$","category":"social","keywords":["correspondence"]},
    {"id":"thanks","pattern":r"^Thanks\.$","category":"social","keywords":["correspondence"]}],
    "protected_pattern":r"\b(must|if|not|prohibits)\b"}


def config(**kwargs):
    return SimpleNamespace(enabled=True,attach_limit=2,protected_sentence_ids=[],**kwargs)


def test_preserves_every_original_occurrence_and_hierarchy():
    h=hierarchy();before=deepcopy(h)
    p=purify_sentences(h,config(),PROFILE)
    originals={s["id"]:s for s in h["nodes"] if s["type"]=="sentence"}
    assert {s["id"] for s in p["sentences"]}==set(originals)
    for s in p["sentences"]:
        assert all(s[k]==v for k,v in originals[s["id"]].items())
    assert h==before
    assert len(p["active_sentence_ids"])+len(p["annotation_sentence_ids"])==len(originals)
    assert p["summary"]["source_deletions"]==0
    assert p["summary"]["annotation_sentences"]==3


def test_frequency_alone_never_demotes_common_requirement():
    h=build_hierarchy([{"doc_id":"d","paragraphs":[{"paragraph_id":str(i),"text":"Guards must receive food."} for i in range(6)]}])
    p=purify_sentences(h,config(),PROFILE)
    assert len(p["active_sentence_ids"])==6
    assert all(s["purification"]["signals"]["exact_normalized_frequency"]==6 for s in p["sentences"])
    assert p["summary"]["frequency_only_demotions"]==0


def test_protected_condition_cannot_be_automatically_routed_by_generic_pattern():
    profile={"ordinary_patterns":[{"id":"broad","pattern":"food","category":"background"}],
             "protected_pattern":r"\b(must|if|prohibits)\b"}
    p=purify_sentences(hierarchy(),config(),profile)
    assert all(s["structural_role"]=="active" for s in p["sentences"] if "food" in s["text"])


def test_disabled_restores_all_units_to_active():
    cfg=config();cfg.enabled=False
    p=purify_sentences(hierarchy(),cfg,PROFILE)
    assert not p["annotations"]
    assert len(p["active_sentence_ids"])==6


def test_distinct_repeated_events_are_distinct_annotations():
    h=build_hierarchy([{"doc_id":"d","paragraphs":[
        {"paragraph_id":"p1","text":"Morning incident recorded."},
        {"paragraph_id":"p2","text":"Evening incident recorded."},
        {"paragraph_id":"p3","text":"Guards require supplies."}]}])
    profile={"repeated_patterns":[{"id":"record","pattern":"incident recorded","category":"repeated_event_context","keywords":["security log"]}]}
    p=purify_sentences(h,config(),profile)
    assert len(p["annotations"])==2
    assert len({a["sentence_id"] for a in p["annotations"]})==2
    assert len(p["keyword_anchors"])==1
    assert all(a["link_type"]=="background_annotation_not_logical_relation" for a in p["annotations"])


def test_one_matching_event_is_not_automatically_treated_as_recurring():
    h=build_hierarchy([{"doc_id":"d","paragraphs":[{"paragraph_id":"p1","text":"Special incident recorded."}]}])
    p=purify_sentences(h,config(),{"repeated_patterns":[{"id":"record","pattern":"incident recorded"}]})
    assert p["summary"]["active_sentences"]==1


def test_all_annotation_document_gets_keyword_fallback():
    h=build_hierarchy([{"doc_id":"d","paragraphs":[{"paragraph_id":"p1","text":"Hello."}]}])
    p=purify_sentences(h,config(),{"ordinary_patterns":[{"id":"hello","pattern":"Hello","category":"social"}]})
    assert not p["active_sentence_ids"]
    assert p["annotations"][0]["anchor_keyword_ids"]==["keyword:document-context-d"]
    assert p["annotations"][0]["anchor_sentence_ids"]==[]


def test_review_can_restore_or_route_with_explicit_reason():
    h=hierarchy()
    review={"decisions":[{"sentence_id":"d1:p1:s001","route":"active","category":"protected","reason":"This greeting is a quoted test target."},
        {"sentence_id":"d2:p2:s001","route":"annotation","category":"policy_context","reason":"Explicit pilot review route, not lexical frequency.","anchor_keywords":["FWB policy"]}]}
    p=purify_sentences(h,config(),PROFILE,review)
    assert "d1:p1:s001" in p["active_sentence_ids"]
    assert "d2:p2:s001" in p["annotation_sentence_ids"]


def test_hard_protection_overrules_review_demotion():
    cfg=config();cfg.protected_sentence_ids=["d2:p2:s001"]
    review={"decisions":[{"sentence_id":"d2:p2:s001","route":"annotation","category":"background","reason":"Attempted reviewed demotion."}]}
    p=purify_sentences(hierarchy(),cfg,PROFILE,review)
    assert "d2:p2:s001" in p["active_sentence_ids"]
    assert next(s for s in p["sentences"] if s["id"]=="d2:p2:s001")["purification"]["decision_source"]=="hard_protection"


def test_source_review_binding_rejects_stale_text():
    review={"decisions":[{"sentence_id":"d1:p1:s001","sentence_text":"Different greeting", "route":"annotation","category":"social","reason":"Reviewed greeting."}]}
    with pytest.raises(ValueError):purify_sentences(hierarchy(),config(),PROFILE,review)


def test_event_exceptions_override_automatic_repeated_template():
    h=build_hierarchy([{"doc_id":"d","paragraphs":[
        {"paragraph_id":"p1","text":"A weapon was confiscated; incident recorded."},
        {"paragraph_id":"p2","text":"A firearm was confiscated; incident recorded."}]}])
    profile={"repeated_patterns":[{"id":"broad_record","pattern":"incident recorded","category":"repeated_event_context"}]}
    p=purify_sentences(h,config(),profile)
    assert p["summary"]["active_sentences"]==2
    assert all(s["purification"]["decision_source"]=="event_exception_protection" for s in p["sentences"])


@pytest.mark.parametrize("review",[
    {"decisions":[{"sentence_id":"missing","route":"active","category":"x","reason":"x"}]},
    {"decisions":[{"sentence_id":"d1:p1:s001","route":"discard","category":"x","reason":"x"}]},
    {"decisions":[{"sentence_id":"d1:p1:s001","route":"annotation","category":"x","reason":""}]},
    {"decisions":[{"sentence_id":"d1:p1:s001","route":"annotation","category":"x","reason":"x","anchor_sentence_ids":["missing"]}]},
    {"decisions":[{"sentence_id":"d1:p1:s001","route":"annotation","category":"x","reason":"x","anchor_sentence_ids":["d2:p2:s001"]}]},
    {"decisions":[{"sentence_id":"d1:p1:s001","route":"annotation","category":"x","reason":"x","anchor_sentence_ids":["d1:p3:s001"]}]},
])
def test_invalid_review_or_anchor_is_rejected(review):
    with pytest.raises(ValueError):purify_sentences(hierarchy(),config(),PROFILE,review)


def test_duplicate_review_id_rejected():
    row={"sentence_id":"d1:p1:s001","route":"annotation","category":"social","reason":"Reviewed greeting."}
    with pytest.raises(ValueError):purify_sentences(hierarchy(),config(),PROFILE,{"decisions":[row,row]})


def test_mandatory_qualification_attaches_to_all_same_doc_active_sentences():
    review={"decisions":[{"sentence_id":"d1:p1:s001","route":"annotation","category":"source_warning","reason":"Source is unverified.","mandatory_context":True,"anchor_keywords":["source status"]}]}
    p=purify_sentences(hierarchy(),config(),PROFILE,review)
    a=next(a for a in p["annotations"] if a["sentence_id"]=="d1:p1:s001")
    assert set(a["anchor_sentence_ids"])=={"d1:p2:s001","d1:p2:s002"}
    found=get_annotations(p,anchor_ids=["d1:p2:s001"])
    assert a["id"] in {r["id"] for r in found}
    assert all(r["scope"]["doc_id"]=="d1" for r in found)
    assert a["id"] not in {r["id"] for r in get_annotations(p,anchor_ids=["d1:p2:s001"],include_mandatory=False)}
    # A keyword can retrieve another note in the document; its warning still
    # accompanies that note even when the warning has a different keyword.
    notes=get_annotations(p,keywords=["correspondence"])
    assert a["id"] in {r["id"] for r in notes}
    assert notes[0]["mandatory_context"]


def test_keyword_query_and_anchor_query_preserve_scope():
    p=purify_sentences(hierarchy(),config(),PROFILE)
    assert {a["scope"]["doc_id"] for a in get_annotations(p,keywords=["correspondence"])}=={"d1","d2"}
    assert {a["scope"]["doc_id"] for a in get_annotations(p,anchor_ids=["d1:p2:s001"],keywords=["correspondence"])}=={"d1"}
    assert get_annotations(p,keywords=["not indexed"])==[]
    assert len(get_annotations(p,limit=1))==1
    assert all(r["retrieval_status"]=="annotation_context_not_structural_evidence" for r in get_annotations(p))
    assert get_annotations(p,anchor_ids=["d1:p1:s001"])[0]["sentence_id"]=="d1:p1:s001"


def test_limit_budgets_optional_notes_without_discarding_requested_hidden_id():
    review={"decisions":[{"sentence_id":"d1:p3:s001","route":"annotation","category":"source_warning",
                          "reason":"Mandatory source qualification.","mandatory_context":True}]}
    p=purify_sentences(hierarchy(),config(),PROFILE,review)
    notes=get_annotations(p,anchor_ids=["d1:p1:s001"],limit=1)
    assert len(notes)==2
    assert {a["sentence_id"] for a in notes}=={"d1:p1:s001","d1:p3:s001"}
    assert sum(not a["mandatory_context"] for a in notes)==1
    assert all(a["scope"]["doc_id"]=="d1" for a in notes)
    assert get_annotations(p,anchor_ids=["d1:p1:s001"],limit=0)==[]


def test_keyword_optional_limit_attaches_only_selected_document_caveats():
    h=build_hierarchy([
        {"doc_id":"d1","paragraphs":[{"paragraph_id":"p1","text":"Source one unverified."},{"paragraph_id":"p2","text":"Movement instance one."}]},
        {"doc_id":"d2","paragraphs":[{"paragraph_id":"p1","text":"Source two unverified."},{"paragraph_id":"p2","text":"Movement instance two."}]}])
    decisions=[]
    for doc in ("d1","d2"):
        decisions.extend([
            {"sentence_id":doc+":p1:s001","route":"annotation","category":"source_warning","reason":"Unverified source.","mandatory_context":True,"anchor_keywords":["source"]},
            {"sentence_id":doc+":p2:s001","route":"annotation","category":"repeated_event_context","reason":"Distinct movement instance retained.","anchor_keywords":["movement"]}])
    p=purify_sentences(h,config(),{}, {"decisions":decisions})
    one=get_annotations(p,keywords=["movement"],limit=1)
    assert {a["sentence_id"] for a in one}=={"d1:p1:s001","d1:p2:s001"}
    both=get_annotations(p,keywords=["movement"],limit=2)
    assert len(both)==4
    assert {a["scope"]["doc_id"] for a in both}=={"d1","d2"}


def test_empty_paragraph_is_retained_outside_sentence_router():
    h=hierarchy();p=purify_sentences(h,config(),PROFILE)
    assert next(n for n in h["nodes"] if n["id"]=="d1:p0")["text"]==""
    assert not any(s["parent_id"]=="d1:p0" for s in p["sentences"])


def test_invalid_profile_and_retrieval_parameters_rejected():
    with pytest.raises(ValueError):purify_sentences(hierarchy(),config(),{"ordinary_patterns":[{"id":"x","pattern":"["}]})
    p=purify_sentences(hierarchy(),config(),PROFILE)
    with pytest.raises(ValueError):get_annotations(p,anchor_ids=["missing"])
    with pytest.raises(ValueError):get_annotations(p,limit=-1)
