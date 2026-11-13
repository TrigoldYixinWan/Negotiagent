import json

import pytest

from semgraph.evaluation import evaluate_run


def write_artifacts(tmp_path, responses=(), effects=()):
    run = tmp_path / "run"
    run.mkdir()
    for filename, rows in (("responses.jsonl", responses), ("effects.jsonl", effects)):
        (run / filename).write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
    return run


def write_gold(tmp_path, responses=None, effects=None):
    path = tmp_path / "gold.json"
    path.write_text(json.dumps({"origin": "independent_test_expectations", "documents": [
        {"doc_id": "d1", "responses": responses if responses is not None else [
            {"probe_id": "h1", "present_units": ["p1"], "support": 1, "refutation": 1},
            {"probe_id": "h1", "present_units": [], "support": 0, "refutation": 0}],
         "effects": effects if effects is not None else [{"probe_id": "h1", "members": ["p1", "p2", "p3"],
             "context_visible": [], "channel": "support", "raw_effect": -1,
             "background_effect": 0, "residual_effect": -1}]}]}), encoding="utf-8")
    return path


def response(visible, support, refutation, control=None):
    return {"doc_id": "d1", "probe_id": "h1", "present_units": visible,
            "control_id": control, "world_id": "opaque", "protocol_id": "A/B",
            "response": {"support": support, "refutation": refutation}}


def effect(**updates):
    return {"doc_id": "d1", "probe_id": "h1", "members": ["p3", "p1", "p2"],
            "context_visible": [], "channel": "support", "raw_effect": -1,
            "background_effect": 0, "residual_effect": -1, "status": "measured", **updates}


def test_perfect_fully_covered_results_exclude_control_rows(tmp_path):
    run = write_artifacts(tmp_path, [response(["p1"], 1, 1), response([], 0, 0),
                                    response(["p1"], 0, 0, "matched_background")], [effect()])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["four_state_accuracy_on_resolved"] == 1
    assert result["responses"]["resolved_coverage"] == 1
    assert result["responses"]["control_records_excluded"] == 1
    assert result["effects"]["max_absolute_error"] == 0
    assert result["all_expected_effects_resolved"]


def test_missing_and_unresolved_do_not_make_subset_look_perfect(tmp_path):
    run = write_artifacts(tmp_path, [response(["p1"], None, 1)], [])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["measured"] == 1
    assert result["responses"]["resolved"] == 0
    assert result["responses"]["missing"] == 1
    assert result["responses"]["unresolved"] == 1
    assert result["responses"]["four_state_accuracy_on_resolved"] is None
    assert result["responses"]["four_state_correct_fraction_over_all_expected"] == 0
    assert result["responses"]["per_channel"]["refutation"]["resolved"] == 1
    assert result["effects"]["missing"] == 1
    assert result["effects"]["max_absolute_error"] is None


def test_wrong_negative_interaction_detected(tmp_path):
    run = write_artifacts(tmp_path, [response(["p1"], 1, 0), response([], 0, 0)],
                          [effect(raw_effect=1, residual_effect=1)])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["four_state_accuracy_on_resolved"] == 0.5
    assert result["responses"]["per_channel"]["refutation"]["false_negative"] == 1
    assert result["effects"]["max_absolute_error"] == 2
    assert result["effect_failures"][0]["reason"] == "nonzero_effect_error"


def test_conflicting_duplicates_are_ambiguous_not_last_wins(tmp_path):
    run = write_artifacts(tmp_path, [response(["p1"], 1, 1), response(["p1"], 0, 0), response([], 0, 0)],
                          [effect(), effect(residual_effect=1)])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["measured"] == 2
    assert result["responses"]["resolved"] == 1
    assert result["responses"]["ambiguous"] == 1
    assert result["responses"]["duplicate_records"] == 1
    assert result["effects"]["ambiguous"] == 1
    assert result["effects"]["resolved"] == 0


def test_identical_duplicates_fold_without_inflating_count(tmp_path):
    run = write_artifacts(tmp_path, [response(["p1"], 1, 1), response(["p1"], 1, 1), response([], 0, 0)],
                          [effect(), effect()])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["resolved"] == 2
    assert result["responses"]["duplicate_records"] == 1
    assert result["effects"]["resolved"] == 1
    assert result["effects"]["duplicate_records"] == 1


@pytest.mark.parametrize("value", [None, float("nan"), float("inf"), True])
def test_nonfinite_unresolved_or_boolean_effect_not_scored(tmp_path, value):
    run = write_artifacts(tmp_path, effects=[effect(residual_effect=value)])
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["effects"]["resolved"] == 0
    assert result["effects"]["max_absolute_error"] is None
    assert result["effects"]["unresolved_or_ambiguous"] == 1


def test_duplicate_gold_rejected_and_missing_files_report_coverage(tmp_path):
    run = tmp_path / "empty"
    run.mkdir()
    result = evaluate_run(run, write_gold(tmp_path))
    assert result["responses"]["missing"] == 2
    assert result["effects"]["missing"] == 1
    duplicate = [{"probe_id": "h1", "present_units": [], "support": 0, "refutation": 0}] * 2
    with pytest.raises(ValueError, match="Duplicate response"):
        evaluate_run(run, write_gold(tmp_path, responses=duplicate))
