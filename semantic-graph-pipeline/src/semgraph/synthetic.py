"""Explicitly synthetic backend for a small, documented English rule grammar.

This module does not emulate general natural-language understanding. It parses
the *current* evidence text, performs directional forward reasoning, and never
reads generated gold labels. The independent Boolean expectations in the data
generator are for evaluation only.
"""
from __future__ import annotations

import itertools
import json
import random
import re
from pathlib import Path
from typing import Any


class UnsupportedGrammarError(ValueError):
    """The synthetic grammar cannot responsibly interpret this text."""


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().rstrip(".!"))


def _atom(text: str) -> str:
    text = _clean(text)
    sensor = re.fullmatch(r"Sensor ([A-Za-z0-9_-]+) is (not )?calibrated", text, re.I)
    if sensor:
        atom = f"calibrated(sensor_{sensor[1].lower()})"
        return "not:" + atom if sensor[2] else atom
    patterns = {
        r"Main machine has power": "powered(main_machine)",
        r"Main machine has no power": "not:powered(main_machine)",
        r"Backup machine has power": "powered(backup_machine)",
        r"Emergency bypass is authorized": "bypass(main_machine)",
        r"Emergency bypass is not authorized": "not:bypass(main_machine)",
        r"A leak is detected": "leak(main_machine)",
        r"No leak is detected": "not:leak(main_machine)",
        r"Main machine is allowed to start": "allow_start(main_machine)",
        r"Main machine may start": "allow_start(main_machine)",
        r"Startup is permitted": "allow_start(main_machine)",
        r"Main machine is forbidden to start": "forbid_start(main_machine)",
        r"Startup is prohibited": "forbid_start(main_machine)",
        r"Main machine is allowed to self-test": "allow_selftest(main_machine)",
        r"Self-test is permitted": "allow_selftest(main_machine)",
        r"Self-test is prohibited": "forbid_selftest(main_machine)",
        r"Registration is complete": "registered(person)",
        r"Entry is permitted": "allow_entry(person)",
        r"Entry is prohibited": "forbid_entry(person)",
    }
    for pattern, atom in patterns.items():
        if re.fullmatch(pattern, text, re.I):
            return atom
    raise UnsupportedGrammarError(f"Unsupported synthetic clause: {text!r}")


def _statement(text: str) -> dict[str, Any]:
    clean = _clean(text)
    if re.fullmatch(r"Recorder is [A-Za-z][A-Za-z -]*", clean):
        return {"kind": "metadata", "atom": None, "requires": [], "concludes": None}
    # 'P only if Q' states the necessary direction P -> Q, never Q -> P.
    necessary = re.fullmatch(r"(.+?) only if (.+)", clean, re.I)
    if necessary:
        return {"kind": "rule", "atom": None,
                "requires": [_atom(necessary[1])], "concludes": _atom(necessary[2])}
    condition = re.fullmatch(r"If (.+?),? then (.+)", clean, re.I)
    if condition:
        antecedent = condition[1].rstrip(", ")
        clauses = re.split(r" and ", antecedent, flags=re.I)
        return {"kind": "rule", "atom": None,
                "requires": [_atom(c) for c in clauses], "concludes": _atom(condition[2])}
    return {"kind": "fact", "atom": _atom(clean), "requires": [], "concludes": None}


def _segments_from_text(text: str) -> list[dict[str, Any]]:
    result = []
    for line in re.finditer(r"[^\r\n]+", text):
        if line.group().strip():
            result.append({"source_id": f"s{len(result)+1}", "text": line.group(),
                           "start": line.start(), "end": line.end()})
    return result


def parse_document(document: dict, segments: list[dict]) -> list[dict]:
    """Parse exactly one supported sentence per source segment."""
    if not segments:
        segments = _segments_from_text(document["text"])
    counters = {"rule": 0, "fact": 0, "metadata": 0}
    prefix = {"rule": "r", "fact": "p", "metadata": "u"}
    units = []
    for segment in segments:
        quote = segment["text"]
        parsed = _statement(quote)
        kind = parsed["kind"]
        counters[kind] += 1
        uid = prefix[kind] + str(counters[kind])
        units.append({"unit_id": uid, "source_id": segment["source_id"],
                      "quote": quote, "text": quote, **parsed,
                      "edit_group": uid, "editable": kind == "fact", "unresolved": []})
    return units


def normalize_units(units: list[dict]) -> list[dict]:
    """Reparse supported text, retaining grounded IDs and source records."""
    normalized = []
    for unit in units:
        parsed = _statement(unit["text"])
        normalized.append({**unit, **parsed, "editable": parsed["kind"] == "fact"})
    return normalized


def make_probes(units: list[dict]) -> list[dict]:
    """Create only permission probes actually mentioned in the document."""
    targets: list[str] = []
    for unit in units:
        for atom in [unit.get("atom"), unit.get("concludes"), *unit.get("requires", [])]:
            if not atom:
                continue
            if atom.startswith("forbid_"):
                atom = "allow_" + atom[len("forbid_"):]
            if atom.startswith("allow_") and atom not in targets:
                targets.append(atom)
    facts = [u["unit_id"] for u in units if u.get("editable")]
    fixed = [u["unit_id"] for u in units if not u.get("editable")]
    probes = []
    for i, target in enumerate(targets, 1):
        opposing = "forbid_" + target[len("allow_"):]
        direct = [u["unit_id"] for u in units if u.get("atom") in {target, opposing}]
        probes.append({"probe_id": f"h{i}", "target": target, "opposing_target": opposing,
                       "fixed_units": fixed, "editable_units": [f for f in facts if f not in direct],
                       "withhold_units": direct, "unresolved": []})
    return probes


def _minimal_paths(units: list[dict]) -> dict[str, list[frozenset[str]]]:
    paths: dict[str, list[frozenset[str]]] = {}

    def add(atom: str, ids: frozenset[str]) -> bool:
        previous = paths.setdefault(atom, [])
        if any(old <= ids for old in previous):
            return False
        previous[:] = [old for old in previous if not ids < old]
        previous.append(ids)
        return True

    for unit in units:
        if unit["kind"] == "fact":
            add(unit["atom"], frozenset([unit["unit_id"]]))
    changed = True
    passes = 0
    while changed:
        changed = False
        passes += 1
        if passes > 1000:
            raise UnsupportedGrammarError("Synthetic proof expansion exceeded its explicit safety bound")
        for unit in units:
            if unit["kind"] != "rule":
                continue
            requirements = unit["requires"]
            if not requirements or any(not paths.get(a) for a in requirements):
                continue
            combinations = itertools.product(*(list(paths[a]) for a in requirements))
            for combination in combinations:
                ids = frozenset([unit["unit_id"]]).union(*combination)
                changed = add(unit["concludes"], ids) or changed
    return paths


def make_candidates(units: list[dict], probes: list[dict]) -> list[dict]:
    """Retain overlapping groups, including unions of alternative proofs."""
    paths = _minimal_paths(units)
    result = []
    for probe in probes:
        editable = set(probe["editable_units"])
        members: set[tuple[str, ...]] = {(uid,) for uid in editable}
        for target in (probe["target"], probe["opposing_target"]):
            proofs = [set(p) & editable for p in paths.get(target, [])]
            members.update(tuple(sorted(p)) for p in proofs if p)
            for left, right in itertools.combinations(proofs, 2):
                members.add(tuple(sorted(left | right)))
        for group in sorted(members, key=lambda m: (len(m), m)):
            result.append({"candidate_id": probe["probe_id"] + "__" + "_".join(group),
                           "probe_id": probe["probe_id"], "members": list(group),
                           "reason": "Synthetic rule/alternative-path candidate; requires measurement."})
    return result


def make_controls(units: list[dict], probes: list[dict], count: int) -> list[dict]:
    """Return local binding breaks; never consistently rename a whole world."""
    controls = []
    for unit in units:
        if unit.get("atom") == "powered(main_machine)":
            controls.append({"control_id": "power_binding", "patches": [
                {"unit_id": unit["unit_id"], "old_text": unit["text"],
                 "new_text": "Backup machine has power."}],
                "preserves": ["sentence type", "entity type", "other sentences"],
                "changes": ["main-machine power fact binding"],
                "mismatches": ["Entity token frequencies are not exactly preserved."]})
    required = {a for u in units if u["kind"] == "rule" for a in u.get("requires", [])}
    for unit in units:
        atom = unit.get("atom") or ""
        match = re.fullmatch(r"calibrated\(sensor_([a-z0-9_-]+)\)", atom)
        if match and atom in required:
            replacement = "B" if match[1] != "b" else "C"
            controls.append({"control_id": "calibration_binding", "patches": [
                {"unit_id": unit["unit_id"], "old_text": unit["text"],
                 "new_text": f"Sensor {replacement} is calibrated."}],
                "preserves": ["sentence type", "entity type", "other sentences"],
                "changes": ["calibration fact-to-rule entity binding"],
                "mismatches": ["Entity token frequencies are not exactly preserved."]})
            break
    if count < 0:
        raise ValueError("Control count cannot be negative")
    if len(controls) < count:
        raise UnsupportedGrammarError(
            f"Only {len(controls)} valid synthetic control recipes exist; requested {count}")
    return controls[:count]


def review_edit(payload: dict) -> dict:
    violations = []
    unresolved = []
    seen = set()
    for evidence in payload.get("evidence", []):
        uid = evidence["unit_id"]
        if uid in seen:
            violations.append(f"Duplicate evidence ID: {uid}")
        seen.add(uid)
        try:
            _statement(evidence["text"])
        except UnsupportedGrammarError as exc:
            unresolved.append(str(exc))
    if payload.get("operation", "hide") not in {"hide", "replace", "negate"}:
        violations.append("Unsupported edit operation")
    return {"valid": not violations and not unresolved, "violations": violations,
            "unresolved": unresolved}


def judge(payload: dict) -> dict:
    """Derive responses from current evidence only, including actual controls."""
    units = []
    unresolved = []
    for evidence in payload.get("evidence", []):
        try:
            units.append({"unit_id": evidence["unit_id"], **_statement(evidence["text"])})
        except UnsupportedGrammarError as exc:
            unresolved.append(str(exc))
    paths = _minimal_paths(units)
    probe = payload["probe"]
    support = paths.get(probe["target"], [])
    refutation = paths.get(probe["opposing_target"], [])

    def score(witnesses: list) -> int | None:
        return 1 if witnesses else (None if unresolved else 0)

    return {"support": score(support), "refutation": score(refutation),
            "support_paths": [{"unit_ids": sorted(p), "target": probe["target"]} for p in support],
            "refutation_paths": [{"unit_ids": sorted(p), "target": probe["opposing_target"]} for p in refutation],
            "scope_checked": not unresolved, "unresolved": unresolved,
            "coverage_status": "partial" if unresolved else "complete_for_contract"}


def audit_document(payload: dict) -> dict:
    present_quotes = {u["quote"] for u in payload.get("units", [])}
    issues = []
    for segment in _segments_from_text(payload["document"]["text"]):
        if segment["text"] not in present_quotes:
            issues.append({"severity": "error", "reason": "Source sentence not covered: " + segment["text"],
                           "unit_ids": []})
    return {"issues": issues, "unmeasured_candidates": []}


def _expected_scores(mask: tuple[int, ...], probe_id: str) -> tuple[float, float, float, float]:
    # Independent hand-written document semantics, not a call to the parser or
    # proof engine. The two control recipes disable a and b respectively.
    a, b, c, d = mask
    if probe_id == "h1":
        return float(bool((a and b) or c)), float(d), float(c), float(d)
    return float(b), 0.0, b / 2.0, 0.0


def _expected_difference(members: tuple[str, ...], context: tuple[str, ...],
                         probe_id: str, channel: str, background: bool) -> float:
    value = 0.0
    for bits in itertools.product((0, 1), repeat=len(members)):
        visible = set(context) | {uid for uid, bit in zip(members, bits) if bit}
        mask = tuple(int(f"p{i}" in visible) for i in range(1, 5))
        values = _expected_scores(mask, probe_id)
        index = (2 if background else 0) + (channel == "refutation")
        value += (-1) ** (len(members) - sum(bits)) * values[index]
    return value


def generate_dataset(output_dir: Path, seed: int = 42, variants: int = 1) -> dict:
    """Write documents and independent truth tables; never overwrite inputs."""
    output_dir = Path(output_dir)
    if variants < 1:
        raise ValueError("variants must be positive")
    output_dir.mkdir(parents=True, exist_ok=True)
    documents_path, gold_path = output_dir / "documents.jsonl", output_dir / "gold.json"
    if documents_path.exists() or gold_path.exists():
        raise FileExistsError("Refusing to overwrite an existing generated dataset")
    rng = random.Random(seed)
    documents = []
    gold_documents = []
    for index in range(variants):
        sensor = ["A", "C", "D"][index % 3]
        recorder = rng.choice(["Alice", "Bob", "Carol"])
        lines = [
            f"If Sensor {sensor} is calibrated and Main machine has power, then Main machine is allowed to start.",
            "If Emergency bypass is authorized, then Main machine is allowed to start.",
            "If A leak is detected, then Main machine is forbidden to start.",
            "If Main machine has power, then Main machine is allowed to self-test.",
            f"Sensor {sensor} is calibrated.", "Main machine has power.",
            "Emergency bypass is authorized.", "A leak is detected.", f"Recorder is {recorder}.",
        ]
        doc_id = f"synthetic_startup_{index+1:03d}"
        documents.append({"doc_id": doc_id, "text": "\n".join(lines), "source_path": None})
        responses = []
        for probe_id in ("h1", "h2"):
            for mask in itertools.product((0, 1), repeat=4):
                support, refutation, b_support, b_refutation = _expected_scores(mask, probe_id)
                responses.append({"probe_id": probe_id,
                                  "present_units": [f"p{i+1}" for i, bit in enumerate(mask) if bit],
                                  "support": int(support), "refutation": int(refutation),
                                  "background_support": b_support, "background_refutation": b_refutation,
                                  "residual_support": support-b_support,
                                  "residual_refutation": refutation-b_refutation})
        effects = []
        for probe_id in ("h1", "h2"):
            for order in (1, 2, 3):
                for members in itertools.combinations(["p1", "p2", "p3", "p4"], order):
                    for context in ((), tuple(p for p in ("p1", "p2", "p3", "p4") if p not in members)):
                        for channel in ("support", "refutation"):
                            raw = _expected_difference(members, context, probe_id, channel, False)
                            background = _expected_difference(members, context, probe_id, channel, True)
                            effects.append({"probe_id": probe_id, "members": list(members),
                                            "context_visible": list(context), "channel": channel,
                                            "raw_effect": raw, "background_effect": background,
                                            "residual_effect": raw-background})
        gold_documents.append({"doc_id": doc_id, "expected_source_nodes": 9,
                               "responses": responses, "effects": effects})
    documents_path.write_text("".join(json.dumps(d) + "\n" for d in documents), encoding="utf-8")
    gold_path.write_text(json.dumps({"schema_version": "1", "origin": "independent_hand_written_boolean_expectations",
                                    "scope": "Restricted synthetic English grammar only; not LLM quality.",
                                    "documents": gold_documents}, indent=2), encoding="utf-8")
    return {"documents": len(documents), "documents_path": str(documents_path),
            "gold_path": str(gold_path), "origin": "synthetic_generated"}
