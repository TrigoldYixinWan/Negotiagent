"""Project optional, source-anchored argument instances from a graded graph."""
from __future__ import annotations

from dataclasses import dataclass

_RELATIONS = {
    "explanation", "condition", "requirement", "contradiction",
    "incompatible_requirements", "agreement", "rejection", "answer",
    "correction", "commitment",
}
_FUNCTIONS = {
    "reason", "condition", "requirement", "prohibition", "conditional_commitment",
    "acceptance", "rejection", "positive_answer", "negative_answer",
}
_TARGET_KINDS = {"premise", "inference", "conclusion"}


@dataclass
class _Proposition:
    anchors: list[dict]
    evidence: list[dict]
    conditions: list[dict]
    dependencies: set[str]
    valid: bool
    speaker: str | None


def _verified_span(raw, texts):
    if not isinstance(raw, dict):
        return None
    sentence_id = raw.get("sentence_id")
    text = texts.get(sentence_id) if isinstance(sentence_id, str) else None
    start, end, quote = raw.get("start"), raw.get("end"), raw.get("quote")
    if (
        text is None or type(start) is not int or type(end) is not int
        or not (0 <= start < end <= len(text)) or text[start:end] != quote
    ):
        return None
    return {"sentence_id": sentence_id, "start": start, "end": end, "quote": quote}


def _unique_quote(quote, source_ids, texts):
    if not isinstance(quote, str) or not quote.strip():
        return None
    found = None
    for sentence_id in dict.fromkeys(source_ids):
        text = texts.get(sentence_id, "")
        start = text.find(quote)
        if start == -1:
            continue
        if found is not None or text.find(quote, start + 1) != -1:
            return None
        found = {
            "sentence_id": sentence_id, "start": start,
            "end": start + len(quote), "quote": quote,
        }
    return found


def _key(span):
    return span["sentence_id"], span["start"], span["end"]


def _ordered_spans(spans):
    unique = {_key(span): span for span in spans}
    return [unique[key] for key in sorted(unique)]


def _ordered_conditions(conditions):
    unique = {(*_key(span), span["applies_to"]): span for span in conditions}
    return [unique[key] for key in sorted(unique)]


def _contains(outer, inner):
    return (
        outer["sentence_id"] == inner["sentence_id"]
        and outer["start"] <= inner["start"] and inner["end"] <= outer["end"]
    )


def _checked_spans(raw, texts):
    if not isinstance(raw, list):
        return [], False
    checked = [_verified_span(span, texts) for span in raw]
    return [span for span in checked if span is not None], all(
        span is not None for span in checked
    )


def _proposition_records(sentences, texts):
    records = {}
    for sentence in sentences:
        sentence_id = sentence["id"]
        props = []
        for prop in sentence.get("propositions", []):
            witnesses, evidence_valid = _checked_spans(prop.get("evidence", []), texts)
            own_spans = [span for span in witnesses if span["sentence_id"] == sentence_id]
            conditions = []
            dependencies = set()
            for condition in prop.get("conditions", []):
                sid = condition.get("sentence_id")
                if not isinstance(sid, str):
                    evidence_valid = False
                    continue
                dependencies.add(sid)
                has_offsets = "start" in condition or "end" in condition
                located = (
                    _verified_span(condition, texts) if has_offsets
                    else _unique_quote(condition.get("quote"), [sid], texts)
                )
                if located is None:
                    evidence_valid = False
                else:
                    conditions.append(located)
            props.append(_Proposition(
                own_spans, witnesses, conditions, dependencies, evidence_valid, prop.get("speaker"),
            ))
        records[sentence_id] = props
    return records


def _bound_proposition(propositions, hints):
    candidates = []
    for prop in propositions:
        matching = _ordered_spans(
            span for span in prop.anchors
            if any(_contains(hint, span) or _contains(span, hint) for hint in hints)
        )
        if matching:
            candidates.append((matching, prop))
    if len(candidates) != 1:
        return None, None
    spans, prop = candidates[0]
    exact = [span for span in spans if span in hints]
    chosen = exact if exact else spans
    if len(chosen) != 1:
        return None, None
    return chosen[0], prop


def _actor_spans(record, source, proposition, texts):
    if record.get("speaker_resolution") == "resolved":
        actor = record.get("speaker")
        evidence, valid = _checked_spans(record.get("speaker_evidence", []), texts)
        if isinstance(actor, str) and actor.strip() and actor.strip().casefold() != "unknown":
            if valid and evidence:
                return actor, evidence
    # A legacy relation's assertor can name both parties or the author of a report.
    # Only use a singular speaker whose name is explicitly the source's speaker prefix.
    actor = record.get("assertor")
    if (
        proposition is not None and isinstance(actor, str) and actor.strip()
        and actor.strip().casefold() != "unknown" and proposition.speaker == actor
    ):
        text = texts[source]
        start = len(text) - len(text.lstrip())
        end = start + len(actor)
        if text[start:].startswith(actor + ":"):
            return actor, [{"sentence_id": source, "start": start, "end": end, "quote": actor}]
    return None, []


def _typed_target(instance, declaration, texts):
    if not isinstance(declaration, dict) or not isinstance(declaration.get("kind"), str):
        return None
    kind = declaration["kind"]
    span = _verified_span(declaration.get("anchor"), texts)
    if (
        kind not in _TARGET_KINDS or span is None or span["sentence_id"] != instance["to"]
        or instance["status"] != "resolved" or not instance["directed"]
        or "source_anchor" not in instance
    ):
        return None
    known = instance.get("target_anchor")
    if known is not None and not _contains(known, span):
        return None
    return kind, span


def _attach_target(instance, target, origin, propositions):
    kind, span = target
    instance["target_kind"] = kind
    instance["target_anchor"] = span
    instance["target_annotation_origin"] = origin
    instance["evidence"] = _ordered_spans([*instance["evidence"], span])
    _, prop = _bound_proposition(propositions[span["sentence_id"]], [span])
    if prop is not None and prop.valid:
        instance["conditions"] = _ordered_conditions([
            *instance["conditions"],
            *({**condition, "applies_to": "target"} for condition in prop.conditions),
        ])


def _instance(identity, source, target, directed, record, texts, propositions, witness, act=False):
    scope = set(record.get("scope_sentence_ids", []))
    valid = {source, target}.issubset(scope)
    evidence = []
    conditions = []
    spans, spans_valid = _checked_spans(record.get("evidence", []), texts)
    if act:
        act_anchor = _unique_quote(record.get("source_quote"), [source], texts)
        valid = (
            valid and record.get("status") == "resolved" and act_anchor is not None
            and set(record.get("target_sentence_ids", [])).issubset(scope)
        )
        quotes = record.get("condition_quotes", [])
        if identity["type"] == "conditional_commitment" and not quotes:
            valid = False
        for quote in quotes:
            span = _unique_quote(quote, sorted(scope), texts)
            if span is None:
                valid = False
            else:
                conditions.append({**span, "applies_to": "source"})
        hints = {"source": [act_anchor] if act_anchor else [], "target": []}
    else:
        act_anchor = None
        valid = (
            valid and record.get("status") == "reviewed"
            and record.get("resolution_status") == "resolved" and spans_valid
            and {source, target}.issubset({span["sentence_id"] for span in spans})
        )
        evidence.extend(spans)
        hints = {"source": spans, "target": spans}
    anchors = {}
    for role, sentence_id in (("source", source), ("target", target)):
        available = propositions[sentence_id]
        anchor, bound = _bound_proposition(available, hints[role])
        if role == "source":
            actor, actor_evidence = _actor_spans(record, source, bound if directed else None, texts)
        selected = [bound] if bound is not None else available
        for prop in selected:
            scope.update(prop.dependencies)
            evidence.extend(prop.evidence)
            evidence.extend(prop.conditions)
            valid = valid and prop.valid
            if bound is not None:
                conditions.extend({**span, "applies_to": role} for span in prop.conditions)
        anchor = act_anchor if role == "source" and act else anchor
        if anchor is not None:
            anchors[role + "_anchor"] = anchor
    if actor_evidence:
        evidence.extend(actor_evidence)
    evidence.extend(anchors.values())
    evidence.extend({k: v for k, v in span.items() if k != "applies_to"} for span in conditions)
    all_scope = scope | {source, target}
    instance = {
        **identity, "from": source, "to": target, "directed": directed,
        "status": "resolved" if valid and all_scope.issubset(texts) else "unresolved",
        **anchors,
        **({"actor": actor, "actor_evidence": _ordered_spans(actor_evidence)} if actor else {}),
        "target_kind": "unknown",
        "conditions": _ordered_conditions(conditions),
        "scope_ids": sorted(all_scope),
        "evidence": _ordered_spans(evidence),
    }
    typed = _typed_target(instance, witness, texts)
    if typed is not None:
        _attach_target(instance, typed, "source_record", propositions)
    return instance


def project_argument_instances(graph: dict, target_annotations: list[dict] | None = None) -> list[dict]:
    """Project replayable source bindings. Status reflects the structural contract.

    A resolved coarse record can still have no known proposition-level target,
    attributed actor, or explicit attack role. The input graph is left unchanged.
    """
    if not isinstance(graph, dict) or not isinstance(graph.get("sentences"), list):
        raise ValueError("Expected a canonical graded graph with a sentences array")
    sentences = graph["sentences"]
    texts = {record["id"]: record["text"] for record in sentences}
    if len(texts) != len(sentences):
        raise ValueError("Source IDs must be unique")
    propositions = _proposition_records(sentences, texts)
    instances = {}

    def append(instance):
        if instance["id"] in instances:
            raise ValueError(f'Duplicate argument instance identity: {instance["id"]}')
        instances[instance["id"]] = instance

    for edge in graph.get("semantic_edges", []):
        kind, direction = edge.get("relation_type"), edge.get("direction")
        if kind not in _RELATIONS or direction not in {"source_to_target", "target_to_source", "symmetric"}:
            continue
        source, target = edge["source"], edge["target"]
        if source == target or source not in texts or target not in texts:
            continue
        if direction == "target_to_source":
            source, target = target, source
        identity = {
            "id": "relation:" + edge["edge_id"], "type": kind,
            "relation_id": edge["edge_id"],
        }
        if edge.get("pair_id"):
            identity["pair_id"] = edge["pair_id"]
        append(_instance(
            identity, source, target, direction != "symmetric", edge, texts, propositions,
            edge.get("argument_target"),
        ))

    for act in graph.get("functions", []):
        kind, source = act.get("function_type"), act.get("source_sentence_id")
        if kind not in _FUNCTIONS or source not in texts:
            continue
        for target in dict.fromkeys(act.get("target_sentence_ids", [])):
            if target == source or target not in texts:
                continue
            identity = {
                "id": f'function:{act["function_id"]}:{target}', "type": kind,
                "function_id": act["function_id"],
            }
            append(_instance(
                identity, source, target, True, act, texts, propositions,
                act.get("argument_target"), act=True,
            ))

    seen = set()
    for annotation in target_annotations or []:
        instance_id = annotation.get("id")
        instance = instances.get(instance_id)
        if instance is None or instance_id in seen:
            raise ValueError(f"Unknown or duplicate argument target annotation: {instance_id}")
        seen.add(instance_id)
        from_anchor = _verified_span(annotation.get("source_anchor"), texts)
        typed = _typed_target(instance, annotation.get("argument_target"), texts)
        if (
            (annotation.get("from"), annotation.get("to")) != (instance["from"], instance["to"])
            or from_anchor is None or from_anchor != instance.get("source_anchor") or typed is None
            or instance["target_kind"] not in {"unknown", typed[0]}
        ):
            raise ValueError(f"Argument target annotation does not match its exact instance: {instance_id}")
        _attach_target(instance, typed, "target_annotations", propositions)

    for instance in instances.values():
        instance["evidence_ids"] = sorted({span["sentence_id"] for span in instance["evidence"]})
    return [instances[key] for key in sorted(instances)]
