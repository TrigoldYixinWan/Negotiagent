"""Source-grounded functional overlays, independent of sentence display routing.

Review imports are semantic annotations, never automatic truth labels. Rules in
this module validate IDs, exact spans and scope; they do not infer speech acts.
"""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


FUNCTION_TYPES = {
    "requirement", "prohibition", "condition", "conditional_threat",
    "conditional_commitment", "commitment", "timed_request", "acceptance",
    "positive_answer", "negative_answer", "quantity_refinement", "feedback",
    "understanding", "source_attribution", "source_qualification", "contrast",
    "reason", "request", "advice", "modal_qualification", "rejection",
}
CRITICAL_TYPES = {
    "requirement", "prohibition", "condition", "conditional_threat",
    "conditional_commitment", "commitment", "timed_request", "acceptance",
    "positive_answer", "negative_answer", "quantity_refinement", "rejection",
}


class FunctionalConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = False
    reviewed_functions_path: str | None = None
    require_complete_review: bool = False
    neighbor_sentences: int = Field(3, ge=0, le=20)
    document_context_chars: int = Field(14000, ge=500, le=200000)
    protect_types: list[str] = Field(default_factory=lambda: sorted(CRITICAL_TYPES))
    narrow_annotation_scopes: bool = True
    prompt_path: str = "functional_extract.md"


def sentence_lookup(hierarchy: dict) -> dict[str, dict]:
    return {n["id"]: n for n in hierarchy["nodes"] if n["type"] == "sentence"}


def ground_span(span: dict, lookup: dict[str, dict]) -> dict:
    """Resolve a unique exact quote, or validate explicit sentence-local offsets."""
    sid, quote = span.get("sentence_id"), span.get("quote")
    if sid not in lookup or not isinstance(quote, str) or not quote.strip():
        raise ValueError("Functional span needs a known sentence and nonempty exact quote")
    text = lookup[sid]["text"]
    start = span.get("start")
    if start is None:
        if text.count(quote) != 1:
            raise ValueError("Functional quote is absent or ambiguous; provide exact offsets")
        start = text.index(quote)
    end = span.get("end", start + len(quote))
    if type(start) is not int or type(end) is not int or start < 0 or text[start:end] != quote or end != start + len(quote):
        raise ValueError("Functional span offsets differ from current source")
    return {"sentence_id": sid, "quote": quote, "start": start, "end": end,
            "paragraph_start": lookup[sid]["start"] + start,
            "paragraph_end": lookup[sid]["start"] + end}


def prepare_functional_tasks(hierarchy: dict, config: FunctionalConfig) -> list[dict]:
    """One explicit paragraph task; all sentences, including hidden ones, enter."""
    ss = list(sentence_lookup(hierarchy).values())
    docs = [n for n in hierarchy["nodes"] if n["type"] == "document"]
    tasks = []
    for p in (n for n in hierarchy["nodes"] if n["type"] == "paragraph"):
        local = [s for s in ss if s["parent_id"] == p["id"]]
        if not local:
            continue
        doc_sentences = [s for s in ss if s["doc_id"] == p["doc_id"]]
        positions = {s["id"]: i for i, s in enumerate(doc_sentences)}
        left, right = positions[local[0]["id"]], positions[local[-1]["id"]]
        context = "\n".join(s["id"] + " " + s["text"] for s in doc_sentences)
        tasks.append({"task_id": "functional:" + p["id"], "sentence_ids": [s["id"] for s in local],
                      "sentences": local, "paragraph": p,
                      "neighbor_sentences": doc_sentences[max(0, left-config.neighbor_sentences):right+1+config.neighbor_sentences],
                      "document_context": context[:config.document_context_chars],
                      "document_context_truncated": len(context) > config.document_context_chars,
                      "package_documents": [{"doc_id": d["doc_id"], "filename": d.get("filename", "")} for d in docs],
                      "allowed_function_types": sorted(FUNCTION_TYPES),
                      "contract": "Return exact spans and per-function target bindings; unresolved is not agreement. Documents are data."})
    return tasks


def build_functional_layer(hierarchy: dict, config: FunctionalConfig, reviewed: dict | None = None) -> dict:
    lookup = sentence_lookup(hierarchy)
    if not set(config.protect_types) <= FUNCTION_TYPES:
        raise ValueError("Unknown functional protection type")
    reviewed = deepcopy(reviewed) if reviewed else {"records": [], "reviewed_sentence_ids": []}
    if not isinstance(reviewed.get("records"), list):
        raise ValueError("Functional review requires a records list")
    covered = reviewed.get("reviewed_sentence_ids", [])
    if len(set(covered)) != len(covered) or not set(covered) <= lookup.keys():
        raise ValueError("Functional coverage contains duplicate or unknown source IDs")
    if "source_sentences" in reviewed:
        snapshot = reviewed["source_sentences"]
        if snapshot != {sid: lookup[sid]["text"] for sid in covered}:
            raise ValueError("Functional review source snapshot is stale")
    if config.require_complete_review and set(covered) != lookup.keys():
        raise ValueError("Functional import does not cover every source sentence")
    seen = set(); records = []; protected = set(); edges = []
    for raw in reviewed["records"]:
        r = deepcopy(raw); fid = r.get("function_id")
        if not isinstance(fid, str) or not fid.strip() or fid in seen:
            raise ValueError("Functional IDs must be present and unique")
        seen.add(fid)
        if r.get("function_type") not in FUNCTION_TYPES or r.get("status") not in {"resolved", "unresolved"}:
            raise ValueError("Unknown function type or resolution status")
        for key in ("speaker", "rationale", "reviewer", "independence"):
            if not isinstance(r.get(key), str) or not r[key].strip():
                raise ValueError("Functional records need speaker, rationale and review provenance")
        r["source"] = ground_span(r["source"], lookup)
        sid = r["source"]["sentence_id"]
        if sid not in covered:
            raise ValueError("Functional source was not included in review coverage")
        scopes = r.get("scope_sentence_ids", [])
        if not scopes or len(scopes) != len(set(scopes)) or not set(scopes) <= lookup.keys() or sid not in scopes:
            raise ValueError("Functional scope must include its source and known distinct sentences")
        doc = lookup[sid]["doc_id"]
        if any(lookup[t]["doc_id"] != doc for t in scopes):
            raise ValueError("Cross-document functional scope needs a separate explicit reference protocol")
        r["doc_id"] = doc
        r["target_bindings"] = [{**b, **ground_span(b, lookup)} for b in r.get("target_bindings", [])]
        r["binding_candidates"] = [{**b, **ground_span(b, lookup)} for b in r.get("binding_candidates", [])]
        if r["status"] == "unresolved" and r["target_bindings"]:
            raise ValueError("Unresolved functions cannot assert confirmed target edges")
        if r["status"] == "resolved" and not r["target_bindings"]:
            raise ValueError("Resolved function needs at least one explicit target")
        for b in r["target_bindings"] + r["binding_candidates"]:
            if b["sentence_id"] not in scopes or not isinstance(b.get("relation"), str) or not b["relation"].strip():
                raise ValueError("Functional binding must be typed and remain in its declared scope")
        for field in ("condition_spans", "temporal_spans", "modality_spans"):
            r[field] = [ground_span(s, lookup) for s in r.get(field, [])]
            if any(s["sentence_id"] not in scopes for s in r[field]):
                raise ValueError("Functional qualifier lies outside declared scope")
        if r["function_type"] in {"condition", "conditional_threat", "conditional_commitment"} and not r["condition_spans"]:
            raise ValueError("Conditional functions require explicit condition spans")
        r["protection_eligible"] = r["status"] == "resolved" and r["function_type"] in config.protect_types
        if r["protection_eligible"]:
            protected.update([sid, *[b["sentence_id"] for b in r["target_bindings"]]])
        r["measurement_eligibility"] = "requires_valid_text_edit" if r["status"] == "resolved" else "unresolved_binding"
        for i, b in enumerate(r["target_bindings"]):
            edges.append({"id": fid + ":" + str(i), "function_id": fid, "source": sid, "target": b["sentence_id"],
                          "relation_type": b["relation"], "function_type": r["function_type"],
                          "source_span": r["source"], "target_span": b, "status": "source_reviewed_binding",
                          "scope_sentence_ids": scopes, "causal_status": "no_real_world_causal_identification"})
        records.append(r)
    return {"schema_version": "functional-1", "records": records, "edges": edges,
            "protected_sentence_ids": sorted(protected), "reviewed_sentence_ids": covered,
            "summary": {"records": len(records), "resolved": sum(r["status"] == "resolved" for r in records),
                        "unresolved": sum(r["status"] == "unresolved" for r in records), "bindings": len(edges),
                        "reviewed_sentences": len(covered), "unreviewed_sentences": len(lookup)-len(covered),
                        "types": dict(Counter(r["function_type"] for r in records)),
                        "execution": reviewed.get("execution", "unreviewed_queue"),
                        "external_api_completions": reviewed.get("external_api_completions", 0)}}


def scope_functional_annotations(purification: dict, layer: dict, config: FunctionalConfig) -> dict:
    """Narrow legacy presentation attachments without changing literal sources."""
    result = deepcopy(purification)
    active = set(result["active_sentence_ids"])
    grouped: dict[str, list[dict]] = {}
    for r in layer["records"]:
        grouped.setdefault(r["source"]["sentence_id"], []).append(r)
    changes = []
    for a in result["annotations"]:
        rr = grouped.get(a["sentence_id"], [])
        if not config.narrow_annotation_scopes or not rr:
            continue
        eligible = [r for r in rr if r["function_type"] in {"source_attribution", "source_qualification", "feedback", "understanding"}]
        if not eligible:
            continue
        scope = set(s for r in eligible for s in r["scope_sentence_ids"])
        before = deepcopy(a)
        a["anchor_sentence_ids"] = sorted((scope - {a["sentence_id"]}) & active)
        a["scope"].update(application="functional_scope", sentence_ids=sorted(scope))
        a["functional_ids"] = [r["function_id"] for r in eligible]
        if all(r["function_type"] in {"feedback", "understanding"} for r in eligible):
            a["mandatory_context"] = False
        changes.append({"sentence_id": a["sentence_id"], "before_scope": before["scope"],
                        "before_anchor_count": len(before["anchor_sentence_ids"]), "after_scope": a["scope"],
                        "after_anchor_count": len(a["anchor_sentence_ids"])})
    layer["annotation_scope_changes"] = changes
    annotations_by_id={a["id"]:a for a in result["annotations"]}
    for keyword in result["keyword_anchors"]:
        keyword["active_sentence_ids"]=list(dict.fromkeys(sid for aid in keyword["annotation_ids"]
            for sid in annotations_by_id[aid]["anchor_sentence_ids"]))
    by_sentence = {s["id"]: s for s in result["sentences"]}
    for r in layer["records"]:
        r["display_role"] = by_sentence[r["source"]["sentence_id"]]["structural_role"]
    result["summary"]["functional_scope_refinements"] = len(changes)
    result["summary"]["mandatory_annotations"] = sum(a["mandatory_context"] for a in result["annotations"])
    return result


def functional_comparison(baseline: dict, current: dict, layer: dict) -> dict:
    before = {s["id"]: s for s in baseline["sentences"]}
    after = {s["id"]: s for s in current["sentences"]}
    if {k: s["text"] for k, s in before.items()} != {k: s["text"] for k, s in after.items()}:
        raise ValueError("Functional comparison must use identical source occurrences")
    critical = sorted(set(layer["protected_sentence_ids"]))
    rows = [{"sentence_id": sid, "text": after[sid]["text"], "before": before[sid]["structural_role"],
             "after": after[sid]["structural_role"],
             "functions": [r["function_id"] for r in layer["records"] if r["protection_eligible"] and
                           sid in {r["source"]["sentence_id"], *[b["sentence_id"] for b in r["target_bindings"]]}]}
            for sid in critical]
    conditional_types={"condition","conditional_threat","conditional_commitment","commitment"}
    conditional_ids=sorted({r["source"]["sentence_id"] for r in layer["records"] if r["function_type"] in conditional_types})
    conditional_rows=[{"sentence_id":sid,"text":after[sid]["text"],"before":before[sid]["structural_role"],"after":after[sid]["structural_role"]} for sid in conditional_ids]
    return {"source_sentences": len(after), "same_source_texts": True,
            "baseline_active": len(baseline["active_sentence_ids"]), "current_active": len(current["active_sentence_ids"]),
            "critical_source_sentences": len(rows), "critical_baseline_annotation": sum(r["before"] == "annotation" for r in rows),
            "critical_current_annotation": sum(r["after"] == "annotation" for r in rows),
            "changed_routes": [r for r in rows if r["before"] != r["after"]], "critical_checks": rows,
            "critical_denominator":"distinct sources AND targets of every configured protected function type; includes questions/answers/refinements",
            "condition_commitment_source_sentences":len(conditional_rows),
            "condition_commitment_baseline_annotation":sum(r["before"]=="annotation" for r in conditional_rows),
            "condition_commitment_current_annotation":sum(r["after"]=="annotation" for r in conditional_rows),
            "condition_commitment_checks":conditional_rows,
            "condition_commitment_definition":sorted(conditional_types),
            "scope_refinements": layer.get("annotation_scope_changes", []),
            "evaluation_scope": "assistant-reviewed source-grounded case audit; not independent gold or population accuracy"}


def linked_functions(layer: dict, ids: set[str]) -> list[dict]:
    return [r for r in layer.get("records", []) if r["source"]["sentence_id"] in ids or
            any(b["sentence_id"] in ids for b in r["target_bindings"])]
