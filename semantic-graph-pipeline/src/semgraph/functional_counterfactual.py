"""Typed, exact-text counterfactuals with independently importable review roles.

This module never supplies semantic labels. Experiment recipes, actual rendered
worlds, edit reviews and semantic reviews are separate reproducible artifacts.
"""
from __future__ import annotations

from copy import deepcopy
from itertools import combinations, product
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .artifacts import fingerprint, read_jsonl, write_json, write_jsonl
from .experiments import compute_effects
from .functional import ground_span, sentence_lookup


class FunctionalExperimentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipes_path: str
    semantic_reviews_path: str | None = None
    validity_reviews_path: str | None = None
    max_order: int = Field(2, ge=1, le=5)
    max_worlds: int = Field(64, ge=1, le=512)
    include_diagnostics: bool = True
    effect_contexts: list[Literal["empty","full"]] = Field(default_factory=lambda:["full"], min_length=1)


def apply_source_patches(sentences: list[dict], patches: list[dict]) -> tuple[list[dict], list[dict]]:
    """Replay sentence-local edits; reject overlaps, stale quotes and foreign IDs."""
    lookup = {s["id"]: s for s in sentences}; grouped = {}; grounded = []
    for patch in patches:
        span = ground_span({"sentence_id": patch["sentence_id"], "quote": patch["old_text"],
                            **{k: patch[k] for k in ("start", "end") if k in patch}}, lookup)
        if not isinstance(patch.get("new_text"), str) or patch["new_text"] == patch["old_text"]:
            raise ValueError("Functional edit must actually change a literal source span")
        if patch.get("operation", "replace") not in {"replace", "hide"}:
            raise ValueError("Unknown functional text edit operation")
        if patch.get("operation") == "hide" and patch["new_text"] != "":
            raise ValueError("Hide operation must remove its declared text")
        row = {**patch, "start": span["start"], "end": span["end"]}
        grouped.setdefault(patch["sentence_id"], []).append(row); grounded.append(row)
    result = []
    for sentence in sentences:
        text = sentence["text"]
        local = sorted(grouped.get(sentence["id"], []), key=lambda p: p["start"])
        if any(a["end"] > b["start"] for a, b in zip(local, local[1:])):
            raise ValueError("Overlapping functional edits are not independent factors")
        for patch in reversed(local):
            text = text[:patch["start"]] + patch["new_text"] + text[patch["end"]:]
        if text.strip(): result.append({**sentence, "text": text})
    return result, grounded


def build_functional_worlds(hierarchy: dict, layer: dict, recipes: list[dict], config: FunctionalExperimentConfig) -> dict:
    lookup = sentence_lookup(hierarchy); functions = {r["function_id"]: r for r in layer["records"]}
    documents={n["id"]:n for n in hierarchy["nodes"] if n["type"]=="document"}
    worlds = []; probes = []; families = []; seen = set()
    for recipe in recipes:
        rid = recipe["recipe_id"]
        if rid in seen: raise ValueError("Duplicate functional recipe ID")
        seen.add(rid)
        for key in ("question", "support_rule", "refutation_rule", "limits", "target_kind"):
            if not isinstance(recipe["probe"].get(key), str) or not recipe["probe"][key].strip():
                raise ValueError("Every functional probe needs a fixed semantic contract")
        if not recipe.get("function_ids") or not set(recipe["function_ids"]) <= functions.keys():
            raise ValueError("Functional recipe references unknown acts")
        ids = recipe["sentence_ids"]
        if len(ids) != len(set(ids)) or not set(ids) <= lookup.keys():
            raise ValueError("Functional recipe needs distinct source sentence IDs")
        if any(functions[f]["source"]["sentence_id"] not in ids for f in recipe["function_ids"]):
            raise ValueError("Functional experiment omitted its act's source")
        original = [lookup[sid] for sid in ids]
        provenance=[{"sentence_id":"document:"+doc,"quote":"Source document: "+documents[doc].get("filename",doc),
                     "evidence_kind":"archive_filename_metadata"}
                    for doc in dict.fromkeys(s.get("doc_id") for s in original) if doc in documents]
        provenance_text="\n".join("["+p["sentence_id"]+" | archive metadata] "+p["quote"] for p in provenance)
        factors = recipe.get("factors", [])
        factor_ids = [f["factor_id"] for f in factors]
        if not factors or len(set(factor_ids)) != len(factors) or len(factors) > config.max_order:
            raise ValueError("Functional experiment factor count or IDs exceed declared contract")
        probe = {"probe_id": rid, **deepcopy(recipe["probe"]), "cohort": "functional_text_counterfactual",
                 "variable_nodes": factor_ids, "function_ids": recipe["function_ids"],
                 "source_sentence_links": {s: [s] for s in ids}, "fixed_units": [],
                 "evidence_scope": "selected exact source sentences and source qualifiers; not full document closure"}
        probes.append(probe)
        variants = [("".join(map(str, bits)), bits, [p for f, bit in zip(factors, bits) for p in f.get("on_edits" if bit else "off_edits", [])], None)
                    for bits in product((0, 1), repeat=len(factors))]
        if config.include_diagnostics:
            variants += [(d["variant_id"], None, d["edits"], d.get("contract", "diagnostic")) for d in recipe.get("diagnostics", [])]
        if len(worlds) + len(variants) > config.max_worlds:
            raise ValueError("Functional counterfactual world budget exceeded; no silent partial family")
        for variant, bits, patches, diagnostic_contract in variants:
            rendered, edits = apply_source_patches(original, patches)
            text = "Selected reported source excerpt; evaluate current text only.\n" + (provenance_text+"\n" if provenance_text else "") + "\n".join("["+s["id"]+" | reported source] "+s["text"] for s in rendered)
            contract = {k: probe[k] for k in ("probe_id", "question", "support_rule", "refutation_rule", "limits", "target_kind")}
            wid = "fw_" + fingerprint({"recipe": rid, "text": text, "contract": contract})[:20]
            # The same text can legitimately recur across different diagnostic labels;
            # do not duplicate a world in one recipe.
            if any(w["world_id"] == wid for w in worlds):
                raise ValueError("Duplicate functional world text/contract")
            visible = {s["id"] for s in rendered}
            dangling = [{"function_id": f, "missing_target": b["sentence_id"]}
                        for f in recipe["function_ids"] for b in functions[f]["target_bindings"]
                        if functions[f]["source"]["sentence_id"] in visible and b["sentence_id"] not in visible]
            worlds.append({"world_id": wid, "probe_id": rid, "variant_id": variant,
                           "mask": variant if bits is not None else None, "control_id": None,
                           "kind": "functional_counterfactual" if bits is not None else "functional_diagnostic",
                           "cohort": "functional_text_counterfactual", "text": text, "probe": contract,
                           "source_sentence_ids": ids, "current_evidence": [*provenance,*[{"sentence_id": s["id"], "quote": s["text"]} for s in rendered]],
                           "original_text": (provenance_text+"\n" if provenance_text else "")+"\n".join("["+s["id"]+" | reported source] "+s["text"] for s in original),
                           "edits": edits, "edit_contract": diagnostic_contract or recipe["edit_contract"],
                           "dangling_source_bindings": dangling, "mechanical_patch_valid": True,
                           "source_qualifications": recipe.get("source_qualifications", []),
                           "operation": "typed_source_span_replacement"})
        family_signatures=set()
        for order in range(1, len(factors)+1):
            for members in combinations(factor_ids, order):
                for context_kind in config.effect_contexts:
                    context = [f for f in factor_ids if f not in members] if context_kind=="full" else []
                    signature=(members,tuple(context))
                    if signature in family_signatures: continue
                    family_signatures.add(signature)
                    corners = []
                    for bits in product((0, 1), repeat=len(members)):
                        present = tuple(sorted([*context, *[m for m, bit in zip(members, bits) if bit]]))
                        corners.append({"present_units": present, "sign": (-1)**(order-sum(bits))})
                    families.append({"probe_id": rid, "family_id": rid+":"+"+".join(members)+":"+context_kind, "members": list(members),
                                     "context_visible": context, "context_kind":context_kind,"corners": corners})
    return {"probes": probes, "worlds": worlds, "families": families}


def semantic_task(world: dict) -> dict:
    """No original text, masks, functions, edits or expected outcomes go to judge."""
    return {"world_id": world["world_id"], "text": world["text"], "probe": world["probe"]}


def validity_task(world: dict) -> dict:
    return {k: world[k] for k in ("world_id", "original_text", "text", "edits", "edit_contract", "probe", "dangling_source_bindings")}


def _review_map(rows: list[dict], worlds: dict, role: str) -> dict:
    result = {}
    for r in rows:
        wid = r.get("world_id")
        if wid not in worlds or wid in result:
            raise ValueError("Unknown or duplicate functional " + role + " review")
        if r.get("reviewed_text") != worlds[wid]["text"]:
            raise ValueError("Functional review text snapshot is stale")
        for key in ("reviewer", "independence", "rationale"):
            if not isinstance(r.get(key), str) or not r[key].strip():
                raise ValueError("Functional review provenance is required")
        if role == "validity":
            if "edit_valid" not in r or (r["edit_valid"] is not None and type(r["edit_valid"]) is not bool):
                raise ValueError("Edit validity must explicitly be true/false/null")
            if r.get("reviewed_original_text") != worlds[wid]["original_text"] or r.get("reviewed_edit_contract") != worlds[wid]["edit_contract"]:
                raise ValueError("Validity review original text or edit contract is stale")
        else:
            for channel in ("support", "refutation"):
                if channel not in r or r[channel] is not None and (type(r[channel]) is not int or r[channel] not in (0, 1)):
                    raise ValueError("Functional semantic channels must be explicit independent 0/1/null")
            channels = set()
            evidence_lookup = {e["sentence_id"]: e["quote"] for e in worlds[wid]["current_evidence"]}
            for e in r.get("evidence", []):
                if e.get("channel") not in {"support", "refutation"} or not e.get("quote") or e["quote"] not in evidence_lookup.get(e.get("sentence_id"), ""):
                    raise ValueError("Functional semantic evidence must quote a current visible sentence")
                channels.add(e["channel"])
            if any(r[c] == 1 and c not in channels for c in ("support", "refutation")):
                raise ValueError("Positive functional judgments require exact current evidence")
        result[wid] = deepcopy(r)
    return result


def measure_functional_worlds(prepared: dict, semantic_reviews: list[dict], validity_reviews: list[dict]) -> dict:
    world_map = {w["world_id"]: w for w in prepared["worlds"]}
    semantic = _review_map(semantic_reviews, world_map, "semantic")
    validity = _review_map(validity_reviews, world_map, "validity")
    worlds = deepcopy(prepared["worlds"])
    for w in worlds:
        s, v = semantic.get(w["world_id"]), validity.get(w["world_id"])
        valid = bool(v and v["edit_valid"] is True)
        w["review"] = {"support": s["support"] if s and valid else None,
                       "refutation": s["refutation"] if s and valid else None,
                       "edit_valid": v["edit_valid"] if v else None,
                       "semantic_review": s, "validity_review": v,
                       "status": "reviewed" if s and valid else "unresolved_or_invalid_edit"}
    effects = []
    for probe in prepared["probes"]:
        lookup = {}; responses = {}
        for w in (w for w in worlds if w["probe_id"] == probe["probe_id"] and w["mask"] is not None):
            present = tuple(sorted(f for f, bit in zip(probe["variable_nodes"], w["mask"]) if bit == "1"))
            key = (present, None); lookup[key] = w; responses[key] = w["review"]
        for family in (f for f in prepared["families"] if f["probe_id"] == probe["probe_id"]):
            for e in compute_effects("FWB", probe, family, lookup, responses, [], "functional-text-v1"):
                e.update(operation="typed_source_span_replacement", cohort="functional_text_counterfactual",
                         fixed_factor_states={f:("on" if f in family["context_visible"] else "off") for f in probe["variable_nodes"] if f not in family["members"]},
                         raw_status="measured" if e["raw_effect"] is not None else "unidentifiable",
                         status="raw_measured_no_background" if e["raw_effect"] is not None else "unidentifiable",
                         background_status="not_measured_no_validated_matched_control")
                effects.append(e)
    summary = {"worlds": len(worlds), "semantic_reviews": len(semantic), "validity_reviews": len(validity),
               "original_versions":sum(not w["edits"] for w in worlds),
               "edited_versions":sum(bool(w["edits"]) for w in worlds),
               "edited_valid":sum(bool(w["edits"]) and w["review"]["edit_valid"] is True for w in worlds),
               "edited_invalid":sum(bool(w["edits"]) and w["review"]["edit_valid"] is False for w in worlds),
               "edited_unresolved":sum(bool(w["edits"]) and w["review"]["edit_valid"] is None for w in worlds),
               "factorial_versions":sum(w["mask"] is not None for w in worlds),
               "diagnostic_versions":sum(w["mask"] is None for w in worlds),
               "edit_valid": sum(w["review"]["edit_valid"] is True for w in worlds),
               "edit_invalid": sum(w["review"]["edit_valid"] is False for w in worlds),
               "edit_unresolved": sum(w["review"]["edit_valid"] is None for w in worlds),
               "both_supported_and_refuted": sum(w["review"]["support"] == w["review"]["refutation"] == 1 for w in worlds),
               "raw_effect_records": sum(e["raw_effect"] is not None for e in effects),
               "unidentifiable_raw_effect_records": sum(e["raw_effect"] is None for e in effects),
               "residual_effect_records": 0, "external_model_completions": sum(r.get("execution")=="external_api" for r in [*semantic.values(),*validity.values()]),
               "review_scope": "imported reviewer judgments, not independent gold; diagnostics included explicitly"}
    return {"schema_version": "functional-counterfactual-1", "probes": prepared["probes"], "worlds": worlds, "effects": effects, "summary": summary}


def export_functional_tasks(prepared: dict, output: Path) -> None:
    write_json(output/"functional_experiment_plan.json", prepared)
    write_jsonl(output/"functional_semantic_tasks.jsonl", [semantic_task(w) for w in prepared["worlds"]])
    write_jsonl(output/"functional_edit_tasks.jsonl", [validity_task(w) for w in prepared["worlds"]])
