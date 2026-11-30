import json
import os
from pathlib import Path
import subprocess
import sys
from copy import deepcopy

import pytest

from semgraph.graded_argument_instances import project_argument_instances


def span(sentence, quote):
    start = sentence["text"].index(quote)
    return {
        "sentence_id": sentence["id"], "start": start,
        "end": start + len(quote), "quote": quote,
    }


@pytest.fixture
def graph():
    source = {"id": "buyer", "text": "Buyer: I reject Friday. 🚚 I reject Monday."}
    target = {"id": "terms", "text": "Friday delivery is permitted. Monday delivery is permitted."}
    constraints = {
        "id": "policy",
        "text": "Friday approval requires a receipt. Monday approval requires a signature.",
    }
    source["propositions"] = [
        {"speaker": "Buyer", "evidence": [span(source, quote)], "conditions": []}
        for quote in ("I reject Friday.", "I reject Monday.")
    ]
    target["propositions"] = [
        {
            "evidence": [span(target, f"{day} delivery is permitted.")],
            "conditions": [{"sentence_id": "policy", "quote": rule}],
        }
        for day, rule in (
            ("Friday", "Friday approval requires a receipt."),
            ("Monday", "Monday approval requires a signature."),
        )
    ]
    functions = [
        {
            "function_id": f"function-{day}",
            "function_type": "rejection",
            "source_sentence_id": "buyer",
            "target_sentence_ids": ["terms"],
            "scope_sentence_ids": ["buyer", "terms"],
            "source_quote": f"I reject {day}.",
            "condition_quotes": [],
            "status": "resolved",
            "speaker_resolution": "resolved",
            "speaker": "Buyer",
            "speaker_evidence": [span(source, "Buyer")],
        }
        for day in ("Friday", "Monday")
    ]
    edge = {
        "edge_id": "pair-x:0",
        "pair_id": "pair-x",
        "source": "terms",
        "target": "buyer",
        "relation_type": "correction",
        "direction": "target_to_source",
        "assertor": "Buyer",
        "status": "reviewed",
        "resolution_status": "resolved",
        "scope_sentence_ids": ["buyer", "terms"],
        "evidence": [span(source, "I reject Monday."), span(target, "Monday delivery is permitted.")],
    }
    return {
        "sentences": [source, target, constraints],
        "functions": functions,
        "semantic_edges": [edge],
    }


def instance_named(graph, identity):
    return next(item for item in project_argument_instances(graph) if item["id"] == identity)


def test_projection_keeps_direction_anchors_conditions_and_exact_actor_evidence(graph):
    pristine = deepcopy(graph)
    edge = instance_named(graph, "relation:pair-x:0")
    assert graph == pristine
    assert (edge["from"], edge["to"], edge["type"], edge["directed"]) == (
        "buyer", "terms", "correction", True,
    )
    assert (edge["status"], edge["relation_id"], edge["pair_id"]) == ("resolved", "pair-x:0", "pair-x")
    source, target, policy = graph["sentences"]
    assert edge["source_anchor"] == span(source, "I reject Monday.")
    assert edge["target_anchor"] == span(target, "Monday delivery is permitted.")
    assert edge["actor"] == "Buyer"
    assert edge["actor_evidence"] == [span(source, "Buyer")]
    assert edge["conditions"] == [
        {**span(policy, "Monday approval requires a signature."), "applies_to": "target"},
    ]
    assert edge["scope_ids"] == edge["evidence_ids"] == ["buyer", "policy", "terms"]
    reordered = {**graph, "sentences": list(reversed(graph["sentences"])),
                 "functions": list(reversed(graph["functions"])),
                 "semantic_edges": list(reversed(graph["semantic_edges"]))}
    assert project_argument_instances(reordered) == project_argument_instances(graph)


def test_parallel_legacy_rejections_preserve_act_anchors_without_inventing_argument_targets(graph):
    first = instance_named(graph, "function:function-Friday:terms")
    second = instance_named(graph, "function:function-Monday:terms")
    assert first["source_anchor"]["quote"] == "I reject Friday."
    assert second["source_anchor"]["quote"] == "I reject Monday."
    for row in (first, second):
        assert row["target_kind"] == "unknown"
        assert "target_anchor" not in row
        assert row["status"] == "resolved"
        assert row["conditions"] == []
        assert "policy" in row["scope_ids"]
        assert row["actor_evidence"] == [span(graph["sentences"][0], "Buyer")]


def test_explicit_type_conditions_stay_attached_to_the_correct_endpoint(graph):
    source, target, policy = graph["sentences"]
    monday = graph["functions"][1]
    monday["scope_sentence_ids"].append("policy")
    monday["condition_quotes"] = ["Friday approval requires a receipt."]
    monday["argument_target"] = {
        "kind": "inference", "anchor": span(target, "Monday delivery is permitted."),
    }
    row = instance_named(graph, "function:function-Monday:terms")
    assert row["target_kind"] == "inference"
    assert row["target_annotation_origin"] == "source_record"
    assert row["source_anchor"] == span(source, "I reject Monday.")
    assert row["conditions"] == [
        {**span(policy, "Friday approval requires a receipt."), "applies_to": "source"},
        {**span(policy, "Monday approval requires a signature."), "applies_to": "target"},
    ]


def test_target_annotation_is_bound_to_both_exact_endpoints(graph):
    source, target, _ = graph["sentences"]
    annotation = {
        "id": "function:function-Monday:terms",
        "from": "buyer", "to": "terms",
        "source_anchor": span(source, "I reject Monday."),
        "argument_target": {
            "kind": "premise", "anchor": span(target, "Monday delivery is permitted."),
        },
    }
    projected = project_argument_instances(graph, [annotation])
    row = next(item for item in projected if item["id"] == annotation["id"])
    assert row["target_annotation_origin"] == "target_annotations"
    assert row["target_kind"] == "premise"
    assert [condition["applies_to"] for condition in row["conditions"]] == ["target"]
    mismatched = {**annotation, "source_anchor": span(source, "I reject Friday.")}
    with pytest.raises(ValueError, match="does not match its exact instance"):
        project_argument_instances(graph, [mismatched])


def test_ambiguity_keeps_an_unassigned_dependency_and_invalid_evidence_is_unresolved(graph):
    _, target, _ = graph["sentences"]
    target["propositions"].append(deepcopy(target["propositions"][1]))
    edge = instance_named(graph, "relation:pair-x:0")
    assert edge["status"] == "resolved"
    assert "target_anchor" not in edge
    assert edge["conditions"] == []
    assert "policy" in edge["evidence_ids"]

    graph["semantic_edges"][0]["evidence"][1]["end"] -= 1
    edge = instance_named(graph, "relation:pair-x:0")
    assert edge["status"] == "unresolved"


def test_cli_emits_a_new_graph_without_replacing_its_source(graph, tmp_path):
    project = Path(__file__).resolve().parents[1]
    original = tmp_path / "graph.json"
    original.write_text(json.dumps(graph), encoding="utf-8")
    original_bytes = original.read_bytes()
    output = tmp_path / "projected.json"
    command = [
        sys.executable, str(project / "scripts/project_graded_argument_instances.py"),
        "--graph", str(original), "--output", str(output),
    ]
    env = {**os.environ, "PYTHONPATH": str(project / "src")}
    subprocess.run(command, env=env, check=True, capture_output=True)
    assert original.read_bytes() == original_bytes
    result = json.loads(output.read_text(encoding="utf-8"))
    assert result.pop("argument_instances") == project_argument_instances(graph)
    assert result == graph
    repeated = subprocess.run(command, env=env, check=False, capture_output=True)
    assert repeated.returncode != 0
    assert original.read_bytes() == original_bytes
