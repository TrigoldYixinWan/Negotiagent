"""Adversarial tests of grounding, exact edits, paired worlds and finite differences."""
from __future__ import annotations

from itertools import product
from types import SimpleNamespace

import pytest

from semgraph.experiments import (
    build_world, complete_probe, compute_effects, ground_units, plan_families,
    response_issues, response_payload, segment_document, source_coverage,
    unknown_response, validate_control,
)


def unit(uid,source,quote,**extra):
    return {"unit_id":uid,"kind":"fact","source_id":source,"quote":quote,"text":quote,
            "atom":uid,"requires":[],"concludes":None,"edit_group":uid,
            "editable":True,"unresolved":[],**extra}


def probe(*editable,fixed=()):
    return {"probe_id":"h","target":"allow","opposing_target":"forbid",
            "fixed_units":list(fixed),"editable_units":list(editable),"withhold_units":[],"unresolved":[]}


def sampling(**updates):
    values={"max_order":3,"contexts":["empty","full"],"max_real_worlds_per_probe":64,
            "max_candidates_per_probe":32,"complete_if_fits":False}
    values.update(updates);return SimpleNamespace(**values)


def family(members,context=()):
    return {"family_id":"family","members":list(members),"context_visible":list(context),
            "corners":[{"present_units":tuple(sorted(set(context)|{m for m,b in zip(members,bits) if b})),
                        "sign":(-1)**(len(members)-sum(bits))}
                       for bits in product((0,1),repeat=len(members))]}


def numeric_fixture(group,controls=("background",)):
    worlds={};responses={}
    for corner in group["corners"]:
        present=tuple(corner["present_units"])
        for cid in (None,*controls):
            worlds[(present,cid)]={"world_id":f"{present}:{cid}"}
            responses[(present,cid)]={"support":int("p1" in present and "p2" in present) if cid is None else 0,
                                      "refutation":0}
    return worlds,responses


def test_unicode_crlf_grounding_and_whitespace_positions():
    text="  Alpha.\r\n\u4e3b\u673a\u4f9b\u7535\u6b63\u5e38\u3002\r\n\n"
    segments=segment_document(text)
    assert len(segments)==2
    for s in segments:assert text[s["start"]:s["end"]]==s["text"]
    units=[unit("p1","s1","Alpha."),unit("p2","s2","\u4e3b\u673a\u4f9b\u7535\u6b63\u5e38\u3002")]
    spans,errors=ground_units(units,segments,text)
    assert not errors and source_coverage(spans,text)==1


def test_quotes_must_exist_uniquely_in_the_named_source():
    text="A repeats A."
    segments=segment_document(text)
    _,errors=ground_units([unit("p1","s1","A"),unit("p2","missing","A repeats A."),
                           unit("p3","s1","invented")],segments,text)
    assert len(errors)==3
    _,errors=ground_units([unit("p1","s1",text),unit("p1","s1",text)],segments,text)
    assert any("Duplicate" in e for e in errors)


def test_source_offsets_cannot_be_forged():
    text="Alpha."
    segments=[{"source_id":"s1","text":"Alpha.","start":1,"end":7}]
    _,errors=ground_units([unit("p1","s1","Alpha.")],segments,text)
    assert any("offset" in e for e in errors)


def test_hiding_shared_source_span_does_not_modify_another_visible_unit():
    text="Sensor A is calibrated."
    units=[unit("p1","s1",text),unit("p2","s1","Sensor A")]
    spans,errors=ground_units(units,segment_document(text),text)
    assert not errors
    world=build_world({"doc_id":"d","text":text},units,spans,probe("p1",fixed=["p2"]),(),None)
    assert not world["valid"]
    assert any("another visible unit" in e for e in world["violations"])


def test_two_overlapping_hidden_edits_are_invalid_not_silently_applied():
    text="Sensor A is calibrated."
    units=[unit("p1","s1",text),unit("p2","s1","Sensor A")]
    spans,_=ground_units(units,segment_document(text),text)
    world=build_world({"doc_id":"d","text":text},units,spans,probe("p1","p2"),(),None)
    assert not world["valid"]
    assert any("Overlapping" in e for e in world["violations"])
    assert world["text"]==text


def test_control_then_same_mask_removes_the_modified_fact():
    text="Main machine has power.\nSensor A is calibrated."
    units=[unit("p1","s1","Main machine has power."),unit("p2","s2","Sensor A is calibrated.")]
    spans,_=ground_units(units,segment_document(text),text)
    control={"control_id":"power_binding","patches":[{"unit_id":"p1","old_text":"Main machine has power.","new_text":"Backup machine has power."}],
             "changes":["power binding"],"preserves":[],"mismatches":[]}
    assert validate_control(control,units)==[]
    world=build_world({"doc_id":"d","text":text},units,spans,probe("p1","p2"),("p2",),control)
    assert world["valid"] and "Backup machine" not in world["text"] and "Main machine" not in world["text"]
    assert world["evidence"]==[{"unit_id":"p2","text":"Sensor A is calibrated."}]
    assert "Backup machine" in world["baseline_text"]
    assert world["review_edits"][0]["old_text"]=="Backup machine has power."


def test_controls_require_grounded_complete_quote_and_changed_binding():
    units=[unit("p1","s1","Sensor A is calibrated.")]
    control={"patches":[{"unit_id":"p1","old_text":"Sensor A","new_text":"Sensor B"}],"changes":[]}
    errors=validate_control(control,units)
    assert any("complete source quote" in e for e in errors)
    assert any("changed bindings" in e for e in errors)


def test_probe_keeps_unspecified_nodes_and_rejects_overlapping_roles():
    units=[unit("p1","s1","Alpha."),unit("u1","s2","Metadata.",kind="metadata",editable=False)]
    completed=complete_probe(probe("p1"),units)
    assert completed["fixed_units"]==["u1"]
    invalid=probe("p1",fixed=["p1"])
    with pytest.raises(ValueError):complete_probe(invalid,units)


def test_budget_never_publishes_an_incomplete_family():
    p=probe("p1","p2","p3")
    candidates=[{"candidate_id":"triple","probe_id":"h","members":["p1","p2","p3"],"reason":"three-way rule"},
                {"candidate_id":"single","probe_id":"h","members":["p1"],"reason":"single"}]
    families,masks,queue=plan_families(p,candidates,sampling(contexts=["empty"],max_real_worlds_per_probe=4))
    assert [f["candidate_id"] for f in families]==["single"]
    assert len(masks)==2
    assert any(q["candidate_id"]=="triple" and q["reason_unmeasured"]=="world_budget" for q in queue)
    for f in families:
        assert len(f["corners"])==2**len(f["members"])
        assert all(tuple(c["present_units"]) in masks for c in f["corners"])


def test_overlapping_groups_remain_separate():
    p=probe("p1","p2","p3")
    candidates=[{"candidate_id":"ab","probe_id":"h","members":["p1","p2"],"reason":"first"},
                {"candidate_id":"bc","probe_id":"h","members":["p2","p3"],"reason":"second"}]
    families,_,queue=plan_families(p,candidates,sampling(contexts=["empty"]))
    assert not queue
    assert {tuple(f["members"]) for f in families}=={("p1","p2"),("p2","p3")}


def test_null_and_missing_response_corner_never_become_zero():
    group=family(("p1","p2"));worlds,responses=numeric_fixture(group)
    responses[(("p1","p2"),None)]=unknown_response("No reliable decision.")
    rows=compute_effects("d",probe("p1","p2"),group,worlds,responses,["background"],"fixed")
    support=next(r for r in rows if r["channel"]=="support")
    assert support["status"]=="unidentifiable"
    assert support["raw_effect"] is None and support["residual_effect"] is None
    responses.pop((("p1","p2"),None))
    rows=compute_effects("d",probe("p1","p2"),group,worlds,responses,["background"],"fixed")
    assert all(r["status"]=="unidentifiable" for r in rows)


def test_missing_background_corner_keeps_raw_but_not_residual():
    group=family(("p1","p2"));worlds,responses=numeric_fixture(group)
    responses.pop((("p1","p2"),"background"))
    rows=compute_effects("d",probe("p1","p2"),group,worlds,responses,["background"],"fixed")
    support=next(r for r in rows if r["channel"]=="support")
    assert support["raw_effect"]==1
    assert support["background_effect"] is None and support["residual_effect"] is None


def test_missing_world_corner_is_unidentified_instead_of_zero():
    group=family(("p1","p2"));worlds,responses=numeric_fixture(group)
    worlds.pop((("p1","p2"),None));responses.pop((("p1","p2"),None))
    rows=compute_effects("d",probe("p1","p2"),group,worlds,responses,["background"],"fixed")
    assert all(r["status"]=="unidentifiable" for r in rows)


def test_exact_negative_triple_measures_alternative_path_redundancy():
    group=family(("p1","p2","p3"));worlds={};responses={}
    for c in group["corners"]:
        present=tuple(c["present_units"]);a="p1" in present;b="p2" in present;alternate="p3" in present
        for cid in (None,"background"):
            worlds[(present,cid)]={"world_id":str((present,cid))}
            responses[(present,cid)]={"support":int((a and b) or alternate) if cid is None else int(alternate),"refutation":0}
    rows=compute_effects("d",probe("p1","p2","p3"),group,worlds,responses,["background"],"fixed")
    support=next(r for r in rows if r["channel"]=="support")
    assert support["raw_effect"]==-1
    assert support["background_effect"]==0
    assert support["residual_effect"]==-1 and support["status"]=="measured"


def test_judge_payload_has_no_original_control_mask_or_other_judge_answer():
    world={"world_id":"opaque","evidence":[{"unit_id":"p1","text":"Visible."}],"text":"Visible.",
           "control_id":"SECRET_CONTROL_LABEL","present_units":["p1"],
           "baseline_text":"SECRET_ORIGINAL_DOCUMENT","other_judge_answer":"SECRET_JUDGE_ANSWER"}
    payload=response_payload(world,probe("p1"),True)
    assert set(payload)=={"world_id","probe","evidence","text","contract"}
    rendered=str(payload)
    for forbidden in ("SECRET_CONTROL_LABEL","SECRET_ORIGINAL_DOCUMENT","SECRET_JUDGE_ANSWER","present_units","baseline_text"):
        assert forbidden not in rendered
    assert set(payload["probe"])=={"target","opposing_target"}


def test_evidence_cannot_cite_hidden_nodes_or_different_target():
    response={"support_paths":[{"unit_ids":["hidden"],"target":"wrong"}],"refutation_paths":[]}
    issues=response_issues(response,{"evidence":[{"unit_id":"visible","text":"Visible."}]},probe())
    assert any("hidden" in issue for issue in issues)
    assert any("target" in issue for issue in issues)

