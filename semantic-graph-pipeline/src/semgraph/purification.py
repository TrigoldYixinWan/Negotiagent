"""Reversible pre-structure routing of source sentences to hidden annotations.

An annotation link is provenance/presentation metadata, never a logical edge.
No source occurrence is removed, rewritten or merged with a similar event.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from copy import deepcopy
import re
from typing import Any


_EVENT_EXCEPTION = re.compile(
    r"\b(?:weapons?|firearms?|ammunition|knives?|knife|coordinated refusal|collective refusal)\b"
    r"|\b(?:confrontation.{0,50}distribution|distribution.{0,50}confrontation)\b", re.IGNORECASE)


def _option(config: Any, name: str, default: Any) -> Any:
    return config.get(name, default) if isinstance(config, dict) else getattr(config, name, default)


def _slug(value: str) -> str:
    return re.sub(r"[^\w]+", "-", value.casefold(), flags=re.UNICODE).strip("-")


def _normal(text: str) -> str:
    return " ".join(text.casefold().split())


def _compiled_profile(profile: dict) -> tuple[list[dict], re.Pattern | None]:
    patterns = []
    names = set()
    for field in ("ordinary_patterns", "repeated_patterns"):
        for row in profile.get(field, []):
            if not row.get("id") or row["id"] in names:
                raise ValueError("Purification pattern IDs must be present and unique")
            names.add(row["id"])
            try:
                pattern = re.compile(row["pattern"], re.IGNORECASE)
            except (KeyError, TypeError, re.error) as exc:
                raise ValueError("Invalid purification profile pattern") from exc
            minimum = row.get("min_occurrences", 2 if field == "repeated_patterns" else 1)
            if type(minimum) is not int or minimum < 1:
                raise ValueError("Pattern occurrence threshold must be a positive integer")
            patterns.append({**row, "regex": pattern, "minimum": minimum,
                             "kind": "repeated_pattern" if field == "repeated_patterns" else "ordinary_pattern"})
    try:
        protected = re.compile(profile["protected_pattern"], re.IGNORECASE) if profile.get("protected_pattern") else None
    except (TypeError, re.error) as exc:
        raise ValueError("Invalid protected-pattern expression") from exc
    return patterns, protected


def _review_map(reviewed: dict | None, lookup: dict[str, dict]) -> dict[str, dict]:
    result = {}
    if reviewed is None:
        return result
    if not isinstance(reviewed, dict) or not isinstance(reviewed.get("decisions"), list):
        raise ValueError("Reviewed routing must provide a decisions list")
    for row in reviewed["decisions"]:
        sid = row.get("sentence_id")
        if sid not in lookup or sid in result:
            raise ValueError("Reviewed routing has an unknown or duplicate sentence ID")
        if row.get("route") not in {"active", "annotation"}:
            raise ValueError("Reviewed route must be active or annotation")
        if "sentence_text" in row and row["sentence_text"] != lookup[sid]["text"]:
            raise ValueError("Reviewed routing sentence_text differs from the current source")
        if not isinstance(row.get("reason"), str) or not row["reason"].strip():
            raise ValueError("Reviewed routing requires an explicit reason")
        if not isinstance(row.get("category"), str) or not row["category"].strip():
            raise ValueError("Reviewed routing requires a category")
        if "mandatory_context" in row and type(row["mandatory_context"]) is not bool:
            raise ValueError("mandatory_context must be a boolean")
        for field in ("anchor_sentence_ids", "anchor_keywords"):
            values = row.get(field, [])
            if not isinstance(values, list) or any(not isinstance(x, str) or not x.strip() for x in values):
                raise ValueError("Routing anchors must be nonempty string lists")
        result[sid] = deepcopy(row)
    return result


def purify_sentences(hierarchy: dict, config: Any, profile: dict, reviewed: dict | None = None) -> dict:
    """Preserve every sentence while routing selected background to annotations.

    Profiles only route explicit ordinary patterns or recurring event templates.
    An exact-frequency count alone never changes a route. A repeated template
    requires at least two matches by default (configurable per profile row).
    Source-reviewed decisions can override regex protection; hard protected IDs
    always remain active. All supplied sentence anchors must be active and in
    the same document after final routing.
    """
    sentences = [deepcopy(n) for n in hierarchy["nodes"] if n["type"] == "sentence"]
    lookup = {s["id"]: s for s in sentences}
    if len(lookup) != len(sentences):
        raise ValueError("Sentence IDs must be unique")
    enabled = _option(config, "enabled", False)
    if type(enabled) is not bool:
        raise ValueError("Purification enabled must be boolean")
    attach_limit = _option(config, "attach_limit", 3)
    if type(attach_limit) is not int or attach_limit < 1:
        raise ValueError("Annotation attach_limit must be a positive integer")
    protected_ids = set(_option(config, "protected_sentence_ids", []))
    if not protected_ids <= lookup.keys():
        raise ValueError("Unknown hard-protected sentence ID")
    overrides = _review_map(reviewed, lookup)
    patterns, protected_regex = _compiled_profile(profile)
    exact_frequency = Counter(_normal(s["text"]) for s in sentences)
    matches = {s["id"]: [p for p in patterns if p["regex"].search(s["text"])] for s in sentences}
    pattern_frequency = Counter(p["id"] for rows in matches.values() for p in rows)
    decisions = {}
    for s in sentences:
        sid = s["id"]
        lexical_protected = bool(protected_regex and protected_regex.search(s["text"]))
        event_exception = bool(_EVENT_EXCEPTION.search(s["text"]))
        signals = {"exact_normalized_frequency": exact_frequency[_normal(s["text"])],
                   "matched_pattern_ids": [p["id"] for p in matches[sid]],
                   "protected_pattern_match": lexical_protected,
                   "event_exception_match": event_exception,
                   "hard_protected": sid in protected_ids}
        decision = {"route": "active", "category": "substantive_or_unresolved",
                    "reason": "Keep active unless an explicit background routing decision applies.",
                    "decision_source": "conservative_default", "anchor_sentence_ids": [],
                    "anchor_keywords": [], "mandatory_context": False, "signals": signals}
        if not enabled:
            decision.update(category="purification_disabled", reason="Purification disabled; retain all source units as active.",
                            decision_source="disabled")
        elif sid in protected_ids:
            decision.update(category="protected_evidence", reason="Explicit protected evidence remains active.",
                            decision_source="hard_protection")
        elif sid in overrides:
            decision.update(overrides[sid], decision_source="source_review")
        elif event_exception:
            decision.update(category="protected_event_exception", reason="Weapon, collective-refusal or distribution-confrontation content remains active.",
                            decision_source="event_exception_protection")
        elif lexical_protected:
            decision.update(category="protected_language", reason="Protected conditional, requirement, negation or threat language remains active.",
                            decision_source="lexical_protection")
        else:
            for p in matches[sid]:
                if pattern_frequency[p["id"]] < p["minimum"]:
                    continue
                decision.update(route="annotation", category=p.get("category", "background"),
                                reason="Explicit " + p["kind"] + " profile: " + p["id"] + ". Original occurrence retained.",
                                decision_source=p["kind"], anchor_keywords=list(p.get("keywords", [])),
                                mandatory_context=bool(p.get("mandatory_context", False)))
                break
        decisions[sid] = decision
        s["structural_role"] = decision["route"]
        s["purification"] = {k: deepcopy(decision[k]) for k in ("category", "reason", "decision_source", "signals")}

    active = [s["id"] for s in sentences if s["structural_role"] == "active"]
    hidden = [s["id"] for s in sentences if s["structural_role"] == "annotation"]
    active_set = set(active)
    by_doc = defaultdict(list)
    positions = {}
    for index, s in enumerate(sentences):
        positions[s["id"]] = index
        if s["id"] in active_set:
            by_doc[s["doc_id"]].append(s["id"])
    annotations = []
    keywords: dict[str, dict] = {}
    for sid in hidden:
        s = lookup[sid]; d = decisions[sid]
        anchors = list(dict.fromkeys(d.get("anchor_sentence_ids", [])))
        for anchor in anchors:
            if anchor not in active_set or lookup[anchor]["doc_id"] != s["doc_id"]:
                raise ValueError("Annotation sentence anchors must be active in the same document")
        if d.get("mandatory_context"):
            anchors = list(by_doc[s["doc_id"]])
        elif not anchors:
            anchors = sorted(by_doc[s["doc_id"]], key=lambda aid: (abs(positions[aid]-positions[sid]), positions[aid]))[:attach_limit]
        terms = list(dict.fromkeys(k.strip() for k in d.get("anchor_keywords", []) if k.strip()))
        if not terms and not anchors:
            terms = ["document context " + s["doc_id"]]
        annotation_id = "annotation:"+sid
        keyword_ids = []
        for term in terms:
            slug = _slug(term)
            if not slug:
                raise ValueError("Keyword anchor must contain a usable character")
            kid = "keyword:"+slug
            keyword_ids.append(kid)
            key = keywords.setdefault(kid, {"id": kid, "keyword": term, "annotation_ids": [], "active_sentence_ids": []})
            key["annotation_ids"].append(annotation_id)
            key["active_sentence_ids"] = list(dict.fromkeys(key["active_sentence_ids"]+anchors))
        annotations.append({"id": annotation_id, "sentence_id": sid, "category": d["category"],
                            "reason": d["reason"], "anchor_sentence_ids": anchors, "anchor_keyword_ids": keyword_ids,
                            "mandatory_context": bool(d.get("mandatory_context", False)),
                            "scope": {"doc_id": s["doc_id"], "parent_id": s["parent_id"],
                                      "application": "document" if d.get("mandatory_context") else "local"},
                            "link_type": "background_annotation_not_logical_relation",
                            "decision_source": d["decision_source"]})
    categories = Counter(a["category"] for a in annotations)
    return {"schema_version": "purification-1", "enabled": enabled, "sentences": sentences,
            "active_sentence_ids": active, "annotation_sentence_ids": hidden,
            "annotations": annotations, "keyword_anchors": list(keywords.values()),
            "summary": {"total_sentences": len(sentences), "active_sentences": len(active),
                        "annotation_sentences": len(hidden), "retained_sentences": len(sentences),
                        "source_deletions": 0, "categories": dict(categories),
                        "keyword_anchors": len(keywords),
                        "mandatory_annotations": sum(a["mandatory_context"] for a in annotations),
                        "reviewed_decisions": len(overrides), "frequency_only_demotions": 0,
                        "annotation_links_are_logical_edges": False}}


def get_annotations(purification: dict, anchor_ids: list[str] | None = None,
                    keywords: list[str] | None = None, include_mandatory: bool = True,
                    limit: int = 100) -> list[dict]:
    """Retrieve hidden annotation metadata and source text without promotion.

    With sentence anchors, keyword matches stay in those anchors' documents.
    Keyword-only lookup is an explicit corpus-wide hidden-layer query. Setting
    include_mandatory=False omits mandatory annotations; callers presenting
    evidence should leave it true to preserve source qualifications. ``limit``
    budgets optional background items only. Mandatory source qualifications do
    not consume that budget, so the flat result can exceed it. An explicit
    hidden sentence ID takes priority among optional items. ``limit=0`` disables
    the lookup entirely, including mandatory context.
    """
    if type(limit) is not int or limit < 0:
        raise ValueError("Annotation retrieval limit must be a nonnegative integer")
    if type(include_mandatory) is not bool:
        raise ValueError("include_mandatory must be boolean")
    lookup = {s["id"]: s for s in purification["sentences"]}
    key_lookup = {k["id"]: k for k in purification["keyword_anchors"]}
    anchors = set(anchor_ids or [])
    if not anchors <= (lookup.keys() | key_lookup.keys()):
        raise ValueError("Unknown annotation lookup anchor")
    if not limit:
        return []
    docs = {lookup[s]["doc_id"] for s in anchors if s in lookup}
    wanted = {k.casefold() for k in (keywords or [])}
    matched_keys = {kid for kid, row in key_lookup.items()
                    if kid.casefold() in wanted or row["keyword"].casefold() in wanted} | (anchors & key_lookup.keys())
    optional = []; explicitly_requested_mandatory = []
    for a in purification["annotations"]:
        doc = a["scope"]["doc_id"]
        if docs and doc not in docs:
            continue
        explicit = bool(a["sentence_id"] in anchors or anchors & set(a["anchor_sentence_ids"]) or matched_keys & set(a["anchor_keyword_ids"]))
        if a["mandatory_context"]:
            if explicit and include_mandatory:
                explicitly_requested_mandatory.append(a)
        elif not anchors and not wanted or explicit:
            optional.append(a)
    optional.sort(key=lambda a: a["sentence_id"] not in anchors)
    selected = optional[:limit]
    qualified_docs = docs | {a["scope"]["doc_id"] for a in selected}
    requested_mandatory_ids = {a["id"] for a in explicitly_requested_mandatory}
    selected_ids={a["sentence_id"] for a in selected}
    mandatory = [a for a in purification["annotations"] if include_mandatory and a["mandatory_context"]
                 and (a["scope"]["doc_id"] in qualified_docs or a["id"] in requested_mandatory_ids)
                 and (a["scope"].get("application")!="functional_scope" or
                      (not (anchors & lookup.keys()) and a["id"] in requested_mandatory_ids) or
                      bool((anchors|selected_ids) & (set(a["scope"].get("sentence_ids",[]))|{a["sentence_id"]})))]
    return [{**deepcopy(a), "text": lookup[a["sentence_id"]]["text"],
             "retrieval_status": "annotation_context_not_structural_evidence"}
            for a in mandatory + selected]
