from copy import deepcopy
import pytest
from semgraph.graded_counterfactual import (construction_task,validate_constructions,
                                           review_task,apply_reviews)


def fixture():
    h={"nodes":[{"id":"d1","type":"document","filename":"Guard message.docx"},
       {"id":"a","type":"sentence","doc_id":"d1","parent_id":"p","text":"If food arrives, I will help."},
       {"id":"b","type":"sentence","doc_id":"d1","parent_id":"p","text":"I accept that offer."}]}
    pairs=[{"pair_id":"p1","source":"a","target":"b","tier":"paragraph"}]
    relations=[{"pair_id":"p1","relation_type":"agreement","scope_sentence_ids":["a","b"]}]
    extraction={"sentences":[{"sentence_id":"a","functions":[],"propositions":[]},{"sentence_id":"b","functions":[],"propositions":[]}]}
    cf={"pair_id":"p1","status":"constructed","probe":"Does B accept the conditional help offer?","opposing_target":"B rejects that offer.",
        "edit_axis":"functional_force","edit_sentence_id":"b","old_text":"I accept that offer.","new_text":"I understand that offer.",
        "preserved_conditions":["If food arrives"],"target_binding_note":"The same help offer stays visible.","rationale":"Change acceptance to understanding."}
    return h,pairs,relations,extraction,cf


def rows():
    h,p,r,e,c=fixture()
    return validate_constructions(h,p,r,e,{"counterfactuals":[c]})


def semantic_review():
    return {"pair_id":"p1","edit_valid":True,"binding_ok":True,"scope_ok":True,
            "original_support":1,"original_refutation":0,"edited_support":0,"edited_refutation":0,
            "evidence":[{"world":"original","sentence_id":"a","quote":"If food arrives","channel":"support"},
                        {"world":"original","sentence_id":"b","quote":"I accept that offer.","channel":"support"}],"rationale":"Acknowledge is not acceptance."}


def test_literal_worlds_keep_condition_and_source_provenance():
    rr=rows();c=rr[0]
    assert c["status"]=="generated" and c["edit_valid"] is None
    assert "Guard message.docx" in c["original_text"] and "Guard message.docx" in c["edited_text"]
    assert "If food arrives" in c["edited_text"] and "I understand that offer." in c["edited_text"]
    assert review_task(rr)["counterfactuals"][0]["probe"]==c["probe"]


@pytest.mark.parametrize("defect",["missing","unknown","unchanged","bad_quote","condition_loss"])
def test_invalid_construction_rejected_without_dropping_candidate(defect):
    h,p,r,e,c=fixture()
    if defect=="missing":out={"counterfactuals":[]}
    else:
        if defect=="unknown":c["pair_id"]="other"
        elif defect=="unchanged":c["new_text"]=c["old_text"]
        elif defect=="bad_quote":c["old_text"]="I will accept."
        else:c.update(edit_sentence_id="a",old_text="If food arrives, ",new_text="")
        out={"counterfactuals":[c]}
    with pytest.raises(ValueError):validate_constructions(h,p,r,e,out)


def test_validated_change_requires_all_validity_channels_and_evidence():
    c=apply_reviews(rows(),{"reviews":[semantic_review()]})[0]
    assert c["status"]=="validated" and c["raw_support_change"]==-1
    bad=semantic_review();bad["scope_ok"]=None
    c=apply_reviews(rows(),{"reviews":[bad]})[0]
    assert c["status"]=="unresolved" and c["edited_support"] is None and c["raw_support_change"] is None
    bad=semantic_review();bad["evidence"]=[{"world":"edited","sentence_id":"b","quote":"I accept that offer.","channel":"support"}]
    with pytest.raises(ValueError):apply_reviews(rows(),{"reviews":[bad]})


def test_not_applicable_is_an_explicit_screening_outcome_not_zero():
    h,p,r,e,c=fixture();c.update(status="not_applicable",rationale="No meaningful intervention target.")
    result=validate_constructions(h,p,r,e,{"counterfactuals":[c]})
    assert result[0]["status"]=="not_applicable" and result[0]["original_support"] is None
    assert apply_reviews(result,{"reviews":[]})==result


def test_one_unknown_semantic_channel_suppresses_both_numeric_effects():
    review=semantic_review();review['edited_refutation']=None
    row=apply_reviews(rows(),{'reviews':[review]})[0]
    assert row['status']=='unresolved'
    assert row['raw_support_change'] is None and row['raw_refutation_change'] is None


def test_proposition_evidence_in_another_paragraph_stays_in_worlds():
    h,p,r,e,c=fixture()
    h['nodes'].append({'id':'antecedent','type':'sentence','doc_id':'d1','parent_id':'prior','text':'The offer concerns food deliveries.'})
    e['sentences'][1]['propositions']=[{'conditions':[],'evidence':[{'sentence_id':'antecedent','start':0,'end':39}]}]
    row=validate_constructions(h,p,r,e,{'counterfactuals':[c]})[0]
    assert 'The offer concerns food deliveries.' in row['original_text']
    assert 'The offer concerns food deliveries.' in row['edited_text']


def test_function_actor_evidence_is_given_to_constructor_and_both_worlds():
    h,p,r,e,c=fixture()
    h['nodes'].append({'id':'actor','type':'sentence','doc_id':'d1','parent_id':'prior','text':'The following speaker is Guard K.'})
    e['sentences'][1]['functions']=[{'scope_sentence_ids':['a','b'],'speaker':'Guard K.',
        'speaker_evidence':[{'sentence_id':'actor','start':0,'end':32}]}]
    task=construction_task(h,p,r,e)
    assert any(s['sentence_id']=='actor' for s in task['sentences'])
    assert task['pairs'][0]['endpoint_analyses'][1]['functions'][0]['speaker']=='Guard K.'
    row=validate_constructions(h,p,r,e,{'counterfactuals':[c]})[0]
    assert 'The following speaker is Guard K.' in row['original_text']
    assert 'The following speaker is Guard K.' in row['edited_text']
