"""Exhaustive, provenance-preserving candidate enumeration for graded review.

The semantic lexicon is an explicit C decision. This module never guesses that
different words are synonyms. Shared concepts retrieve pairs; they do not
assert that the sentences agree or have any particular relation.
"""
from __future__ import annotations

from collections import defaultdict
from copy import deepcopy
from hashlib import sha256
from itertools import combinations
import json
import unicodedata


QUESTION_TEMPLATE = (
    "Assess the semantic relationship between source and target using their exact "
    "texts and the matched keyword evidence. A shared concept is retrieval evidence "
    "only: determine agreement, opposition, scope, direction, or no relation from "
    "the sentences themselves. Return a grounded judgment with quotations."
)

LEXICON_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["concepts", "unresolved_terms"],
    "properties": {
        "concepts": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["concept_id", "label", "terms", "rationale"],
            "properties": {"concept_id": {"type": "string"}, "label": {"type": "string"},
                           "terms": {"type": "array", "items": {"type": "string"}},
                           "rationale": {"type": "string"}}}},
        "unresolved_terms": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["term", "reason"],
            "properties": {"term": {"type": "string"}, "reason": {"type": "string"}}}},
    },
}


def _key(value: str) -> str:
    """Normalize only Unicode compatibility, case, and repeated whitespace."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Lexicon terms must be nonempty strings")
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def _rows(extraction: dict | list) -> list[dict]:
    rows = extraction if isinstance(extraction, list) else extraction.get("sentences")
    if not isinstance(rows, list):
        raise ValueError("Extraction must be a list or contain a sentences list")
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Each extraction sentence must be an object")
        sid = row.get("sentence_id")
        if not isinstance(sid, str) or not sid or sid in seen:
            raise ValueError("Extraction sentence_id must be unique and nonempty")
        seen.add(sid)
        if not isinstance(row.get("keywords"), list):
            raise ValueError(f"Keywords must be a list for {sid}")
        for item in row["keywords"]:
            if not isinstance(item, dict) or not isinstance(item.get("quote"), str) or not item["quote"]:
                raise ValueError(f"Keyword evidence requires a nonempty quote for {sid}")
            _key(item.get("term"))
    return rows


def validate_lexicon(extraction: dict | list, outputs: dict) -> dict:
    """Validate complete C coverage of B terms and return normalized decisions.

    A term can belong to multiple concepts. An unresolved term cannot also be
    assigned. Concept IDs are externally supplied stable identifiers.
    """
    rows = _rows(extraction)
    term_forms: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        for item in row["keywords"]:
            term_forms[_key(item["term"])].add(item["term"])
    if not isinstance(outputs, dict) or not isinstance(outputs.get("concepts"), list):
        raise ValueError("Lexicon output requires a concepts list")
    unresolved_input = outputs.get("unresolved_terms", [])
    if not isinstance(unresolved_input, list):
        raise ValueError("unresolved_terms must be a list")

    seen_ids, assigned, concepts = set(), set(), []
    for concept in outputs["concepts"]:
        if not isinstance(concept, dict):
            raise ValueError("Each concept must be an object")
        cid, label, rationale, terms = (concept.get(k) for k in ("concept_id", "label", "rationale", "terms"))
        if not isinstance(cid, str) or not cid or cid in seen_ids:
            raise ValueError("Concept IDs must be distinct nonempty strings")
        seen_ids.add(cid)
        if not isinstance(label, str) or not label.strip() or not isinstance(rationale, str) or not rationale.strip():
            raise ValueError(f"Concept {cid} requires label and rationale")
        if not isinstance(terms, list) or not terms:
            raise ValueError(f"Concept {cid} requires terms")
        normalized = sorted({_key(term) for term in terms})
        unknown = set(normalized) - term_forms.keys()
        if unknown:
            raise ValueError(f"Concept {cid} contains unknown B terms: {sorted(unknown)}")
        assigned.update(normalized)
        concepts.append({"concept_id": cid, "label": label, "terms": normalized,
                         "rationale": rationale})

    unresolved = {}
    for item in unresolved_input:
        if not isinstance(item, dict) or not isinstance(item.get("reason"), str) or not item["reason"].strip():
            raise ValueError("Each unresolved term requires a reason")
        term = _key(item.get("term"))
        if term not in term_forms:
            raise ValueError(f"Unknown unresolved B term: {term}")
        if term in unresolved:
            raise ValueError(f"Duplicate unresolved B term: {term}")
        unresolved[term] = item["reason"]
    conflict = assigned & unresolved.keys()
    if conflict:
        raise ValueError(f"Assigned terms cannot be unresolved: {sorted(conflict)}")
    missing = term_forms.keys() - assigned - unresolved.keys()
    if missing:
        raise ValueError(f"B terms silently omitted from lexicon: {sorted(missing)}")
    return {"concepts": concepts,
            "unresolved_terms": [{"term": term, "source_forms": sorted(term_forms[term]),
                                  "reason": unresolved[term]} for term in sorted(unresolved)],
            "coverage": {"distinct_b_terms": len(term_forms), "assigned_terms": len(assigned),
                         "unresolved_terms": len(unresolved), "silent_omissions": 0}}


def missing_lexicon_terms(extraction: dict | list, response: dict) -> list[str]:
    """Accept a structurally valid partial C decision and list only omissions.

    Unknown terms, duplicate IDs, and assigned/unresolved contradictions still
    fail validation. This allows recovery only from genuine missing coverage.
    """
    rows = _rows(extraction)
    vocabulary = {_key(k["term"]) for row in rows for k in row["keywords"]}
    if not isinstance(response, dict) or not isinstance(response.get("concepts"), list) or not isinstance(response.get("unresolved_terms"), list):
        raise ValueError("Partial C response requires concepts and unresolved_terms")
    if any(not isinstance(c, dict) or not isinstance(c.get("terms"), list) for c in response["concepts"]):
        raise ValueError("Partial C concepts require term lists")
    if any(not isinstance(u, dict) or "term" not in u for u in response["unresolved_terms"]):
        raise ValueError("Partial C unresolved terms require term fields")
    covered = {_key(t) for c in response["concepts"] for t in c.get("terms", [])} | {
        _key(u["term"]) for u in response["unresolved_terms"]}
    if covered - vocabulary:
        raise ValueError(f"Partial C response contains unknown B terms: {sorted(covered-vocabulary)}")
    subset = {"sentences": [{**row, "keywords": [k for k in row["keywords"]
                                               if _key(k["term"]) in covered]}
                            for row in rows]}
    validate_lexicon(subset, response)
    return sorted(vocabulary - covered)


def merge_lexicon_parts(extraction: dict | list, base: dict, parts: list[dict]) -> dict:
    """Merge genuine C responses for disjoint missing-term partitions.

    Each part is ``{"requested_terms": [...], "response": LEXICON_SCHEMA object}``.
    A reused concept ID adds only its model-returned terms. The original label
    and rationale remain intact; the part's rationale is retained in the
    independently persisted model response and provenance manifest.
    """
    rows = _rows(extraction)
    all_terms = {_key(k["term"]) for row in rows for k in row["keywords"]}

    def subset(terms: set[str]) -> dict:
        return {"sentences": [{**row, "keywords": [k for k in row["keywords"]
                                               if _key(k["term"]) in terms]}
                              for row in rows]}

    def covered(response: dict) -> set[str]:
        if not isinstance(response, dict) or not isinstance(response.get("concepts"), list) or not isinstance(response.get("unresolved_terms"), list):
            raise ValueError("Each C response requires concepts and unresolved_terms")
        return {_key(t) for c in response["concepts"] for t in c.get("terms", [])} | {
            _key(u["term"]) for u in response["unresolved_terms"]}

    base_terms = covered(base)
    if base_terms - all_terms:
        raise ValueError(f"Base C response contains unknown B terms: {sorted(base_terms-all_terms)}")
    validate_lexicon(subset(base_terms), base)
    merged = {"concepts": [{**c, "terms": list(c["terms"])} for c in base["concepts"]],
              "unresolved_terms": list(base["unresolved_terms"])}
    by_id = {c["concept_id"]: c for c in merged["concepts"]}
    seen = set(base_terms)
    for i, part in enumerate(parts, 1):
        if not isinstance(part, dict) or not isinstance(part.get("requested_terms"), list):
            raise ValueError(f"C part {i} requires requested_terms")
        requested = {_key(t) for t in part["requested_terms"]}
        if not requested or requested & seen or requested - all_terms:
            raise ValueError(f"C part {i} has overlapping, empty, or unknown requested terms")
        response = part.get("response")
        if covered(response) != requested:
            raise ValueError(f"C part {i} must decide exactly its requested terms")
        validate_lexicon(subset(requested), response)
        for concept in response["concepts"]:
            cid = concept["concept_id"]
            if cid in by_id:
                existing = by_id[cid]
                existing["terms"].extend(t for t in concept["terms"] if _key(t) not in {_key(v) for v in existing["terms"]})
            else:
                new = {**concept, "terms": list(concept["terms"])}
                merged["concepts"].append(new)
                by_id[cid] = new
        merged["unresolved_terms"].extend(response["unresolved_terms"])
        seen.update(requested)
    validate_lexicon(extraction, merged)
    return merged


def build_matching_tasks(extraction: dict | list, batch_size: int = 2000) -> dict:
    """Package every B term and evidence occurrence for C, without sampling.

    Batches are transport chunks only; there is no candidate or term budget.
    """
    if not isinstance(batch_size, int) or isinstance(batch_size, bool) or batch_size < 1:
        raise ValueError("batch_size must be a positive integer")
    rows = _rows(extraction)
    occurrences: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        for item in row["keywords"]:
            occurrences[_key(item["term"])].append({"sentence_id": row["sentence_id"],
                                                      "term": item["term"], "quote": item["quote"]})
    terms = [{"term": term, "occurrences": occurrences[term]} for term in sorted(occurrences)]
    batches = [{"batch_id": f"c{i // batch_size + 1:04d}", "terms": terms[i:i + batch_size]}
               for i in range(0, len(terms), batch_size)]
    return {"schema_version": "graded-c-tasks-1", "normalization": "NFKC + casefold + whitespace collapse",
            "term_count": len(terms), "occurrence_count": sum(map(len, occurrences.values())),
            "global_merge_required": len(batches) > 1,
            "global_merge_rule": "Resolve aliases across every batch into one full-vocabulary lexicon before enumeration.",
            "batches": batches}


def _pair_id(source: str, target: str) -> str:
    payload = json.dumps([source, target], ensure_ascii=False, separators=(",", ":"))
    return "pair_" + sha256(payload.encode("utf-8")).hexdigest()


def enumerate_candidates(hierarchy: dict, extraction: dict | list, lexicon: dict) -> dict:
    """Enumerate all within-paragraph pairs and every cross-paragraph concept hit."""
    rows = _rows(extraction)
    validated = validate_lexicon(extraction, lexicon)
    nodes = [n for n in hierarchy.get("nodes", []) if n.get("type") == "sentence"]
    ids = [n["id"] for n in nodes]
    if len(ids) != len(set(ids)):
        raise ValueError("Hierarchy contains duplicate sentence IDs")
    by_id = {row["sentence_id"]: row for row in rows}
    if set(ids) != set(by_id):
        raise ValueError(f"Extraction/hierarchy sentence mismatch: missing={sorted(set(ids)-set(by_id))}, extra={sorted(set(by_id)-set(ids))}")
    order = {sid: i for i, sid in enumerate(ids)}
    para: dict[tuple[str, str], list[str]] = defaultdict(list)
    doc: dict[str, list[str]] = defaultdict(list)
    evidence: dict[str, dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
    term_concepts: dict[str, set[str]] = defaultdict(set)
    for concept in validated["concepts"]:
        for term in concept["terms"]:
            term_concepts[term].add(concept["concept_id"])
    # An unresolved alias decision must not erase exact lexical retrieval.
    # These deterministic singleton concepts never imply synonyms or agreement.
    exact_concepts = []
    for item in validated["unresolved_terms"]:
        term = item["term"]
        cid = "unresolved_exact_" + sha256(term.encode("utf-8")).hexdigest()
        if any(c["concept_id"] == cid for c in validated["concepts"]):
            raise ValueError(f"Reserved unresolved concept ID collision: {cid}")
        term_concepts[term].add(cid)
        exact_concepts.append({"concept_id": cid, "label": term, "terms": [term],
                               "rationale": "Exact normalized term retrieval for unresolved alias decision.",
                               "resolution": "unresolved_exact_only"})
    for node in nodes:
        sid, did, pid = node["id"], node["doc_id"], node["paragraph_id"]
        para[(did, pid)].append(sid)
        doc[did].append(sid)
        for keyword in by_id[sid]["keywords"]:
            for cid in term_concepts[_key(keyword["term"])]:
                entry = {"term": keyword["term"], "quote": keyword["quote"]}
                if entry not in evidence[sid][cid]:
                    evidence[sid][cid].append(entry)

    within = sum(len(group) * (len(group) - 1) // 2 for group in para.values())
    same_doc_total = sum(len(group) * (len(group) - 1) // 2 for group in doc.values())
    all_total = len(ids) * (len(ids) - 1) // 2
    universe = {"within_paragraph": within, "same_doc_cross_paragraph": same_doc_total - within,
                "cross_document": all_total - same_doc_total}
    pair_hits: dict[tuple[str, str], set[str]] = defaultdict(set)
    for group in para.values():
        for source, target in combinations(group, 2):
            pair_hits[(source, target)]  # All within-paragraph pairs, even no shared term.
    postings: dict[str, list[str]] = defaultdict(list)
    for sid in ids:
        for cid in evidence[sid]:
            postings[cid].append(sid)
    raw_cross_hits = 0
    for cid, posting in postings.items():
        for source, target in combinations(posting, 2):
            if order[source] > order[target]:
                source, target = target, source
            if (nodes[order[source]]["doc_id"], nodes[order[source]]["paragraph_id"]) != (nodes[order[target]]["doc_id"], nodes[order[target]]["paragraph_id"]):
                raw_cross_hits += 1
            pair_hits[(source, target)].add(cid)

    pairs, queries = [], []
    matched = {tier: 0 for tier in universe}
    for source, target in sorted(pair_hits, key=lambda p: (order[p[0]], order[p[1]])):
        left, right = nodes[order[source]], nodes[order[target]]
        if left["doc_id"] != right["doc_id"]:
            tier = "cross_document"
        elif left["paragraph_id"] != right["paragraph_id"]:
            tier = "same_doc_cross_paragraph"
        else:
            tier = "within_paragraph"
        concepts = sorted(pair_hits[(source, target)])
        matched[tier] += 1
        match_evidence = [{"concept_id": cid, "source": evidence[source][cid],
                           "target": evidence[target][cid]} for cid in concepts]
        pid = _pair_id(source, target)
        pair = {"pair_id": pid, "source": source, "target": target, "tier": tier,
                "matched_concepts": concepts, "match_evidence": match_evidence,
                "query_id": "q_" + pid, "question_template": QUESTION_TEMPLATE,
                "status": "awaiting_A"}
        pairs.append(pair)
        queries.append({**pair, "source_text": left["text"], "target_text": right["text"],
                        "source_location": {"doc_id": left["doc_id"], "paragraph_id": left["paragraph_id"]},
                        "target_location": {"doc_id": right["doc_id"], "paragraph_id": right["paragraph_id"]}})
    coverage = {"sentence_count": len(ids), "tiers": {
        tier: {"eligible_universe": universe[tier], "matched_candidates": matched[tier],
               "unmatched_space": universe[tier] - matched[tier]}
        for tier in universe},
        "duplicate_suppression": {"raw_cross_concept_pair_hits": raw_cross_hits,
                                  "unique_cross_pairs": matched["same_doc_cross_paragraph"] + matched["cross_document"],
                                  "suppressed_cross_concept_pair_hits": raw_cross_hits - matched["same_doc_cross_paragraph"] - matched["cross_document"]},
        "note": "Unmatched space was not retrieved by shared C concepts; this does not establish no semantic relation."}
    return {"schema_version": "graded-matching-1", "pairs": pairs, "queries": queries,
            "coverage": coverage,
            "concepts": {**validated, "retrieval_only_exact_concepts": exact_concepts}}


def extend_function_candidates(hierarchy: dict, extraction: dict | list, matches: dict) -> dict:
    """Append uncovered same-document explicit function bindings to a base ledger.

    Existing pair and query objects retain their positions and contents. Function
    bindings are retrieval evidence only; relation type remains for review.
    """
    rows = _rows(extraction)
    nodes = [n for n in hierarchy.get("nodes", []) if n.get("type") == "sentence"]
    by_id = {n["id"]: n for n in nodes}
    order = {n["id"]: i for i, n in enumerate(nodes)}
    if len(by_id) != len(nodes) or {r["sentence_id"] for r in rows} != set(by_id):
        raise ValueError("Function candidate extension requires aligned unique hierarchy and extraction sentences")
    if not isinstance(matches, dict) or not isinstance(matches.get("pairs"), list) or not isinstance(matches.get("queries"), list):
        raise ValueError("Normalized base matching must contain pairs and queries")
    existing = {p["pair_id"] for p in matches["pairs"]}
    if len(existing) != len(matches["pairs"]):
        raise ValueError("Base matching contains duplicate pair IDs")
    evidence: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for row in rows:
        sid = row["sentence_id"]
        for index, function in enumerate(row.get("functions", [])):
            if not isinstance(function, dict):
                raise ValueError(f"Invalid function for {sid}")
            for target_id in function.get("target_sentence_ids", []):
                if target_id == sid:
                    continue  # There is no distinct unordered sentence pair.
                if target_id not in by_id or by_id[target_id]["doc_id"] != by_id[sid]["doc_id"]:
                    raise ValueError(f"Function target must be an existing same-document sentence: {sid} -> {target_id}")
                source, target = sorted((sid, target_id), key=order.__getitem__)
                if _pair_id(source, target) in existing:
                    continue
                item = {"function_id": f"fn:{sid}:{index}",
                        "source_quote": function["source_quote"],
                        "function_type": function["function_type"],
                        "source_sentence_id": sid, "target_sentence_id": target_id,
                        "scope_sentence_ids": list(function.get("scope_sentence_ids", []))}
                if item not in evidence[(source, target)]:
                    evidence[(source, target)].append(item)
    pairs = list(matches["pairs"])
    queries = list(matches["queries"])
    additions = {"within_paragraph": 0, "same_doc_cross_paragraph": 0, "cross_document": 0}
    question = ("Review this explicit function-to-target binding using the full source "
                "sentences, paragraph, and document context. Determine the semantic "
                "relationship independently; the binding is retrieval evidence, not a "
                "prejudged relation. No lexical match is required.")
    for source, target in sorted(evidence, key=lambda pair: (order[pair[0]], order[pair[1]])):
        left, right = by_id[source], by_id[target]
        if left["paragraph_id"] == right["paragraph_id"]:
            matching_tier, tier = "within_paragraph", "paragraph"
        else:
            matching_tier, tier = "same_doc_cross_paragraph", "document"
        pid = _pair_id(source, target)
        pair = {"pair_id": pid, "source": source, "target": target,
                "tier": tier, "matching_tier": matching_tier,
                "matching_basis": "explicit_function_binding",
                "matched_concepts": [], "match_evidence": [],
                "functional_evidence": evidence[(source, target)],
                "query_id": "q_" + pid, "question_template": question,
                "status": "awaiting_A"}
        pairs.append(pair)
        queries.append({**pair, "source_text": left["text"], "target_text": right["text"],
                        "source_location": {"doc_id": left["doc_id"], "paragraph_id": left["paragraph_id"]},
                        "target_location": {"doc_id": right["doc_id"], "paragraph_id": right["paragraph_id"]}})
        additions[matching_tier] += 1
    coverage = deepcopy(matches["coverage"])
    for matching_tier, tier_row in coverage["tiers"].items():
        old = tier_row["matched_candidates"]
        count = additions.get(matching_tier, 0)
        tier_row["keyword_candidates"] = old
        tier_row["functional_binding_additions"] = count
        tier_row["matched_candidates"] = old + count
        tier_row["unmatched_space"] -= count
        if tier_row["unmatched_space"] < 0:
            raise ValueError(f"Functional additions exceed unmatched universe for {matching_tier}")
    coverage["note"] = (coverage.get("note", "") + " Explicit function target bindings provide an additional retrieval basis; "
                        "they do not establish a semantic relation.").strip()
    return {**matches, "base_pair_ids": [p["pair_id"] for p in matches["pairs"]],
            "pairs": pairs, "queries": queries, "coverage": coverage}
