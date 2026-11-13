"""Dependency-aware adjustment tracking without modifying prior runs."""
import json
from pathlib import Path

import pytest
import yaml

from semgraph.artifacts import fingerprint
from semgraph.config import PipelineConfig, TASKS, load_config
import semgraph.tuning as tuning


def baseline(tmp_path):
    config_path = tmp_path / "config.yaml"
    prompts = tmp_path / "prompts"
    prompts.mkdir()
    for task in TASKS:
        (prompts / (task + ".md")).write_text(
            "English instructions for " + task + ".\n", encoding="utf-8"
        )
    config_path.write_text("prompts_dir: prompts\n", encoding="utf-8")
    config = load_config(config_path)
    run = tmp_path / "baseline"
    run.mkdir()
    (run / "config_snapshot.json").write_text(
        json.dumps(config.model_dump(mode="json"), indent=2), encoding="utf-8"
    )
    manifest = {
        task: {
            "sha256": fingerprint((prompts / (task + ".md")).read_text(encoding="utf-8")),
            "path": str((prompts / (task + ".md")).resolve()),
        }
        for task in TASKS
    }
    (run / "prompt_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (run / "keep_me.txt").write_text("Immutable evidence\n", encoding="utf-8")
    return run, config_path, prompts


def snapshot_bytes(root):
    return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*") if path.is_file()}


def test_registry_covers_every_current_config_leaf_and_optional_model():
    registry = tuning.describe_designs()
    by_path = {entry["path"]: entry for entry in registry["designs"]}
    assert set(by_path) == tuning.configuration_paths()
    assert "models.escalation" in by_path
    assert "models.escalation.temperature" in by_path
    assert by_path["models.escalation.temperature"]["default"] is None
    assert by_path["models.escalation.temperature"]["default_when_enabled"] == 0.0
    assert by_path["schema_version"]["adjustable"] is False
    for item in by_path.values():
        assert item["description"] and item["rationale"]
        assert item["direct_stages"] and item["stages_to_rerun"]
        assert set(item["direct_stages"]).issubset(item["stages_to_rerun"])


def test_new_config_default_must_be_explicitly_classified(monkeypatch):
    class ExtendedConfig(PipelineConfig):
        new_semantic_knob: bool = True
    monkeypatch.setattr(tuning, "PipelineConfig", ExtendedConfig)
    with pytest.raises(ValueError, match="new_semantic_knob"):
        tuning.describe_designs()


def test_obsolete_registry_entry_is_not_silently_accepted(tmp_path, monkeypatch):
    data = yaml.safe_load(tuning.REGISTRY_PATH.read_text(encoding="utf-8"))
    extra = dict(data["designs"][0], path="removed.setting")
    data["designs"].append(extra)
    path = tmp_path / "registry.yaml"
    path.write_text(yaml.safe_dump(data), encoding="utf-8")
    monkeypatch.setattr(tuning, "REGISTRY_PATH", path)
    with pytest.raises(ValueError, match="obsolete"):
        tuning.describe_designs()


def test_dependency_cycle_is_rejected(tmp_path, monkeypatch):
    data = yaml.safe_load(tuning.REGISTRY_PATH.read_text(encoding="utf-8"))
    data["stage_dependencies"]["ingest"] = ["graph"]
    path = tmp_path / "registry.yaml"
    path.write_text(yaml.safe_dump(data), encoding="utf-8")
    monkeypatch.setattr(tuning, "REGISTRY_PATH", path)
    with pytest.raises(ValueError, match="cycle"):
        tuning.describe_designs()


def test_no_change_detects_prompt_hash_using_canonical_fingerprint(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg)
    assert plan["config_changes"] == []
    assert plan["prompt_changes"] == []
    assert plan["affected_stages"] == []
    assert plan["new_run_required"] is False


def test_max_order_change_only_affects_planning_and_descendants(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg, ["sampling.max_order=2"])
    assert [x["path"] for x in plan["config_changes"]] == ["sampling.max_order"]
    assert plan["affected_stages"] == [
        "planning", "edit_review", "judge", "audit", "effects", "graph", "evaluation"
    ]
    assert "extract" not in plan["affected_stages"]
    assert "controls" not in plan["affected_stages"]
    assert plan["new_run_required"] is True
    assert plan["cache_invalidation"]["cross_run_cache_reuse_supported"] is False


def test_judge_prompt_change_invalidates_full_measurement_protocol(tmp_path):
    run, cfg, prompts = baseline(tmp_path)
    (prompts / "judge.md").write_text("Revised English judgment instructions.\n", encoding="utf-8")
    plan = tuning.plan_change(run, cfg)
    assert plan["config_changes"] == []
    assert [p["task"] for p in plan["prompt_changes"]] == ["judge"]
    assert plan["affected_stages"] == ["judge", "audit", "effects", "graph", "evaluation"]
    assert "normalize" not in plan["affected_stages"]
    assert plan["new_run_required"] is True


def test_control_change_replans_worlds_but_does_not_change_source_extraction(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg, ["background.control_count=1"])
    assert "controls" in plan["affected_stages"]
    assert "planning" in plan["affected_stages"]
    assert "judge" in plan["affected_stages"]
    assert "extract" not in plan["affected_stages"]


def test_cooccurrence_only_changes_candidate_statistics_and_descendants(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg, ["cooccurrence.lowercase=false"])
    assert [item["path"] for item in plan["config_changes"]] == ["cooccurrence.lowercase"]
    assert "candidates" in plan["affected_stages"]
    assert "planning" in plan["affected_stages"]
    assert "extract" not in plan["affected_stages"]


def test_seed_description_does_not_claim_live_model_determinism():
    by_path = {item["path"]: item for item in tuning.describe_designs()["designs"]}
    assert "synthetic" in by_path["seed"]["description"]
    assert "not a live-LLM determinism" in by_path["seed"]["description"]


def test_optional_escalation_toggle_has_its_own_design_entry(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg, ["models.escalation.model=review-fixture"])
    assert [c["path"] for c in plan["config_changes"]] == ["models.escalation"]
    assert plan["config_changes"][0]["before"] is None
    assert plan["config_changes"][0]["after"]["model"] == "review-fixture"
    assert plan["affected_stages"][0] == "judge"


def test_active_escalation_field_changes_are_leaf_specific(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    old = load_config(cfg, ["models.escalation.model=review-fixture"])
    (run / "config_snapshot.json").write_text(json.dumps(old.model_dump(mode="json")), encoding="utf-8")
    plan = tuning.plan_change(run, cfg, [
        "models.escalation.model=review-fixture",
        "models.escalation.temperature=0.2",
    ])
    assert [c["path"] for c in plan["config_changes"]] == ["models.escalation.temperature"]


def test_prompt_relocation_does_not_claim_content_changed(tmp_path):
    run, cfg, prompts = baseline(tmp_path)
    moved = tmp_path / "moved_prompts"
    moved.mkdir()
    for source in prompts.iterdir():
        (moved / source.name).write_bytes(source.read_bytes())
    plan = tuning.plan_change(run, cfg, ["prompts_dir=moved_prompts"])
    assert plan["prompt_changes"] == []
    assert len(plan["prompt_relocations_without_content_change"]) == len(TASKS)
    assert plan["new_run_required"] is True  # Declared asset-source config changed.
    assert plan["config_changes"][0]["path"] == "prompts_dir"


def test_change_plan_is_read_only_even_when_protocol_changes(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    before = snapshot_bytes(run)
    tuning.plan_change(run, cfg, ["review.blind_judgment=false"])
    assert snapshot_bytes(run) == before


def test_unknown_override_fails_without_mutating_baseline(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    before = snapshot_bytes(run)
    with pytest.raises(ValueError, match="Unknown override"):
        tuning.plan_change(run, cfg, ["sampling.typo=2"])
    assert snapshot_bytes(run) == before


def test_environment_input_and_code_limitations_are_explicit(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    plan = tuning.plan_change(run, cfg)
    note = " ".join(plan["limitations"]).lower()
    assert "environment" in note
    assert "input" in note and "code" in note
    assert "partial execution" not in plan["recommendation"].lower()


def test_old_snapshot_cannot_silently_import_unregistered_fields(tmp_path):
    run, cfg, _ = baseline(tmp_path)
    old = json.loads((run / "config_snapshot.json").read_text(encoding="utf-8"))
    old["removed_setting"] = 123
    (run / "config_snapshot.json").write_text(json.dumps(old), encoding="utf-8")
    with pytest.raises(ValueError, match="unclassified"):
        tuning.plan_change(run, cfg)

