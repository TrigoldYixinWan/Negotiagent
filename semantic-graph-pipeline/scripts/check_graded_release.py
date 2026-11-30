"""Read-only acceptance checks for a published graded run.

Exit 0: structurally consistent, every declared candidate processed.
Exit 2: candidate work or a live publication snapshot is pending (errors, if
any, are still reported). Exit 1: an invalid, otherwise non-pending release.
These checks mirror existing contracts; they do not certify semantic accuracy.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from itertools import combinations
import json
import math
from pathlib import Path
import re
import sqlite3
import time

from semgraph.hierarchy import validate_hierarchy
from semgraph.graded_ui import render_graded_ui


ROOT = Path(__file__).resolve().parents[1]
SHARED_EXPECTATIONS = {"documents": 15, "paragraphs": 280, "sentences": 604,
                       "paragraph_pairs": 662, "queries": 10976}
TIERS = ("paragraph", "document", "corpus")
CHANNELS = ("original_support", "original_refutation", "edited_support", "edited_refutation")
TERMINAL_RELATIONS = {"reviewed", "unresolved"}
TERMINAL_COUNTERFACTUALS = {"validated", "invalid", "unresolved", "not_applicable"}
_CJK = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _jsonl(path: Path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _render(sentences: list[dict], documents: dict[str, str]) -> str:
    """Same literal rendering contract as graded_counterfactual._render."""
    doc_ids = list(dict.fromkeys(s["doc_id"] for s in sentences))
    headers = ["[document:"+d+" | archive provenance] "+documents.get(d, d) for d in doc_ids]
    return "\n".join([*headers, *["["+s["id"]+" | reported evidence] "+s["text"] for s in sentences]])


def audit_release(run: Path, expectations: dict | None = None) -> dict:
    """Inspect files and a read-only ledger transaction; never repair or write."""
    run = Path(run)
    expected = SHARED_EXPECTATIONS if expectations is None else expectations
    errors: list[str] = []; pending: list[str] = []; checks: dict[str, bool] = {}
    counts: dict = {}

    def check(label, condition, message=None):
        good = bool(condition); group = label.split(":", 1)[0]
        checks[group] = checks.get(group, True) and good
        if not good: errors.append(message or label)

    required = ("graph.json", "hierarchy.json", "matching.json", "extraction.json", "index.html", "a_query_ledger.sqlite3")
    absent = [name for name in required if not (run/name).is_file()]
    if absent:
        return {"status": "invalid", "exit_code": 1, "errors": ["Missing artifact: "+name for name in absent],
                "pending": [], "checks": {}, "counts": {}, "scope": "Read-only structural acceptance; not semantic correctness."}
    try:
        early_connection = sqlite3.connect((run/"a_query_ledger.sqlite3").resolve().as_uri()+"?mode=ro", uri=True)
        try:
            counts["ledger_pending_at_start"] = early_connection.execute("SELECT COUNT(*) FROM queries WHERE relation_json IS NULL OR cf_json IS NULL").fetchone()[0]
        finally: early_connection.close()
        # Publishing is sequential. Retry a short-lived graph/HTML mismatch
        # instead of treating an in-progress publication as final corruption.
        for attempt in range(3):
            try:
                raw_graph = (run/"graph.json").read_text(encoding="utf-8")
                graph = json.loads(raw_graph)
                html = (run/"index.html").read_text(encoding="utf-8")
                stable = raw_graph == (run/"graph.json").read_text(encoding="utf-8")
                match = re.search(r'<script id="graph-data" type="application/json">(.*?)</script>', html, re.S)
                html_graph = json.loads(match.group(1)) if match else None
            except (OSError, ValueError):
                if attempt == 2: raise
                time.sleep(.1)
                continue
            if stable and html_graph == graph: break
            if attempt < 2: time.sleep(.1)
        if not stable or html_graph != graph:
            pending.append("Graph and HTML publication snapshots differ; wait for the next publication.")
        check("html_is_current_english_template", html == render_graded_ui(html_graph or graph),
              "Published HTML differs from the current offline English renderer.")
        check("html_has_english_product_labels", '<html lang="en">' in html and all(label in html for label in
              ("Source graph", "Query ledger", "Counterfactuals", "Coverage", "Resolved pairs", "Assessed", "Primary unresolved")))
        static_html = re.sub(r'(<script id="graph-data" type="application/json">).*?(</script>)', r'\1\2', html, flags=re.S)
        check("maintained_ui_labels_have_no_cjk", not _CJK.search(static_html))
        prompts = sorted((run/"prompts").glob("*.md"))
        check("english_prompt_files_present", bool(prompts))
        check("maintained_prompts_are_ascii_english", all(p.read_text(encoding="utf-8").isascii() for p in prompts))

        h = _json(run/"hierarchy.json")
        check("hierarchy_integrity", validate_hierarchy(h, raise_on_error=False)["valid"])
        check("graph_contains_same_hierarchy", graph.get("hierarchy") == h)
        source = {s["id"]: s for s in h["nodes"] if s["type"] == "sentence"}
        docs = {d["id"]: d.get("filename", d["id"]) for d in h["nodes"] if d["type"] == "document"}
        paragraphs = [p for p in h["nodes"] if p["type"] == "paragraph"]
        sentences = graph.get("sentences", [])
        check("unique_graph_sentence_ids", len({s.get("id") for s in sentences}) == len(sentences))
        check("all_source_sentence_ids_retained", {s.get("id") for s in sentences} == set(source))
        check("source_text_and_offsets_retained", all(all(s.get(key) == source[s["id"]].get(key)
              for key in ("text", "start", "end", "doc_id", "parent_id")) for s in sentences if s.get("id") in source))
        ext = _json(run/"extraction.json")
        check("extraction_covers_all_sentences", len(ext.get("sentences", [])) == len(source) and
              {s.get("sentence_id") for s in ext.get("sentences", [])} == set(source))
        counts.update(documents=len(docs), paragraphs=len(paragraphs), sentences=len(source))
        for key in ("documents", "paragraphs", "sentences"):
            if key in expected: check("expected_"+key, counts[key] == expected[key])
        groups = defaultdict(list); by_doc = defaultdict(list)
        for sid, s in source.items(): groups[s["parent_id"]].append(sid); by_doc[s["doc_id"]].append(sid)
        paragraph_pairs = {tuple(sorted(pair)) for ids in groups.values() for pair in combinations(ids, 2)}
        universes = {"paragraph": len(paragraph_pairs),
                     "document": sum(math.comb(len(ids), 2) for ids in by_doc.values())-len(paragraph_pairs)}
        universes["corpus"] = math.comb(len(source), 2)-universes["document"]-universes["paragraph"]
        counts["paragraph_pairs"] = len(paragraph_pairs)
        if "paragraph_pairs" in expected: check("expected_paragraph_pair_universe", len(paragraph_pairs) == expected["paragraph_pairs"])

        queries = graph.get("queries", []); relations = graph.get("relations", []); cfs = graph.get("counterfactuals", [])
        qmap = {q.get("pair_id"): q for q in queries}; rmap = {r.get("pair_id"): r for r in relations}
        cmap = {c.get("pair_id"): c for c in cfs}
        check("unique_query_pairs", len(qmap) == len(queries))
        check("unique_endpoint_pairs", len({tuple(sorted((q.get("source", ""), q.get("target", "")))) for q in queries}) == len(queries))
        check("unique_query_ids", len({q.get("query_id") for q in queries}) == len(queries))
        check("unique_pair_judgments", len(rmap) == len(relations))
        check("unique_counterfactual_screenings", len(cmap) == len(cfs))
        check("result_pairs_belong_to_queries", set(rmap) <= set(qmap) and set(cmap) <= set(qmap))
        counts["queries"] = len(queries)
        if "queries" in expected: check("expected_query_count", len(queries) == expected["queries"])
        check("all_paragraph_pairs_planned", {tuple(sorted((q["source"], q["target"])))
              for q in queries if q.get("tier") == "paragraph"} == paragraph_pairs)
        matching = _json(run/"matching.json")
        mpairs = {p["pair_id"]: p for p in matching.get("pairs", [])}
        check("queries_match_candidate_inventory", set(mpairs) == set(qmap) and len(mpairs) == len(matching.get("pairs", [])))
        matching_ids = [p.get("pair_id") for p in matching.get("pairs", [])]
        check("query_candidate_order", [q.get("pair_id") for q in queries] == matching_ids)
        check("query_sequence_contiguous", [q.get("a_plan_sequence") for q in queries] == list(range(1, len(queries)+1)))
        functions = graph.get("functions", [])
        fmap = {f.get("function_id"): f for f in functions}
        additions = [q for q in queries if q.get("matching_basis") == "explicit_function_binding"]
        base_ids = matching.get("base_pair_ids")
        if base_ids is not None or additions:
            valid_base = isinstance(base_ids, list) and len(set(base_ids)) == len(base_ids)
            check("functional_additions_base_inventory", valid_base)
            if valid_base:
                check("functional_additions_append_only", matching_ids[:len(base_ids)] == base_ids and
                      all(p.get("matching_basis") == "explicit_function_binding" for p in matching.get("pairs", [])[len(base_ids):]) and
                      not any(p.get("matching_basis") == "explicit_function_binding" for p in matching.get("pairs", [])[:len(base_ids)]))
                revision = _json(run/"revision.json") if (run/"revision.json").is_file() else {}
                if revision.get("base_matching_path"):
                    base_path = Path(revision["base_matching_path"])
                    if not base_path.is_absolute():
                        base_path = (run/base_path) if (run/base_path).is_file() else ROOT/base_path
                    original_matching = _json(base_path)
                    original_pairs = original_matching.get("pairs", [])
                    check("functional_additions_external_base_order", base_ids == [p.get("pair_id") for p in original_pairs])
                    check("functional_additions_external_base_unchanged", matching.get("pairs", [])[:len(base_ids)] == original_pairs)
        for q in queries:
            pid = q["pair_id"]
            check("query_endpoints:"+pid, q.get("source") in source and q.get("target") in source and q["source"] != q["target"])
            if q.get("source") not in source or q.get("target") not in source: continue
            a, b = source[q["source"]], source[q["target"]]
            tier = "paragraph" if a["parent_id"] == b["parent_id"] else "document" if a["doc_id"] == b["doc_id"] else "corpus"
            check("query_tier:"+pid, q.get("tier") == tier)
            check("query_candidate_identity:"+pid, pid in mpairs and all(q.get(k) == mpairs[pid].get(k) for k in ("source", "target", "tier")))
            if q.get("matching_basis") == "explicit_function_binding":
                proof = q.get("functional_evidence")
                proof_ok = isinstance(proof, list) and bool(proof) and a["doc_id"] == b["doc_id"]
                if proof_ok:
                    for evidence in proof:
                        if not isinstance(evidence, dict):
                            proof_ok = False; break
                        f = fmap.get(evidence.get("function_id"), {})
                        actor, target = evidence.get("source_sentence_id"), evidence.get("target_sentence_id")
                        scope = evidence.get("scope_sentence_ids", [])
                        proof_ok = proof_ok and bool(f) and actor == f.get("source_sentence_id") and actor != target
                        proof_ok = proof_ok and target in f.get("target_sentence_ids", []) and {actor, target} == {q.get("source"), q.get("target")}
                        proof_ok = proof_ok and isinstance(scope, list) and set(scope) == set(f.get("scope_sentence_ids", [])) and {actor, target} <= set(scope)
                        proof_ok = proof_ok and evidence.get("source_quote") == f.get("source_quote") and evidence.get("function_type") == f.get("function_type")
                check("query_function_binding_evidence:"+pid, proof_ok)
                check("query_function_binding_inventory:"+pid, pid in mpairs and mpairs[pid].get("matching_basis") == "explicit_function_binding" and mpairs[pid].get("functional_evidence") == proof)
            else:
                check("query_matching_basis_identity:"+pid, q.get("matching_basis") == mpairs.get(pid, {}).get("matching_basis"))
            if tier != "paragraph":
                check("query_has_matching_concept:"+pid, bool(q.get("matched_concepts")) or (q.get("matching_basis") == "explicit_function_binding" and proof_ok))
        for r in relations:
            pid = r["pair_id"]; q = qmap.get(pid, {})
            check("relation_endpoint_identity:"+pid, all(r.get(k) == q.get(k) for k in ("source", "target", "tier")))
            if r.get("status") not in TERMINAL_RELATIONS: pending.append("Nonterminal relation: "+str(pid))
        expected_edges = []
        for r in relations:
            common = {k: r.get(k) for k in ("pair_id", "source", "target", "tier", "model", "reasoning_effort")}
            for index, edge in enumerate([r, *r.get("additional_relations", [])]):
                if edge.get("relation_type") == "none": continue
                expected_edges.append({**common, **{k: v for k, v in edge.items() if k != "additional_relations"},
                                       "edge_id": r["pair_id"]+":"+str(index), "primary": index == 0})
        check("multiplex_edges_equal_pair_expansion", graph.get("semantic_edges", []) == expected_edges)
        check("unique_semantic_edge_ids", len({e.get("edge_id") for e in graph.get("semantic_edges", [])}) == len(expected_edges))
        for r in graph.get("semantic_edges", []):
            key = r.get("edge_id", "unknown")
            check("semantic_scope:"+key, set(r.get("scope_sentence_ids", [])) <= source.keys())
            for i, e in enumerate(r.get("evidence", [])):
                sid, a, b = e.get("sentence_id"), e.get("start"), e.get("end")
                good = sid in source and type(a) is int and type(b) is int and 0 <= a < b <= len(source[sid]["text"])
                check("semantic_evidence:"+key+":"+str(i), good and ("quote" not in e or source[sid]["text"][a:b] == e["quote"]))
        check("unique_function_ids", len({f.get("function_id") for f in functions}) == len(functions))
        speaker_ids_by_endpoint = defaultdict(set)
        for f in functions:
            fid = f.get("function_id", "unknown"); sid = f.get("source_sentence_id")
            scope, targets = set(f.get("scope_sentence_ids", [])), set(f.get("target_sentence_ids", []))
            check("function_source:"+fid, sid in source and bool(f.get("source_quote")) and f["source_quote"] in source[sid]["text"])
            check("function_target_scope:"+fid, targets <= source.keys() and scope <= source.keys() and sid in scope and targets <= scope)
            check("function_conditions:"+fid, all(isinstance(c, str) and any(c in source[s]["text"] for s in scope if s in source) for c in f.get("condition_quotes", [])))
            speaker_evidence = f.get("speaker_evidence", [])
            check("function_speaker_evidence_known:"+fid,
                  all(isinstance(e, dict) and e.get("sentence_id") in source for e in speaker_evidence))
            speaker_ids_by_endpoint[sid].update(e.get("sentence_id") for e in speaker_evidence if isinstance(e, dict))

        speaker_screenings = 0
        for c in cfs:
            pid = c.get("pair_id"); q = qmap.get(pid, {})
            check("counterfactual_endpoint_identity:"+str(pid), all(c.get(k) == q.get(k) for k in ("source", "target", "tier")))
            original_ids = c.get("source_sentence_ids", [])
            context_ids = set(original_ids)
            check("counterfactual_context_ids:"+str(pid), len(original_ids) == len(context_ids) and context_ids <= source.keys())
            speaker_ids = speaker_ids_by_endpoint[q.get("source")] | speaker_ids_by_endpoint[q.get("target")]
            speaker_paragraph_ids = {sid for evidence_id in speaker_ids if evidence_id in source
                                     for sid in groups[source[evidence_id]["parent_id"]]}
            if speaker_ids: speaker_screenings += 1
            # D consumes these premises even when it declines to construct an
            # edit. Check every screening, not just validated comparisons.
            check("counterfactual_speaker_evidence_context:"+str(pid), speaker_ids <= context_ids)
            check("counterfactual_speaker_paragraph_context:"+str(pid), speaker_paragraph_ids <= context_ids)
            status = c.get("status")
            if status not in TERMINAL_COUNTERFACTUALS: pending.append("Nonterminal counterfactual: "+str(pid))
            if status != "validated":
                check("no_unvalidated_numeric_effect:"+str(pid), c.get("raw_support_change") is None and c.get("raw_refutation_change") is None)
            else:
                scores_ok = all(type(c.get(k)) is int and c[k] in (0, 1) for k in CHANNELS)
                check("validated_has_constructed_worlds:"+str(pid), bool(c.get("edits")) and bool(c.get("original_text")) and bool(c.get("edited_text")))
                check("validated_semantic_contract:"+str(pid), scores_ok and c.get("edit_valid") is True and c.get("binding_ok") is True and c.get("scope_ok") is True)
                check("validated_difference:"+str(pid), scores_ok and c.get("raw_support_change") == c["edited_support"]-c["original_support"] and c.get("raw_refutation_change") == c["edited_refutation"]-c["original_refutation"])
            if status in {"invalid", "not_applicable"}:
                check("invalid_or_inapplicable_scores_null:"+str(pid), all(c.get(k) is None for k in CHANNELS))
            edits = c.get("edits", [])
            if not edits: continue
            check("one_endpoint_literal_edit:"+str(pid), len(edits) == 1)
            if not set(original_ids) <= source.keys(): continue
            originals = [source[sid] for sid in original_ids]
            replay = {s["id"]: s["text"] for s in originals}
            for e in edits:
                sid, old, new = e.get("sentence_id"), e.get("old_text"), e.get("new_text")
                good = sid in {q.get("source"), q.get("target")} and sid in replay and isinstance(old, str) and bool(old) and isinstance(new, str)
                good = good and replay[sid].count(old) == 1 and old != new and type(e.get("start")) is int and e.get("start") == replay[sid].index(old) and e.get("operation") == "replace"
                check("exact_literal_edit:"+str(pid), good)
                if good: replay[sid] = replay[sid].replace(old, new, 1)
            edited = [{**s, "text": replay[s["id"]]} for s in originals if replay[s["id"]].strip()]
            check("rendered_original_replays:"+str(pid), c.get("original_text") == _render(originals, docs))
            check("rendered_edit_replays:"+str(pid), c.get("edited_text") == _render(edited, docs))
            check("preserved_conditions_replay:"+str(pid), all(condition and condition in c.get("original_text", "") and condition in c.get("edited_text", "") for condition in c.get("preserved_conditions", [])))

        coverage = graph.get("coverage", {})
        for key in ("documents", "paragraphs", "sentences"):
            check("coverage_source:"+key, coverage.get("source", {}).get(key) == counts[key])
        bound_pairs = {frozenset((f.get("source_sentence_id"), target)) for f in functions
                       for target in f.get("target_sentence_ids", []) if target != f.get("source_sentence_id")}
        query_pairs = {frozenset((q.get("source"), q.get("target"))): q.get("pair_id") for q in queries}
        bound_planned = sum(pair in query_pairs for pair in bound_pairs)
        bound_screened = sum(pair in query_pairs and query_pairs[pair] in cmap for pair in bound_pairs)
        bound_coverage = {"total": len(bound_pairs), "planned": bound_planned, "screened": bound_screened,
                          "pending": bound_planned-bound_screened, "not_planned": len(bound_pairs)-bound_planned}
        if "functional_target_pairs" in coverage or base_ids is not None:
            check("functional_target_pair_coverage", coverage.get("functional_target_pairs") == bound_coverage)
        if base_ids is not None:
            check("functional_target_pairs_all_planned", bound_planned == len(bound_pairs))
        counts["functional_target_pairs"] = bound_coverage
        actual_tiers = {}
        for tier in TIERS:
            qq = [q for q in queries if q.get("tier") == tier]
            rr = [r for r in relations if r.get("tier") == tier]
            cc = [c for c in cfs if c.get("tier") == tier]
            actual = {"universe": universes[tier], "matched": len(qq), "planned": len(qq), "reviewed": len(rr),
                      "pending": len(qq)-len(rr), "unmatched": universes[tier]-len(qq),
                      "unresolved": sum(r.get("status") == "unresolved" for r in rr)}
            claim_counts = {
                "unresolved_any_claim": sum(any(e.get("status") == "unresolved" for e in [r, *r.get("additional_relations", [])]) for r in rr),
                "unresolved_claims": sum(e.get("status") == "unresolved" for r in rr for e in [r, *r.get("additional_relations", [])]),
            }
            for k, v in claim_counts.items():
                # An older live worker may still publish the previous schema.
                # A final release must expose both claim-level counts.
                if k in coverage.get(tier, {}) or graph.get("metadata", {}).get("execution_status") == "complete_declared_candidate_set":
                    check("coverage_"+tier+":"+k, coverage.get(tier, {}).get(k) == v)
            basis_counts = {"keyword_candidates": sum(q.get("matching_basis") != "explicit_function_binding" for q in qq),
                            "functional_binding_additions": sum(q.get("matching_basis") == "explicit_function_binding" for q in qq)}
            for k, v in basis_counts.items():
                if k in coverage.get(tier, {}) or base_ids is not None or additions:
                    check("coverage_"+tier+":"+k, coverage.get(tier, {}).get(k) == v)
            actual_cf = {"planned": len(qq), "screened": len(cc), "constructed": sum(bool(c.get("edits")) for c in cc),
                         "validated": sum(c.get("status") == "validated" for c in cc),
                         "not_applicable": sum(c.get("status") == "not_applicable" for c in cc),
                         "unresolved": sum(c.get("status") in {"invalid", "unresolved"} for c in cc), "pending": len(qq)-len(cc)}
            for k, v in actual.items(): check("coverage_"+tier+":"+k, coverage.get(tier, {}).get(k) == v)
            for k, v in actual_cf.items(): check("counterfactual_coverage_"+tier+":"+k, coverage.get(tier, {}).get("counterfactual", {}).get(k) == v)
            actual_tiers[tier] = {**actual, **claim_counts, **basis_counts, "counterfactual": actual_cf}
        global_cf = {"planned": len(queries), "screened": len(cfs), "constructed": sum(bool(c.get("edits")) for c in cfs),
                     "valid": sum(c.get("edit_valid") is True and c.get("status") == "validated" for c in cfs),
                     "unresolved": sum(c.get("status") in {"unresolved", "invalid"} for c in cfs),
                     "not_applicable": sum(c.get("status") == "not_applicable" for c in cfs), "pending": len(queries)-len(cfs)}
        for k, v in global_cf.items(): check("counterfactual_coverage_global:"+k, coverage.get("counterfactual", {}).get(k) == v)
        counts.update(pair_judgments=len(relations), semantic_edges=len(expected_edges), functions=len(functions),
                      counterfactuals=len(cfs), counterfactual_speaker_context_screenings=len(cfs),
                      counterfactuals_with_speaker_premises=speaker_screenings,
                      base_candidates=len(queries)-len(additions), functional_binding_additions=len(additions), tiers=actual_tiers)
        counts["initial_pass_rows_not_counted"] = len(_jsonl(run/"b_paragraph_primed.jsonl")) if (run/"b_paragraph_primed.jsonl").exists() else 0

        uri = (run/"a_query_ledger.sqlite3").resolve().as_uri()+"?mode=ro"
        connection = sqlite3.connect(uri, uri=True)
        try:
            connection.execute("BEGIN")
            dbrows = connection.execute("SELECT pair_id,sequence,tier,query_json,relation_json,cf_json,status FROM queries ORDER BY sequence").fetchall()
        finally: connection.close()
        check("ledger_candidate_ids", {r[0] for r in dbrows} == set(qmap) and len(dbrows) == len(queries))
        counts["ledger_rows"] = len(dbrows)
        counts["ledger_pending"] = sum(r[4] is None or r[5] is None for r in dbrows)
        db_relations = [json.loads(r[4]) for r in dbrows if r[4] is not None]
        db_cfs = [json.loads(r[5]) for r in dbrows if r[5] is not None]
        snapshot_agrees = db_relations == relations and db_cfs == cfs
        if not snapshot_agrees:
            pending.append("Live ledger and published graph result snapshots differ; a fresh publication is required.")
        for pid, seq, tier, raw, relation, cf, status in dbrows:
            q = json.loads(raw); published = qmap.get(pid, {})
            expected_q = {**q, "status": "reviewed" if pid in rmap else "pending"}
            check("ledger_query_identity:"+pid, published == expected_q and seq == published.get("a_plan_sequence") and tier == published.get("tier"))
        if counts["ledger_pending"]:
            pending.append(str(counts["ledger_pending"])+" candidate ledger entries still lack final relation or counterfactual results.")
        if set(rmap) != set(qmap) or set(cmap) != set(qmap):
            pending.append("The published candidate set is not fully assessed and screened.")
        complete = not pending
        if complete:
            if base_ids is not None:
                check("functional_target_pairs_all_screened", bound_screened == len(bound_pairs))
            for c in cfs:
                validation = c.get("validation")
                if validation is not None:
                    check("counterfactual_validation_global_pair_id:"+str(c.get("pair_id")),
                          isinstance(validation, dict) and validation.get("pair_id") == c.get("pair_id"))
        check("completion_label_not_premature", graph.get("metadata", {}).get("execution_status") != "complete_declared_candidate_set" or complete,
              "The graph claims candidate-set completion while work or publication is pending.")
        for role, effort in (("B", "medium"), ("C", "medium"), ("D", "low")):
            value = graph.get("metadata", {}).get("model_roles", {}).get(role, {})
            check("approved_model_role:"+role, value.get("model") == "gpt-6-sol" and value.get("reasoning_effort") == effort)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as exc:
        errors.append("Artifact read/contract error: "+type(exc).__name__+": "+str(exc))
        if counts.get("ledger_pending_at_start", 0):
            pending.append("Candidate processing is still active; an artifact snapshot could not be fully inspected.")
    code = 2 if pending else 1 if errors else 0
    return {"status": "pending_with_errors" if pending and errors else "pending" if pending else "invalid" if errors else "complete_declared_candidate_set",
            "exit_code": code, "errors": errors, "pending": pending, "checks": checks, "counts": counts,
            "scope": "Read-only structural acceptance of the declared candidate set; initial-pass rows excluded; not semantic accuracy or all possible relationships."}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, default=ROOT/"runs/shared_graded_release_v3")
    parser.add_argument("--expected-sentences", type=int, default=604)
    parser.add_argument("--expected-paragraph-pairs", type=int, default=662)
    parser.add_argument("--expected-queries", type=int, default=10976)
    args = parser.parse_args(argv)
    expected = {**SHARED_EXPECTATIONS, "sentences": args.expected_sentences,
                "paragraph_pairs": args.expected_paragraph_pairs, "queries": args.expected_queries}
    report = audit_release(args.run, expected)
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return report["exit_code"]


if __name__ == "__main__":
    raise SystemExit(main())
