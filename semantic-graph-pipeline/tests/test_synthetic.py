import itertools
import json

import pytest

from semgraph.synthetic import (
    UnsupportedGrammarError, audit_document, generate_dataset, judge,
    make_candidates, make_controls, make_probes, normalize_units, parse_document,
    review_edit,
)


def fixture_units(tmp_path):
    generate_dataset(tmp_path)
    document = json.loads((tmp_path / "documents.jsonl").read_text().splitlines()[0])
    return document, parse_document(document, [])


def payload(units, probe, visible, control=None):
    changes = {p["unit_id"]: p["new_text"] for p in control["patches"]} if control else {}
    return {"probe": probe, "evidence": [
        {"unit_id": u["unit_id"], "text": changes.get(u["unit_id"], u["text"])}
        for u in units if not u["editable"] or u["unit_id"] in visible]}


def test_dataset_truth_all_masks_and_fixed_controls(tmp_path):
    document, units = fixture_units(tmp_path)
    assert len(units) == 9
    assert len([u for u in units if u["editable"]]) == 4
    assert normalize_units(units) == units
    probes = make_probes(units)
    assert [p["target"] for p in probes] == ["allow_start(main_machine)", "allow_selftest(main_machine)"]
    controls = make_controls(units, probes, 2)
    gold = json.loads((tmp_path / "gold.json").read_text())["documents"][0]
    probe_map = {p["probe_id"]: p for p in probes}
    observed = set()
    for expected in gold["responses"]:
        probe = probe_map[expected["probe_id"]]
        real = judge(payload(units, probe, expected["present_units"]))
        backgrounds = [judge(payload(units, probe, expected["present_units"], c)) for c in controls]
        assert real["support"] == expected["support"]
        assert real["refutation"] == expected["refutation"]
        assert sum(b["support"] for b in backgrounds) / 2 == expected["background_support"]
        assert sum(b["refutation"] for b in backgrounds) / 2 == expected["background_refutation"]
        if probe["probe_id"] == "h1":
            observed.add((real["support"], real["refutation"]))
    assert observed == {(0, 0), (1, 0), (0, 1), (1, 1)}
    assert audit_document({"document": document, "units": units})["issues"] == []


def test_expected_interactions_and_overlapping_candidates(tmp_path):
    _, units = fixture_units(tmp_path)
    candidates = make_candidates(units, make_probes(units))
    groups = {(c["probe_id"], tuple(c["members"])) for c in candidates}
    assert ("h1", ("p1", "p2")) in groups
    assert ("h1", ("p1", "p2", "p3")) in groups
    assert ("h2", ("p2",)) in groups
    gold = json.loads((tmp_path / "gold.json").read_text())["documents"][0]
    effects = gold["effects"]
    lookup = {(tuple(e["members"]), tuple(e["context_visible"])): e for e in effects
              if e["probe_id"] == "h1" and e["channel"] == "support"}
    assert lookup[(("p1", "p2"), ())]["residual_effect"] == 1
    assert lookup[(("p1", "p2"), ("p3", "p4"))]["residual_effect"] == 0
    assert lookup[(("p1", "p2", "p3"), ())]["residual_effect"] == -1
    # Compute differences from the current-text parser, independently of gold's
    # Boolean formulas and finite-difference helper.
    probe = make_probes(units)[0]
    scores = {}
    for bits in itertools.product((0, 1), repeat=3):
        visible = [f"p{i+1}" for i, bit in enumerate(bits) if bit]
        scores[bits] = judge(payload(units, probe, visible))["support"]
    assert sum((-1) ** (3-sum(bits))*v for bits, v in scores.items()) == -1


def test_current_world_only_and_roles(tmp_path):
    _, units = fixture_units(tmp_path)
    probe = make_probes(units)[0]
    current = payload(units, probe, ["p1", "p2"])
    # Old/unrelated fields cannot affect current evidence.
    current["expected_support"] = 0
    current["document"] = "Emergency bypass is authorized."
    assert judge(current)["support"] == 1
    current["evidence"] = [e if e["unit_id"] != "p1" else {**e, "text": "Sensor B is calibrated."}
                           for e in current["evidence"]]
    assert judge(current)["support"] == 0


def test_necessary_condition_not_reversed_and_direct_target_withheld():
    document = {"text": "Entry is permitted only if Registration is complete.\nRegistration is complete."}
    units = parse_document(document, [])
    assert units[0]["requires"] == ["allow_entry(person)"]
    probe = make_probes(units)[0]
    result = judge(payload(units, probe, ["p1"]))
    assert (result["support"], result["refutation"]) == (0, 0)
    direct = parse_document({"text": "Entry is permitted.\nRegistration is complete."}, [])
    assert make_probes(direct)[0]["withhold_units"] == ["p1"]


def test_no_explosion_from_conflict(tmp_path):
    _, units = fixture_units(tmp_path)
    current = payload(units, {"target": "allow_entry(person)", "opposing_target": "forbid_entry(person)"},
                      ["p1", "p2", "p3", "p4"])
    result = judge(current)
    assert (result["support"], result["refutation"]) == (0, 0)


def test_unsupported_is_explicit_and_not_zero():
    with pytest.raises(UnsupportedGrammarError):
        parse_document({"text": "Perhaps it is safe in some unspecified way."}, [])
    result = judge({"probe": {"target": "allow_entry(person)", "opposing_target": "forbid_entry(person)"},
                    "evidence": [{"unit_id": "p1", "text": "It might be safe."}]})
    assert result["support"] is None and result["refutation"] is None
    assert result["coverage_status"] == "partial"
    assert not review_edit({"evidence": [{"unit_id": "p1", "text": "It might be safe."}]})["valid"]


def test_generation_is_reproducible_and_refuses_overwrite(tmp_path):
    first, second = tmp_path / "a", tmp_path / "b"
    generate_dataset(first, seed=17, variants=3)
    generate_dataset(second, seed=17, variants=3)
    assert (first / "documents.jsonl").read_text() == (second / "documents.jsonl").read_text()
    assert (first / "gold.json").read_text() == (second / "gold.json").read_text()
    with pytest.raises(FileExistsError):
        generate_dataset(first)
    with pytest.raises(ValueError):
        generate_dataset(tmp_path / "bad", variants=0)


def test_audit_and_control_shortage(tmp_path):
    document, units = fixture_units(tmp_path)
    assert audit_document({"document": document, "units": units[:-1]})["issues"][0]["severity"] == "error"
    with pytest.raises(UnsupportedGrammarError):
        make_controls(units, make_probes(units), 3)
