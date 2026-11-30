"""Cross-module regressions for immutable sentence-graph runs.

These fixtures test execution contracts, not natural-language judgment accuracy.
No network provider or real-corpus annotation is used as a test oracle.
"""
from copy import deepcopy
import io
import json
from pathlib import Path
import re
import zipfile
from xml.etree import ElementTree as ET

import pytest
import yaml

from semgraph.artifacts import read_jsonl, write_json, write_jsonl
from semgraph.hierarchical_measurement import merge_review_roles
from semgraph.hierarchical_pipeline import (
    advance_hierarchical,
    finalize_hierarchical,
    prepare_hierarchical,
    refine_hierarchical,
)
from semgraph.hierarchical_tools import semantic_payload


PROJECT_ROOT = Path(__file__).resolve().parents[1]
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"


def docx_with_paragraphs(paragraphs):
    root = ET.Element(W + "document")
    body = ET.SubElement(root, W + "body")
    for text in paragraphs:
        paragraph = ET.SubElement(body, W + "p")
        run = ET.SubElement(paragraph, W + "r")
        for piece in re.split(r"([\t\n])", text):
            if piece in ("\t", "\n"):
                ET.SubElement(run, W + ("tab" if piece == "\t" else "br"))
            elif piece:
                ET.SubElement(run, W + "t", {XML_SPACE: "preserve"}).text = piece
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as package:
        package.writestr("word/document.xml", ET.tostring(root, encoding="utf-8"))
    return stream.getvalue()


@pytest.fixture
def prepared(tmp_path):
    source_paragraphs = [
        ["  Dr. Lee met guards.  Food goes to families.\t", "", "\t \n",
         "Mayor requests jobs. Refugees request safety."],
        ["Camp guards request compensation. Distribution requires assessment.",
         "Aid policy concerns families. Market prices affect food."],
    ]
    archive = tmp_path / "documents.zip"
    with zipfile.ZipFile(archive, "w") as package:
        for i, paragraphs in enumerate(source_paragraphs, 1):
            package.writestr(f"Folder/source-{i}.docx", docx_with_paragraphs(paragraphs))
    config = {
        "seed": 42,
        "topics": {"count": 2, "iterations": 2, "max_features": 50,
                   "keywords_per_sentence": 3, "max_fit_paragraphs_per_doc": 10},
        "exploration": {"budget": 2, "review_batch_size": 9, "max_pending_per_scope": 4},
        "semantics": {"prompt_dir": str(PROJECT_ROOT / "prompts/hierarchy")},
    }
    path = tmp_path / "hierarchy.yaml"
    path.write_text(yaml.safe_dump(config), encoding="utf-8")
    run = tmp_path / "prepared"
    result = prepare_hierarchical(archive, path, run)
    return {"run": run, "config_path": path, "config": config,
            "source_paragraphs": source_paragraphs, "manifest": result}


def review_for(task, status="reviewed"):
    return {
        "pair_id": task["pair_id"], "status": status,
        "relation_type": "contextual_link" if status == "reviewed" else "none",
        "direction": "symmetric" if status == "reviewed" else "none",
        "assertor": "Synthetic integration fixture",
        "scope": "The two current fixture sentence endpoints only",
        "evidence": ([{"sentence_id": task[end]["id"], "quote": task[end]["text"]}
                      for end in ("source", "target")] if status == "reviewed" else []),
        "rationale": "Fixture relationship for state-transition validation, not semantic accuracy.",
        "reviewer": "synthetic_integration_fixture", "independence": "not_applicable",
    }


def measurement_fixture():
    probe = {"probe_id": "p", "variable_nodes": ["a"], "fixed_nodes": [],
             "intervention_mode": "hide", "background_protocol": [{"id": "null"}],
             "question": "Does current fixture evidence require assessment?",
             "support_rule": "Fixture statement explicitly requires assessment.",
             "refutation_rule": "Fixture statement explicitly denies the requirement.",
             "limits": "Structural test fixture, not model-quality evaluation."}
    contract = {k: probe[k] for k in ("question", "support_rule", "refutation_rule", "limits")}
    worlds, semantic, validity = [], [], []
    for control in (None, "null"):
        for bit in ("0", "1"):
            wid = ("raw" if control is None else "control") + "-" + bit
            text = ("[a | fixture source | direct] Assessment is required before distribution."
                    if bit == "1" and control is None else
                    "[a | hypothetical fixture | modified] A market survey is unrelated to distribution."
                    if bit == "1" else "Selected fixture evidence scope: no cards.")
            worlds.append({"world_id": wid, "probe_id": "p", "mask": bit,
                           "control_id": control, "text": text, "probe": deepcopy(contract)})
            positive = bit == "1" and control is None
            semantic.append({"world_id": wid, "support": int(positive), "refutation": 0,
                             "evidence": ([{"channel": "support", "card_id": "a",
                                            "quote": "Assessment is required"}] if positive else []),
                             "rationale": "Explicit synthetic integration fixture label.",
                             "reviewer": "synthetic_semantic_fixture", "independence": "not_applicable"})
            validity.append({"world_id": wid, "edit_valid": True,
                             "background_valid": True if control is not None else None,
                             "rationale": "Explicit synthetic edit-validity fixture.",
                             "reviewer": "synthetic_edit_fixture", "independence": "not_applicable"})
    return probe, worlds, semantic, validity


def test_prepare_respects_total_budget_even_when_initial_batch_is_larger(prepared):
    run = prepared["run"]
    selected = read_jsonl(run / "exploration.jsonl")
    tasks = read_jsonl(run / "review_queue.jsonl")
    assert len(selected) == len(tasks) == prepared["config"]["exploration"]["budget"] == 2
    assert {r["pair_id"] for r in selected} == {r["pair_id"] for r in tasks}
    assert prepared["manifest"]["initial_review_tasks"] == 2


def test_prepare_keeps_docx_whitespace_empty_paragraphs_and_original_offsets(prepared):
    run = prepared["run"]
    sources = json.loads((run / "sources/sources.json").read_text(encoding="utf-8"))
    graph = json.loads((run / "hierarchy.json").read_text(encoding="utf-8"))
    for actual, expected in zip(sources, prepared["source_paragraphs"]):
        assert [p["text"] for p in actual["paragraphs"]] == expected
    paragraph = next(n for n in graph["nodes"] if n["id"] == "d01:p001")
    assert paragraph["text"] == "  Dr. Lee met guards.  Food goes to families.\t"
    first = next(n for n in graph["nodes"] if n["id"] == "d01:p001:s001")
    assert first["start"] == 2
    assert first["text"] == paragraph["text"][first["start"]:first["end"]] == "Dr. Lee met guards."
    blank_nodes = [n for n in graph["nodes"] if n["type"] == "paragraph" and not n["text"].strip()]
    assert [n["text"] for n in blank_nodes] == ["", "\t \n"]
    assert not any(n["type"] == "sentence" and n["parent_id"] in {p["id"] for p in blank_nodes}
                   for n in graph["nodes"])
    assert graph["coverage"]["uncovered_nonwhitespace"] == graph["coverage"]["exact_offset_errors"] == 0


def test_duplicate_relation_records_in_one_import_cannot_silently_overwrite(prepared, tmp_path):
    run = prepared["run"]
    task = read_jsonl(run / "review_queue.jsonl")[0]
    one, conflicting = review_for(task), review_for(task, "unresolved")
    path = tmp_path / "duplicate-reviews.jsonl"
    write_jsonl(path, [one, conflicting])
    output = tmp_path / "must-not-exist"
    with pytest.raises(ValueError, match="Duplicate pair review"):
        advance_hierarchical(run, output, [path], next_batch=0)
    assert not output.exists()
    assert not (run / "relations.json").exists()


def test_retracting_review_removes_reward_and_restores_all_pending_counts(prepared, tmp_path):
    run = prepared["run"]
    task = read_jsonl(run / "review_queue.jsonl")[0]
    initial = tmp_path / "observed.jsonl"
    write_jsonl(initial, [review_for(task)])
    observed = tmp_path / "observed-run"
    advance_hierarchical(run, observed, [initial], next_batch=0)
    before = json.loads((observed / "exploration_summary.json").read_text(encoding="utf-8"))
    assert before["observed_reviews"] == 1 and before["selected_without_review"] == 1
    correction = tmp_path / "retracted.jsonl"
    write_jsonl(correction, [review_for(task, "unresolved")])
    corrected = tmp_path / "corrected-run"
    advance_hierarchical(observed, corrected, [correction], next_batch=0)
    state = json.loads((corrected / "explorer_state.json").read_text(encoding="utf-8"))
    summary = json.loads((corrected / "exploration_summary.json").read_text(encoding="utf-8"))
    assert state["feedback"] == {}
    assert len(state["selected"]) == 2
    assert all(r["reward_status"] == "unreviewed" and r["observed_reward"] is None
               for r in state["selected"].values())
    assert summary["observed_reviews"] == 0 and summary["selected_without_review"] == 2
    assert sum(s["observed"] for s in summary["strata"].values()) == 0
    assert sum(s["pending"] for s in summary["strata"].values()) == 2
    assert json.loads((corrected / "relations.json").read_text(encoding="utf-8"))[0]["status"] == "unresolved"


@pytest.mark.parametrize("section", ["parsing", "topics", "seed"])
def test_advance_rejects_reusing_indices_after_parser_topic_or_seed_change(prepared, tmp_path, section):
    config = deepcopy(prepared["config"])
    if section == "parsing":
        config[section] = {"language": "de"}
    elif section == "topics":
        config[section]["count"] = 3
    else:
        config[section] = 19
    path = tmp_path / "changed.yaml"
    path.write_text(yaml.safe_dump(config), encoding="utf-8")
    output = tmp_path / "must-not-reuse-index"
    with pytest.raises(ValueError, match="fresh prepare"):
        advance_hierarchical(prepared["run"], output, [], config_path=path, next_batch=0)
    assert not output.exists()


def test_semantic_payload_removes_structured_treatment_and_answer_leakage():
    _, worlds, _, _ = measurement_fixture()
    current = deepcopy(worlds[0])
    current["probe"]["probe_id"] = "p"
    current["text"] = "HYPOTHETICAL marker remains visible. Only this current text is judged."
    current.update(mask="MASK_LEAK_SENTINEL", expected_label="ANSWER_LEAK_SENTINEL",
                   original_same_mask_text="ORIGINAL_LEAK_SENTINEL",
                   support_terms=[["FORMULA_LEAK_SENTINEL"]])
    current["probe"].update(background_protocol=[{"patches": ["PATCH_LEAK_SENTINEL"]}],
                            expected_support="NESTED_ANSWER_LEAK_SENTINEL")
    before = deepcopy(current)
    payload = semantic_payload(current)
    serialized = json.dumps(payload)
    assert "LEAK_SENTINEL" not in serialized
    assert payload["text"] == current["text"]
    assert "HYPOTHETICAL" in payload["text"]
    assert payload["probe"]["question"] == current["probe"]["question"]
    assert current == before


@pytest.mark.parametrize("role,mutation", [
    ("semantic", "missing"), ("validity", "missing"),
    ("semantic", "obsolete"), ("validity", "obsolete"),
    ("semantic", "duplicate"), ("validity", "duplicate"),
])
def test_separate_roles_must_cover_exact_current_cohort(role, mutation):
    _, worlds, semantic, validity = measurement_fixture()
    records = semantic if role == "semantic" else validity
    if mutation == "missing":
        records.pop()
    elif mutation == "obsolete":
        records[0]["world_id"] = "superseded-world-not-current"
    else:
        records.append(deepcopy(records[0]))
    with pytest.raises(ValueError, match="cohort|Duplicate review role"):
        merge_review_roles(worlds, semantic, validity)


def test_finalized_run_forks_without_graph_and_reuses_canonical_measurements(prepared, tmp_path):
    run = prepared["run"]
    probe, worlds, semantic, validity = measurement_fixture()
    reviews = merge_review_roles(worlds, semantic, validity)
    assert all(r["validity_reviewer"] == "synthetic_edit_fixture" for r in reviews)
    write_json(run / "probes.json", [probe])
    cohort = tmp_path / "current-worlds.jsonl"
    judgments = tmp_path / "current-judgments.jsonl"
    write_jsonl(cohort, worlds)
    write_jsonl(judgments, reviews)
    first = finalize_hierarchical(run, cohort, [judgments])
    assert first["worlds"] == first["reviewed_worlds"] == 4
    assert first["identified_effect_records"] == 2
    original_inputs = (run / "measurement_inputs.jsonl").read_bytes()
    original_reviews = (run / "measurement_review_inputs.jsonl").read_bytes()
    original_graph = (run / "graph.json").read_bytes()
    successor = tmp_path / "continued"
    advance_hierarchical(run, successor, [], next_batch=0)
    assert not (successor / "graph.json").exists()
    assert not (successor / "index.html").exists()
    assert not (successor / "validation.json").exists()
    assert (successor / "measurement_inputs.jsonl").read_bytes() == original_inputs
    assert (successor / "measurement_review_inputs.jsonl").read_bytes() == original_reviews
    second = finalize_hierarchical(successor)
    assert second["worlds"] == second["reviewed_worlds"] == 4
    assert second["identified_effect_records"] == first["identified_effect_records"]
    assert {w["world_id"] for w in read_jsonl(successor / "worlds.jsonl")} == {w["world_id"] for w in worlds}
    effects = read_jsonl(successor / "effects.jsonl")
    assert next(e for e in effects if e["channel"] == "support")["residual_effect"] == 1
    assert (run / "graph.json").read_bytes() == original_graph


def test_refined_retained_relation_has_registry_and_can_advance(prepared,tmp_path):
    from itertools import combinations
    from semgraph.exploration import CandidateSpace
    base=prepared["run"];h=json.loads((base/"hierarchy.json").read_text(encoding="utf-8"))
    sentences=[n for n in h["nodes"] if n["type"]=="sentence"]
    space=CandidateSpace(sentences);old_queue=read_jsonl(base/"review_queue.jsonl")
    queued={t["pair_id"] for t in old_queue};lookup={s["id"]:s for s in sentences}
    pair=next(space.pair_record(a,b) for a,b in combinations(lookup,2) if space.pair_record(a,b)["pair_id"] not in queued)
    task={"pair_id":pair["pair_id"],"source":lookup[pair["source"]],"target":lookup[pair["target"]]}
    row=review_for(task);row.update(source=pair["source"],target=pair["target"])
    write_json(base/"relations.json",[row]);finalize_hierarchical(base)
    refined=tmp_path/"refined"
    report=refine_hierarchical(base,prepared["config_path"].parent/"documents.zip",prepared["config_path"],refined)
    assert report["transfer"]["retained_review_registry"]==1
    registry={t["pair_id"] for t in read_jsonl(refined/"review_queue.jsonl")}
    assert pair["pair_id"] in registry
    continued=tmp_path/"refined_continued"
    assert advance_hierarchical(refined,continued,[],next_batch=0)["reviews"]==1
    assert not (continued/"graph.json").exists()
