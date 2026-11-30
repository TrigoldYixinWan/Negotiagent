"""Text-free, whitelist projection of graded-1. Raw input never reaches the policy.

Aliases are run-local; attribution aliases identify annotations, not resolved people.
The projection hides source strings, not all information encoded by graph structure.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import random
import secrets
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .graded_extraction import RELATION_TYPES, FUNCTION_TYPES, DIRECTIONS

Ref = Annotated[str, Field(pattern=r"^[NDFAE][0-9a-f]{12}$")]
State = Literal["resolved", "unresolved", "unknown"]
RelationKind = Literal["none", "topic_association", "contextual_link", "attribution", "explanation",
                       "condition", "requirement", "contradiction", "incompatible_requirements",
                       "agreement", "rejection", "answer", "correction", "commitment", "temporal", "elaboration", "unknown"]
FunctionKind = Literal["requirement", "prohibition", "condition", "conditional_threat", "conditional_commitment",
                       "commitment", "timed_request", "acceptance", "positive_answer", "negative_answer",
                       "quantity_refinement", "feedback", "understanding", "source_attribution", "source_qualification",
                       "contrast", "reason", "request", "advice", "modal_qualification", "rejection", "unknown"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Attribution(Strict):
    ref: Ref
    state: Literal["source_resolved", "source_declared"]
    identity_state: Literal["not_normalized"] = "not_normalized"
    role: Literal["unknown"] = "unknown"


class Node(Strict):
    ref: Ref
    doc_ref: Ref
    unit_kind: Literal["sentence", "fragment", "unknown"]
    context_refs: list[Ref]
    attribution_refs: list[Ref]
    cost: Literal[1] = 1
    character_cost: int = Field(ge=0)
    evidence_state: Literal["locatable", "invalid"]
    missing_dependency: bool


class Function(Strict):
    ref: Ref
    function_type: FunctionKind
    source: Ref
    target_refs: list[Ref]
    scope_refs: list[Ref]
    condition_refs: list[Ref]
    evidence_refs: list[Ref]
    condition_binding: Literal["resolved", "ambiguous", "missing", "not_applicable"]
    status: State
    speaker_resolution: State
    speaker_ref: Ref | None
    evidence_valid: bool
    missing_dependency: bool
    sampling_ticket: float = Field(ge=0, lt=1)


class Relation(Strict):
    ref: Ref
    source: Ref
    target: Ref
    relation_type: RelationKind
    direction: Literal["source_to_target", "target_to_source", "symmetric", "none", "unknown"]
    status: Literal["reviewed", "unresolved", "unknown"]
    resolution_status: State
    scope_refs: list[Ref]
    evidence_refs: list[Ref]
    assertion_ref: Ref | None
    evidence_valid: bool
    missing_dependency: bool
    sampling_ticket: float = Field(ge=0, lt=1)


class Task(Strict):
    mode: Literal["structural_diagnostic"] = "structural_diagnostic"
    role_context: Literal["missing"] = "missing"
    goal_context: Literal["missing"] = "missing"
    visibility_basis: Literal["research_snapshot_authorized", "explicit_document_filter"]
    role_authorized: Literal[False] = False
    source_budget: int = Field(ge=1)
    character_budget: int = Field(ge=1)
    max_plans: int = Field(ge=1)
    sampling_seed: int


class TierCoverage(Strict):
    universe: int = Field(ge=0)
    assessed: int = Field(ge=0)
    unexamined: int = Field(ge=0)


class Coverage(Strict):
    origin: Literal["input_graph_ledger"] = "input_graph_ledger"
    whole_input_graph: bool
    assessed_pairs_exhaustive: bool
    paragraph: TierCoverage
    document: TierCoverage
    corpus: TierCoverage


class CounterfactualInventory(Strict):
    validated: int = Field(ge=0)
    invalid: int = Field(ge=0)
    unresolved: int = Field(ge=0)
    not_applicable: int = Field(ge=0)
    other: int = Field(ge=0)
    validated_channel_checks_passed: int = Field(ge=0)
    planning_enabled: Literal[False] = False


class ControlView(Strict):
    schema_version: Literal["graded-control-view-1"] = "graded-control-view-1"
    source_schema: Literal["graded-1"] = "graded-1"
    task: Task
    nodes: list[Node]
    functions: list[Function]
    relations: list[Relation]
    attributions: list[Attribution]
    coverage: Coverage
    counterfactual_inventory: CounterfactualInventory


@dataclass
class Projection:
    view: ControlView
    audit: dict
    private_alias_map: dict[str, str]  # Internal only. Never included by the CLI serializer.


def project_graph(graph: dict, *, seed=1729, source_budget=15, character_budget=6000,
                  max_plans=3, allowed_doc_ids: set[str] | None = None) -> Projection:
    if graph.get("schema_version") != "graded-1":
        raise ValueError("Expected graded-1 graph")
    rng = random.Random(seed)
    private, assigned = {}, set()

    def alias(prefix, original):
        ref = prefix + secrets.token_hex(6)
        while ref in assigned:
            ref = prefix + secrets.token_hex(6)
        assigned.add(ref)
        private[ref] = original
        return ref

    sentences = {s["id"]: s for s in graph["sentences"]}
    if len(sentences) != len(graph["sentences"]):
        raise ValueError("Duplicate source-unit identifiers")
    paragraphs = {p["id"]: p for p in graph["hierarchy"]["nodes"] if p.get("type") == "paragraph"}
    visible = {sid: s for sid, s in sentences.items() if allowed_doc_ids is None or s["doc_id"] in allowed_doc_ids}
    node_refs = {sid: alias("N", sid) for sid in visible}
    doc_refs = {s["doc_id"]: None for s in visible.values()}
    doc_refs = {doc: alias("D", doc) for doc in doc_refs}
    contexts = {sid: set() for sid in visible}
    node_actors = {sid: [] for sid in visible}
    node_missing = dict.fromkeys(visible, False)
    node_valid = {}
    attributions = []

    def safe_enum(value, choices, fallback="unknown"):
        return value if isinstance(value, str) and value in choices else fallback

    def resolve(ids):
        ids = list(ids)
        return sorted({node_refs[x] for x in ids if x in node_refs}), any(x not in node_refs for x in ids)

    def attributed(label, original, resolved=False):
        if not isinstance(label, str) or label.strip().lower() in {"", "unknown", "unspecified", "unclear"}:
            return None
        ref = alias("A", original)
        attributions.append(Attribution(ref=ref, state="source_resolved" if resolved else "source_declared"))
        return ref

    def valid_span(span):
        s = sentences.get(span.get("sentence_id"))
        if not s:
            return False
        start, end = span.get("start"), span.get("end")
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(s["text"]):
            return False
        if span.get("quote") != s["text"][start:end]:
            return False
        return (span.get("paragraph_start", s["start"] + start) == s["start"] + start
                and span.get("paragraph_end", s["start"] + end) == s["start"] + end)

    for sid, s in visible.items():
        parent = paragraphs.get(s.get("parent_id"))
        start, end = s.get("start"), s.get("end")
        node_valid[sid] = bool(parent and type(start) is int and type(end) is int
                               and 0 <= start < end <= len(parent["text"])
                               and parent["text"][start:end] == s["text"]
                               and parent.get("doc_id") == s["doc_id"])
        for i, prop in enumerate(s.get("propositions", [])):
            actor = attributed(prop.get("speaker"), f"{sid}:proposition:{i}")
            if actor:
                node_actors[sid].append(actor)
            for span in prop.get("evidence", []):
                contexts[sid].add(span.get("sentence_id"))
                node_valid[sid] &= valid_span(span)
            for cond in prop.get("conditions", []):
                target = cond.get("sentence_id")
                contexts[sid].add(target)
                quote = cond.get("quote")
                node_valid[sid] &= bool(target in sentences and isinstance(quote, str)
                                        and quote and quote in sentences[target]["text"])

    functions = []
    for f in graph.get("functions", []):
        sid = f["source_sentence_id"]
        if sid not in visible:
            continue
        kind = safe_enum(f.get("function_type"), FUNCTION_TYPES)
        conditions, binding = set(), "not_applicable"
        quotes = f.get("condition_quotes", [])
        if quotes:
            binding = "resolved"
            for quote in quotes:
                matches = []
                if isinstance(quote, str) and quote:
                    for target in set(f.get("scope_sentence_ids", [])):
                        if target not in sentences:
                            continue
                        text, offset = sentences[target]["text"], 0
                        while (offset := text.find(quote, offset)) >= 0:
                            matches.append(target)
                            offset += 1
                conditions.update(matches)
                if not matches:
                    binding = "missing"
                elif len(matches) > 1 and binding != "missing":
                    binding = "ambiguous"
        elif kind in {"conditional_commitment", "conditional_threat"}:
            binding = "missing"
        speaker_state = safe_enum(f.get("speaker_resolution"), {"resolved", "unresolved"})
        actor = attributed(f.get("speaker"), f["function_id"], speaker_state == "resolved")
        if actor:
            node_actors[sid].append(actor)
        speaker_spans = f.get("speaker_evidence", [])
        speaker_sources = {e.get("sentence_id") for e in speaker_spans}
        contexts[sid].update(speaker_sources)
        raw_groups = [f.get("target_sentence_ids", []), f.get("scope_sentence_ids", []),
                      conditions, {sid} | speaker_sources]
        groups = [resolve(ids) for ids in raw_groups]
        missing = any(miss for _, miss in groups)
        quote = f.get("source_quote")
        evidence_valid = bool(isinstance(quote, str) and quote and quote in visible[sid]["text"]
                              and all(valid_span(e) for e in speaker_spans))
        scope = set(f.get("scope_sentence_ids", []))
        binding_valid = (sid in scope and set(f.get("target_sentence_ids", [])).issubset(scope)
                         and all(x in sentences and sentences[x]["doc_id"] == visible[sid]["doc_id"] for x in scope))
        status = safe_enum(f.get("status"), {"resolved", "unresolved"})
        if status == "resolved" and (not binding_valid or not f.get("target_sentence_ids")):
            status = "unresolved"
        functions.append(Function(ref=alias("F", f["function_id"]), function_type=kind, source=node_refs[sid],
                                  target_refs=groups[0][0], scope_refs=groups[1][0], condition_refs=groups[2][0],
                                  evidence_refs=groups[3][0], condition_binding=binding, status=status,
                                  speaker_resolution=speaker_state, speaker_ref=actor, evidence_valid=evidence_valid,
                                  missing_dependency=missing, sampling_ticket=rng.random()))

    relations = []
    for e in graph.get("semantic_edges", []):
        if e["source"] not in visible or e["target"] not in visible:
            continue
        evidence = e.get("evidence", [])
        source_ids = {span.get("sentence_id") for span in evidence}
        scopes, missing_scope = resolve(e.get("scope_sentence_ids", []))
        evidence_refs, missing_evidence = resolve(source_ids)
        relations.append(Relation(
            ref=alias("E", e["edge_id"]), source=node_refs[e["source"]], target=node_refs[e["target"]],
            relation_type=safe_enum(e.get("relation_type"), RELATION_TYPES),
            direction=safe_enum(e.get("direction"), DIRECTIONS),
            status=safe_enum(e.get("status"), {"reviewed", "unresolved"}),
            resolution_status=safe_enum(e.get("resolution_status"), {"resolved", "unresolved"}),
            scope_refs=scopes, evidence_refs=evidence_refs,
            assertion_ref=attributed(e.get("assertor"), e["edge_id"] + ":assertion"),
            evidence_valid=bool(evidence and all(valid_span(span) for span in evidence)
                                and {e["source"], e["target"]}.issubset(source_ids)),
            missing_dependency=missing_scope or missing_evidence, sampling_ticket=rng.random()))

    nodes = []
    for sid, s in visible.items():
        refs, missing = resolve(contexts[sid] - {sid})
        node_missing[sid] = missing
        nodes.append(Node(ref=node_refs[sid], doc_ref=doc_refs[s["doc_id"]],
                          unit_kind=safe_enum(s.get("unit_kind"), {"sentence", "fragment"}),
                          context_refs=refs, attribution_refs=node_actors[sid], character_cost=len(s["text"]),
                          evidence_state="locatable" if node_valid[sid] else "invalid", missing_dependency=missing))

    tiers = {}
    for tier in ("paragraph", "document", "corpus"):
        values = graph.get("coverage", {}).get(tier, {})
        # Counts only; never forward arbitrary coverage metadata.
        integers = [values.get(key) for key in ("universe", "reviewed", "unmatched")]
        if any(type(x) is not int or x < 0 for x in integers):
            raise ValueError("Missing or invalid coverage ledger counts")
        tiers[tier] = TierCoverage(universe=integers[0], assessed=integers[1], unexamined=integers[2])
    cf_counts = Counter()
    valid_channels = 0
    for c in graph.get("counterfactuals", []):
        status = safe_enum(c.get("status"), {"validated", "invalid", "unresolved", "not_applicable"}, "other")
        cf_counts[status] += 1
        channels = [c.get(key) for key in ("original_support", "original_refutation", "edited_support", "edited_refutation")]
        valid_channels += int(status == "validated" and all(c.get(k) is True for k in ("edit_valid", "binding_ok", "scope_ok"))
                              and all(type(x) is int and x in (0, 1) for x in channels))
    cf = CounterfactualInventory(**{key: cf_counts[key] for key in ("validated", "invalid", "unresolved", "not_applicable", "other")},
                                validated_channel_checks_passed=valid_channels)
    view = ControlView(task=Task(visibility_basis="research_snapshot_authorized" if allowed_doc_ids is None else "explicit_document_filter",
                                 source_budget=source_budget, character_budget=character_budget, max_plans=max_plans, sampling_seed=seed),
                       nodes=nodes, functions=functions, relations=relations, attributions=attributions,
                       coverage=Coverage(whole_input_graph=allowed_doc_ids is None,
                                         assessed_pairs_exhaustive=all(t.unexamined == 0 and t.assessed == t.universe for t in tiers.values()), **tiers),
                       counterfactual_inventory=cf)
    audit = {"source_units": len(nodes), "documents": len(doc_refs), "functions": len(functions),
             "semantic_edges": len(relations), "attribution_mentions": len(attributions),
             "invalid_source_locations": sum(n.evidence_state == "invalid" for n in nodes),
             "invalid_function_evidence": sum(not f.evidence_valid for f in functions),
             "invalid_relation_evidence": sum(not r.evidence_valid for r in relations),
             "condition_bindings": dict(Counter(f.condition_binding for f in functions)),
             "function_speaker_states": dict(Counter(f.speaker_resolution for f in functions)),
             "missing_dependencies": sum(n.missing_dependency for n in nodes) + sum(f.missing_dependency for f in functions) + sum(r.missing_dependency for r in relations),
             "role_task_gate": "blocked_missing_role_goal_and_acl",
             "diagnostic_mode": "authorized_research_snapshot",
             "actor_identity_merging": "disabled",
             "source_text_export": False, "private_alias_map_export": False,
             "counterfactual_planning": "disabled_missing_text_probe_semantics"}
    return Projection(view=view, audit=audit, private_alias_map=private)
