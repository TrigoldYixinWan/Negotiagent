"""Explicit configuration registry and read-only downstream change planning.

A change plan is advisory dependency analysis, not a partial-execution engine.
All actual executions use a new run directory.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

from .artifacts import fingerprint
from .config import ModelConfig, PipelineConfig, TASKS, load_config, resolve_prompts_dir

REGISTRY_PATH = Path(__file__).resolve().parents[2] / "design_registry.yaml"
_MISSING = object()


def _flatten(value: Any, prefix: str = "") -> dict[str, Any]:
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for key, child in value.items():
            result.update(_flatten(child, f"{prefix}.{key}" if prefix else key))
        return result
    return {prefix: value}


def configuration_paths() -> set[str]:
    """Every current leaf, including fields of the optional escalation model."""
    defaults = PipelineConfig().model_dump(mode="json")
    paths = set(_flatten(defaults))
    paths.update("models.escalation." + key for key in _flatten(ModelConfig().model_dump(mode="json")))
    return paths


def _ordered_stages(dependencies: dict[str, list[str]]) -> list[str]:
    """Topological order while preserving registry order for independent nodes."""
    ordered: list[str] = []
    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(stage: str) -> None:
        if stage in visiting:
            raise ValueError("Stage dependency graph contains a cycle")
        if stage in visited:
            return
        if stage not in dependencies:
            raise ValueError(f"Unknown dependency stage: {stage}")
        visiting.add(stage)
        for parent in dependencies[stage]:
            visit(parent)
        visiting.remove(stage)
        visited.add(stage)
        ordered.append(stage)

    for stage in dependencies:
        visit(stage)
    return ordered


def downstream_stages(stages: list[str], dependencies: dict[str, list[str]]) -> list[str]:
    """Include each changed stage and every dependent downstream stage."""
    ordered = _ordered_stages(dependencies)
    unknown = set(stages) - set(dependencies)
    if unknown:
        raise ValueError("Unknown changed stages: " + ", ".join(sorted(unknown)))
    affected = set(stages)
    for stage in ordered:
        if any(parent in affected for parent in dependencies[stage]):
            affected.add(stage)
    return [stage for stage in ordered if stage in affected]


def describe_designs() -> dict[str, Any]:
    """Return explicit knobs, defaults, rationale and complete downstream impact.

    Completeness is checked against the *current* typed defaults every time.
    A newly added config field must be classified before this command succeeds.
    """
    raw = yaml.safe_load(REGISTRY_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or raw.get("schema_version") != "1":
        raise ValueError("Unsupported design registry schema")
    dependencies = raw.get("stage_dependencies")
    designs = raw.get("designs")
    if not isinstance(dependencies, dict) or not isinstance(designs, list):
        raise ValueError("Registry requires stage_dependencies and designs")
    for stage, parents in dependencies.items():
        if not isinstance(stage, str) or not isinstance(parents, list) or any(not isinstance(p, str) for p in parents):
            raise ValueError("Stage dependencies must be stage-to-parent-list mappings")
        if len(parents) != len(set(parents)):
            raise ValueError("Stage dependencies must not contain duplicate parents")
    ordered = _ordered_stages(dependencies)
    if set(TASKS) - set(ordered):
        raise ValueError("Registry must include every semantic task in the dependency graph")
    required_fields = {"path", "description", "risk", "sensitivity", "rationale", "direct_stages", "adjustable"}
    index: dict[str, dict[str, Any]] = {}
    defaults = _flatten(PipelineConfig().model_dump(mode="json"))
    enabled_model_defaults = _flatten(ModelConfig().model_dump(mode="json"))
    for item in designs:
        if not isinstance(item, dict) or set(item) != required_fields:
            raise ValueError("Each design must contain exactly: " + ", ".join(sorted(required_fields)))
        key = item["path"]
        if not isinstance(key, str) or key in index:
            raise ValueError(f"Duplicate or invalid design path: {key}")
        if item["risk"] not in {"low", "medium", "high"}:
            raise ValueError(f"Invalid risk classification for {key}")
        if item["sensitivity"] not in {"operational", "coverage", "measurement", "schema"}:
            raise ValueError(f"Invalid sensitivity classification for {key}")
        if any(not isinstance(item[name], str) or not item[name].strip() for name in ("description", "rationale")):
            raise ValueError(f"Design {key} needs a description and rationale")
        if type(item["adjustable"]) is not bool:
            raise ValueError(f"Design {key} adjustable must be a boolean")
        seeds = item["direct_stages"]
        if not isinstance(seeds, list) or not seeds or any(not isinstance(s, str) for s in seeds):
            raise ValueError(f"Design {key} needs affected stage names")
        detail = dict(item)
        detail["default"] = defaults.get(key)
        if key.startswith("models.escalation."):
            detail["default_when_enabled"] = enabled_model_defaults[key.removeprefix("models.escalation.")]
        detail["stages_to_rerun"] = downstream_stages(seeds, dependencies)
        index[key] = detail
    expected = configuration_paths()
    missing, extra = expected - set(index), set(index) - expected
    if missing or extra:
        raise ValueError(
            "Design registry coverage mismatch; unclassified="
            + repr(sorted(missing)) + "; obsolete=" + repr(sorted(extra))
        )
    return {
        "schema_version": "1",
        "registry_path": str(REGISTRY_PATH.resolve()),
        "stage_dependencies": dependencies,
        "stage_order": ordered,
        "designs": [index[key] for key in sorted(index)],
        "execution_policy": "Always create a new run. Stage impacts do not implement partial reruns.",
    }


def _diff_values(before: Any, after: Any, prefix: str = "") -> list[tuple[str, Any, Any]]:
    if isinstance(before, dict) and isinstance(after, dict):
        rows: list[tuple[str, Any, Any]] = []
        for key in sorted(set(before) | set(after)):
            rows.extend(_diff_values(before.get(key, _MISSING), after.get(key, _MISSING),
                                     f"{prefix}.{key}" if prefix else key))
        return rows
    if before is not _MISSING and after is not _MISSING and before == after:
        return []
    # Optional escalation changes are represented by the optional parent;
    # changes inside an already-enabled model are represented by exact leaves.
    if prefix == "models.escalation":
        return [(prefix, before, after)]
    if isinstance(before, dict) or isinstance(after, dict):
        rows = []
        old = before if isinstance(before, dict) else {}
        new = after if isinstance(after, dict) else {}
        for key in sorted(set(old) | set(new)):
            rows.extend(_diff_values(old.get(key, _MISSING), new.get(key, _MISSING),
                                     f"{prefix}.{key}" if prefix else key))
        return rows
    return [(prefix, before, after)]


def _display(value: Any) -> Any:
    return {"state": "absent_in_snapshot"} if value is _MISSING else value


def _read_json_mapping(path: Path) -> dict[str, Any]:
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise ValueError(f"Expected an object in {path.name}")
    return value


def plan_change(
    baseline_run: Path,
    config_path: Path,
    overrides: list[str] | None = None,
) -> dict[str, Any]:
    """Compare configuration snapshots and prompt contents, without mutations."""
    baseline_run = Path(baseline_run).resolve()
    config_path = Path(config_path).resolve()
    registry = describe_designs()
    index = {item["path"]: item for item in registry["designs"]}
    dependencies = registry["stage_dependencies"]
    before = _read_json_mapping(baseline_run / "config_snapshot.json")
    if before.get("schema_version") != "1":
        raise ValueError("Baseline config snapshot has an unsupported schema version")
    unknown_baseline = set(_flatten(before)) - configuration_paths()
    if unknown_baseline:
        raise ValueError("Baseline contains unclassified settings: " + ", ".join(sorted(unknown_baseline)))
    baseline_prompts = _read_json_mapping(baseline_run / "prompt_manifest.json")
    current = load_config(config_path, overrides=overrides)
    after = current.model_dump(mode="json")
    config_changes: list[dict[str, Any]] = []
    seeds: set[str] = set()
    for key, old, new in _diff_values(before, after):
        if key not in index:
            raise ValueError(f"Changed setting lacks a registry entry: {key}")
        design = index[key]
        seeds.update(design["direct_stages"])
        config_changes.append({
            "path": key, "before": _display(old), "after": _display(new),
            "risk": design["risk"], "sensitivity": design["sensitivity"],
            "rationale": design["rationale"],
            "stages_to_rerun": design["stages_to_rerun"],
        })
    prompts_dir = resolve_prompts_dir(config_path, current)
    prompt_changes: list[dict[str, Any]] = []
    prompt_relocations: list[dict[str, Any]] = []
    for task in TASKS:
        path = prompts_dir / (task + ".md")
        text = path.read_text(encoding="utf-8")
        digest = fingerprint(text)
        old = baseline_prompts.get(task, {})
        if not isinstance(old, dict):
            raise ValueError(f"Malformed baseline prompt entry: {task}")
        if old.get("sha256") != digest:
            seeds.add(task)
            prompt_changes.append({
                "task": task, "path": str(path.resolve()),
                "before_sha256": old.get("sha256"), "after_sha256": digest,
                "risk": "high", "sensitivity": "measurement",
                "rationale": "Prompt/example changes define a new stage protocol; never mix old and new score corners.",
                "stages_to_rerun": downstream_stages([task], dependencies),
            })
        elif old.get("path") and str(path.resolve()) != old.get("path"):
            prompt_relocations.append({"task": task, "before_path": old["path"], "after_path": str(path.resolve())})
    affected = downstream_stages(list(seeds), dependencies) if seeds else []
    changed = bool(config_changes or prompt_changes)
    return {
        "schema_version": "1",
        "baseline_run": str(baseline_run),
        "candidate_config": str(config_path),
        "config_changes": config_changes,
        "prompt_changes": prompt_changes,
        "prompt_relocations_without_content_change": prompt_relocations,
        "affected_stages": affected,
        "new_run_required": changed,
        "cache_invalidation": {
            "affected_stages": affected,
            "policy": "Do not reuse semantic cache entries across changed protocols.",
            "cross_run_cache_reuse_supported": False,
        },
        "recommendation": (
            "Create a new output directory and run the complete pipeline; the affected-stage list is advisory, not partial execution."
            if changed else
            "No declared configuration or prompt-content changes detected; this does not validate input, code or environment identity."
        ),
        "limitations": [
            "Input-document and code changes are outside this comparison and require their own new run.",
            "Resolved model/endpoint or credential changes behind identical environment references are not inferred here; inspect recorded provider identities.",
            "Stage impact is conservative dependency analysis, not an assurance of equal semantic quality.",
            "Baseline files are never edited; this function only reads snapshots and current prompt assets.",
        ],
    }

