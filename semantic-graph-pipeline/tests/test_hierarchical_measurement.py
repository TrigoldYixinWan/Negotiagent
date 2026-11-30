import copy
import pytest
from semgraph.hierarchical_measurement import validate_measurement_reviews, measured_effects, validate_relation_reviews, relation_reward


def worlds():
    result = []
    for bit in ("0", "1"):
        for control in (None, "null"):
            result.append({"world_id": bit+str(control), "probe_id": "p", "mask": bit,
                           "control_id": control, "probe":{k:probes()[0][k] for k in ("question","support_rule","refutation_rule","limits")},
                           "text": "[a | speaker | direct] Source says a condition applies."})
    return result


def reviews():
    return [{"world_id": w["world_id"], "support": int(w["mask"]) if w["control_id"] is None else 0,
             "refutation": 0, "edit_valid": True, "background_valid": True,
             "evidence": ([{"channel": "support", "card_id": "a", "quote": "condition applies"}]
                          if w["mask"] == "1" and w["control_id"] is None else []),
             "rationale": "Explicit fixture, not a natural-language accuracy benchmark.",
             "reviewer": "synthetic_test_fixture", "independence": "not_applicable"} for w in worlds()]


def probes():
    return [{"probe_id": "p", "variable_nodes": ["a"], "fixed_nodes": [], "intervention_mode": "hide", "background_protocol":[{"id":"null"}],
             "question":"Fixture semantic target","support_rule":"Fixture support","refutation_rule":"Fixture refutation","limits":"Fixture only"}]


def test_complete_family_reuses_measured_scores():
    r = validate_measurement_reviews(worlds(), reviews())
    rows = measured_effects(probes(), worlds(), r)
    assert len(rows) == 2
    assert rows[0]["raw_effect"] == rows[0]["residual_effect"] == 1
    assert rows[1]["residual_effect"] == 0
    assert all(x["scoring_origin"] == "actual_text_ICL_review_not_formula" for x in rows)


@pytest.mark.parametrize("missing", ["1None", "1null"])
def test_missing_corner_never_becomes_zero(missing):
    r = validate_measurement_reviews(worlds(), [x for x in reviews() if x["world_id"] != missing])
    row = measured_effects(probes(), worlds(), r)[0]
    assert row["residual_effect"] is None
    assert row["status"] == "unidentifiable"


def test_invalid_control_retains_raw_but_blocks_residual():
    rr = reviews(); rr[-1]["background_valid"] = False
    row = measured_effects(probes(), worlds(), validate_measurement_reviews(worlds(), rr))[0]
    assert row["raw_effect"] == 1
    assert row["background_effect"] is None and row["residual_effect"] is None


@pytest.mark.parametrize("mutate", [
    lambda r: r.update(support=True),
    lambda r: r.update(support=1, evidence=[]),
    lambda r: r.update(world_id="other"),
    lambda r: r.update(evidence=[{"channel":"support", "card_id":"a", "quote":"invented"}]),
    lambda r: r.update(evidence=[{"channel":"support", "card_id":"other", "quote":"condition applies"}]),
])
def test_measurement_contract_rejects_invalid_evidence(mutate):
    rr = reviews(); mutate(rr[0])
    with pytest.raises(ValueError): validate_measurement_reviews(worlds(), rr)


def test_both_and_neither_independent_channels():
    rr = reviews(); rr[0].update(support=1,refutation=1,evidence=[
        {"channel":c,"card_id":"a","quote":"Source says"} for c in ("support","refutation")])
    got = validate_measurement_reviews(worlds(), rr)
    assert got[rr[0]["world_id"]]["support"] == got[rr[0]["world_id"]]["refutation"] == 1
    assert got[rr[1]["world_id"]]["support"] == got[rr[1]["world_id"]]["refutation"] == 0


def test_relation_quotes_require_both_endpoints_not_topic_similarity():
    h = {"nodes":[{"id":"x","type":"sentence","text":"A demands food."},
                  {"id":"y","type":"sentence","text":"B prohibits food."}]}
    tasks = [{"pair_id":"xy","source":{"id":"x"},"target":{"id":"y"}}]
    r = {"pair_id":"xy","status":"reviewed","relation_type":"incompatible_requirements",
         "direction":"symmetric","assertor":"A and B","scope":"Same proposed food payment","evidence":[{"sentence_id":"x","quote":"demands food"},
         {"sentence_id":"y","quote":"prohibits food"}],"rationale":"Scoped fixture","reviewer":"fixture","independence":"fixture"}
    assert validate_relation_reviews(h,tasks,[r])[0]["causal_status"] == "no_real_world_causal_identification"
    assert relation_reward(r) == 1
    r["evidence"].pop()
    with pytest.raises(ValueError): validate_relation_reviews(h,tasks,[r])


def test_unknown_relation_has_no_reward():
    assert relation_reward({"status":"unresolved","relation_type":"none"}) is None


def test_missing_whole_control_does_not_change_estimand():
    pp = probes(); pp[0]["background_protocol"].append({"id":"missing_control"})
    rr = validate_measurement_reviews(worlds(),reviews())
    assert measured_effects(pp,worlds(),rr)[0]["residual_effect"] is None


@pytest.mark.parametrize("mask", ["", "11", "x", "2"])
def test_malformed_mask_rejected(mask):
    ww=worlds();ww[0]["mask"]=mask
    with pytest.raises(ValueError): measured_effects(probes(),ww,{})


def test_mixed_question_never_measured():
    ww=worlds();ww[0]["probe"]["question"]="Different target"
    with pytest.raises(ValueError): measured_effects(probes(),ww,{})
