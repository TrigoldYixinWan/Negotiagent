"""Compare run artifacts with gold withheld from the execution pipeline.

The evaluator reports missing and unresolved results in the full gold
denominator. Correctness on a measured subset is never labeled full coverage.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any


EFFECT_FIELDS = ("raw_effect", "background_effect", "residual_effect")


def _read_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    rows = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSONL in {path.name} at line {line_number}") from exc
        if not isinstance(row, dict):
            raise ValueError(f"Expected object in {path.name} at line {line_number}")
        rows.append(row)
    return rows


def _ids(value: Any) -> tuple[str, ...]:
    if not isinstance(value, list) or any(not isinstance(v, str) for v in value):
        raise ValueError("Unit identifiers must be a list of strings")
    if len(set(value)) != len(value):
        raise ValueError("Duplicate unit identifiers are not a distinct coalition")
    return tuple(sorted(value))


def _response_key(row: dict) -> tuple:
    return row["doc_id"], row["probe_id"], _ids(row["present_units"])


def _effect_key(row: dict) -> tuple:
    return (row["doc_id"], row["probe_id"], _ids(row["members"]),
            _ids(row["context_visible"]), row["channel"])


def _finite(value: Any) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def _binary(value: Any) -> bool:
    return type(value) is int and value in (0, 1)


def _ratio(numerator: int | float, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


def _state(support: int, refutation: int) -> str:
    return {(1, 0): "support_only", (0, 1): "refutation_only",
            (1, 1): "both", (0, 0): "neither"}[support, refutation]


def _group(rows: list[dict], key_function) -> dict[tuple, list[dict]]:
    grouped: dict[tuple, list[dict]] = {}
    for row in rows:
        grouped.setdefault(key_function(row), []).append(row)
    return grouped


def _signature(row: dict, fields: tuple[str, ...]) -> tuple:
    # Serialize non-scalar malformed values so duplicate conflict detection
    # remains deterministic rather than crashing on a list/dict value.
    return tuple(json.dumps(row.get(field), sort_keys=True) for field in fields)


def evaluate_run(run_dir: Path, gold_path: Path) -> dict:
    """Return explicit coverage, correctness and finite-effect error metrics.

    Only real-world response records (control_id is null) are matched. Duplicate
    matching predictions are folded, while conflicting duplicates are marked
    ambiguous instead of selecting an arbitrary protocol's prediction.
    """
    run_dir = Path(run_dir)
    gold = json.loads(Path(gold_path).read_text(encoding="utf-8"))
    expected_responses: dict[tuple, dict] = {}
    expected_effects: dict[tuple, dict] = {}
    for document in gold["documents"]:
        for response in document.get("responses", []):
            row = {**response, "doc_id": document["doc_id"]}
            key = _response_key(row)
            if key in expected_responses:
                raise ValueError("Duplicate response key in gold")
            if not all(_binary(row[c]) for c in ("support", "refutation")):
                raise ValueError("Gold responses must contain integer binary labels")
            expected_responses[key] = row
        for effect in document.get("effects", []):
            row = {**effect, "doc_id": document["doc_id"]}
            key = _effect_key(row)
            if key in expected_effects:
                raise ValueError("Duplicate effect key in gold")
            if not all(_finite(row[f]) for f in EFFECT_FIELDS):
                raise ValueError("Gold effects must contain finite numeric labels")
            expected_effects[key] = row

    all_responses = _read_jsonl(run_dir / "responses.jsonl")
    real_rows = [row for row in all_responses if row.get("control_id") is None]
    observed_responses = _group(real_rows, _response_key)
    observed_effects = _group(_read_jsonl(run_dir / "effects.jsonl"), _effect_key)
    resolved = correct = ambiguous = unresolved = measured = 0
    failures = []
    confusion: dict[str, dict[str, int]] = {}
    channel_metrics = {c: {"resolved": 0, "correct": 0, "true_positive": 0,
                           "true_negative": 0, "false_positive": 0,
                           "false_negative": 0}
                       for c in ("support", "refutation")}
    for key, expected in expected_responses.items():
        records = observed_responses.get(key, [])
        expected_state = _state(expected["support"], expected["refutation"])
        observed_state = "missing"
        error = None
        if records:
            measured += 1
            signatures = {_signature(r.get("response") or {}, ("support", "refutation")) for r in records}
            if len(signatures) > 1:
                ambiguous += 1
                observed_state = "ambiguous"
                error = "conflicting_duplicate_predictions"
            else:
                response = records[0].get("response") or {}
                for channel in channel_metrics:
                    actual = response.get(channel)
                    if _binary(actual):
                        metrics = channel_metrics[channel]
                        metrics["resolved"] += 1
                        target = expected[channel]
                        metrics["correct"] += int(actual == target)
                        category = ("true_" if actual == target else "false_") + ("positive" if actual == 1 else "negative")
                        metrics[category] += 1
                if all(_binary(response.get(c)) for c in channel_metrics):
                    resolved += 1
                    observed_state = _state(response["support"], response["refutation"])
                    correct += int(observed_state == expected_state)
                    if observed_state != expected_state:
                        error = "wrong_four_state_prediction"
                else:
                    unresolved += 1
                    observed_state = "unresolved"
                    error = "unresolved_or_invalid_channel"
        else:
            error = "missing_prediction"
        row = confusion.setdefault(expected_state, {})
        row[observed_state] = row.get(observed_state, 0) + 1
        if error:
            failures.append({"doc_id": key[0], "probe_id": key[1], "present_units": list(key[2]),
                             "expected": expected_state, "observed": observed_state, "reason": error})
    expected_count = len(expected_responses)
    for metrics in channel_metrics.values():
        metrics["accuracy_on_resolved"] = _ratio(metrics["correct"], metrics["resolved"])
        metrics["correct_fraction_over_all_expected"] = _ratio(metrics["correct"], expected_count)
        metrics["unresolved_or_missing"] = expected_count - metrics["resolved"]

    errors = {field: [] for field in EFFECT_FIELDS}
    effect_failures = []
    effects_matched = effects_resolved = effects_ambiguous = 0
    for key, expected in expected_effects.items():
        records = observed_effects.get(key, [])
        reason = None
        if not records:
            reason = "missing_effect"
        else:
            effects_matched += 1
            signatures = {_signature(r, (*EFFECT_FIELDS, "status")) for r in records}
            if len(signatures) > 1:
                effects_ambiguous += 1
                reason = "conflicting_duplicate_effects"
            else:
                actual = records[0]
                if actual.get("status") != "measured":
                    reason = "effect_not_measured"
                elif not all(_finite(actual.get(field)) for field in EFFECT_FIELDS):
                    reason = "nonfinite_or_unresolved_effect"
                else:
                    effects_resolved += 1
                    differences = {field: abs(actual[field] - expected[field]) for field in EFFECT_FIELDS}
                    for field, error in differences.items():
                        errors[field].append(error)
                    if any(differences.values()):
                        reason = "nonzero_effect_error"
        if reason:
            effect_failures.append({"doc_id": key[0], "probe_id": key[1], "members": list(key[2]),
                                    "context_visible": list(key[3]), "channel": key[4], "reason": reason})
    per_field = {field: {"compared": len(values),
                         "mean_absolute_error": sum(values)/len(values) if values else None,
                         "max_absolute_error": max(values) if values else None}
                 for field, values in errors.items()}
    flattened_errors = [v for values in errors.values() for v in values]
    total_effects = len(expected_effects)
    return {
        "schema_version": "1",
        "scope": "Synthetic gold withheld from the pipeline; not a natural-language quality or noninferiority proof.",
        "gold_origin": gold.get("origin", "unspecified"),
        "responses": {"expected": expected_count, "measured": measured, "resolved": resolved,
                      "correct_four_state": correct, "missing": expected_count-measured,
                      "unresolved": unresolved, "ambiguous": ambiguous,
                      "measured_coverage": _ratio(measured, expected_count),
                      "resolved_coverage": _ratio(resolved, expected_count),
                      "four_state_accuracy_on_resolved": _ratio(correct, resolved),
                      "four_state_correct_fraction_over_all_expected": _ratio(correct, expected_count),
                      "per_channel": channel_metrics, "confusion": confusion,
                      "control_records_excluded": len(all_responses)-len(real_rows),
                      "extra_unexpected_keys": len(set(observed_responses)-set(expected_responses)),
                      "duplicate_records": len(real_rows)-len(observed_responses)},
        "effects": {"expected": total_effects, "matched": effects_matched, "resolved": effects_resolved,
                    "missing": total_effects-effects_matched,
                    "unresolved_or_ambiguous": effects_matched-effects_resolved,
                    "ambiguous": effects_ambiguous,
                    "matched_coverage": _ratio(effects_matched, total_effects),
                    "resolved_coverage": _ratio(effects_resolved, total_effects),
                    "per_field": per_field,
                    "max_absolute_error": max(flattened_errors) if flattened_errors else None,
                    "extra_unexpected_keys": len(set(observed_effects)-set(expected_effects)),
                    "duplicate_records": sum(len(v)-1 for v in observed_effects.values())},
        "response_failures": failures, "effect_failures": effect_failures,
        "all_expected_responses_resolved": resolved == expected_count,
        "all_expected_effects_resolved": effects_resolved == total_effects,
    }
