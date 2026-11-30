import json
from copy import deepcopy

import pytest

from semgraph.artifacts import fingerprint
from semgraph.graded_matching import (
    LEXICON_SCHEMA, build_matching_tasks, enumerate_candidates, extend_function_candidates, merge_lexicon_parts,
    missing_lexicon_terms, validate_lexicon,
)
from semgraph.graded_pipeline import GradedManager


def fixture():
    nodes = [{"id": "corpus", "type": "corpus"}]
    locations = [
        ("d1:p1:s001", "d1", "p1", "Police may enter."),
        ("d1:p1:s002", "d1", "p1", "Officers cannot enter."),
        ("d1:p2:s001", "d1", "p2", "Police have permission."),
        ("d2:p1:s001", "d2", "p1", "Officers can leave."),
        ("d2:p2:s001", "d2", "p2", "Unrelated note."),
    ]
    terms = [
        [("police", "Police"), ("permission", "may")],
        [("officers", "Officers"), ("prohibition", "cannot")],
        [("police", "Police"), ("permission", "permission")],
        [("officers", "Officers"), ("leave", "leave")],
        [("note", "note")],
    ]
    for sid, did, pid, text in locations:
        nodes.append({"id": sid, "type": "sentence", "doc_id": did,
                      "paragraph_id": pid, "text": text})
    rows = [{"sentence_id": sid, "keywords": [{"term": t, "quote": q} for t, q in words],
             "propositions": [], "functions": []}
            for (sid, _, _, _), words in zip(locations, terms)]
    lexicon = {"concepts": [
        {"concept_id": "actor", "label": "police officers", "terms": ["police", "officers"],
         "rationale": "Same actor role in these quotes."},
        {"concept_id": "permission", "label": "permission", "terms": ["permission"],
         "rationale": "Permission claim."},
        {"concept_id": "prohibition", "label": "prohibition", "terms": ["prohibition"],
         "rationale": "Denial of permission."},
    ], "unresolved_terms": [{"term": "leave", "reason": "No supported alias."},
                            {"term": "note", "reason": "No supported alias."}]}
    return {"nodes": nodes}, {"sentences": rows}, lexicon


def test_lexicon_schema_is_strict_and_complete():
    assert LEXICON_SCHEMA["additionalProperties"] is False
    assert set(LEXICON_SCHEMA["required"]) == {"concepts", "unresolved_terms"}
    h, extraction, lexicon = fixture()
    result = validate_lexicon(extraction, lexicon)
    assert result["coverage"]["distinct_b_terms"] == 6
    assert result["coverage"]["silent_omissions"] == 0
    lexicon["unresolved_terms"].pop()
    with pytest.raises(ValueError, match="silently omitted"):
        validate_lexicon(extraction, lexicon)


def test_all_tiers_counts_and_no_top_k():
    h, extraction, lexicon = fixture()
    result = enumerate_candidates(h, extraction, lexicon)
    assert [(p["source"], p["target"], p["tier"]) for p in result["pairs"]] == [
        ("d1:p1:s001", "d1:p1:s002", "within_paragraph"),
        ("d1:p1:s001", "d1:p2:s001", "same_doc_cross_paragraph"),
        ("d1:p1:s001", "d2:p1:s001", "cross_document"),
        ("d1:p1:s002", "d1:p2:s001", "same_doc_cross_paragraph"),
        ("d1:p1:s002", "d2:p1:s001", "cross_document"),
        ("d1:p2:s001", "d2:p1:s001", "cross_document"),
    ]
    tiers = result["coverage"]["tiers"]
    assert {k: v["eligible_universe"] for k, v in tiers.items()} == {
        "within_paragraph": 1, "same_doc_cross_paragraph": 3, "cross_document": 6}
    assert {k: v["matched_candidates"] for k, v in tiers.items()} == {
        "within_paragraph": 1, "same_doc_cross_paragraph": 2, "cross_document": 3}
    assert result["coverage"]["duplicate_suppression"]["suppressed_cross_concept_pair_hits"] == 1
    assert len(result["queries"]) == len(result["pairs"])
    assert all(q["status"] == "awaiting_A" and q["source_text"] and q["target_text"]
               for q in result["queries"])
    assert result == enumerate_candidates(h, extraction, lexicon)


def test_unresolved_terms_retrieve_exact_matches_and_batches_preserve_vocabulary():
    h, extraction, lexicon = fixture()
    extraction["sentences"][4]["keywords"] = [{"term": "LEAVE", "quote": "leave"}]
    h["nodes"][-1]["text"] = "Unrelated leave note."
    lexicon["unresolved_terms"] = [lexicon["unresolved_terms"][0]]
    result = enumerate_candidates(h, extraction, lexicon)
    assert any(p["source"] == "d2:p1:s001" and p["target"] == "d2:p2:s001"
               for p in result["pairs"])
    tasks = build_matching_tasks(extraction, batch_size=2)
    assert tasks["global_merge_required"]
    assert sum(len(b["terms"]) for b in tasks["batches"]) == tasks["term_count"]
    assert build_matching_tasks(extraction)["global_merge_required"] is False


def test_genuine_partition_merge_preserves_existing_decisions_and_rejects_gaps():
    _, extraction, lexicon = fixture()
    base = {"concepts": [dict(c) for c in lexicon["concepts"]],
            "unresolved_terms": [lexicon["unresolved_terms"][0]]}
    part = {"requested_terms": ["note"], "response": {
        "concepts": [{"concept_id": "actor", "label": "broader label", "terms": ["note"],
                      "rationale": "Model's additional retrieval decision."}],
        "unresolved_terms": []}}
    merged = merge_lexicon_parts(extraction, base, [part])
    assert merged["concepts"][0]["label"] == "police officers"
    assert "note" in merged["concepts"][0]["terms"]
    with pytest.raises(ValueError, match="silently omitted"):
        merge_lexicon_parts(extraction, base, [])


def test_standard_matching_recovers_missing_terms_with_checkpointed_c_parts(tmp_path):
    hierarchy, extraction, complete = fixture()
    hierarchy["nodes"] += [
        {"id": "d1", "type": "document", "filename": "one.docx"},
        {"id": "d2", "type": "document", "filename": "two.docx"},
    ]
    for node in hierarchy["nodes"]:
        if node["type"] == "sentence":
            node["parent_id"] = f'{node["doc_id"]}:{node["paragraph_id"]}'
    partial = {"concepts": complete["concepts"],
               "unresolved_terms": [complete["unresolved_terms"][0]]}
    assert missing_lexicon_terms(extraction, partial) == ["note"]
    correction = {"concepts": [], "unresolved_terms": [complete["unresolved_terms"][1]]}
    prompt_dir = tmp_path / "prompts"
    prompt_dir.mkdir()
    (prompt_dir / "agent_c_match.md").write_text("Grounded C decisions in JSON only.", encoding="utf-8")
    manager = GradedManager.__new__(GradedManager)
    manager.run = tmp_path
    manager.prompts = prompt_dir
    manager.h = hierarchy
    manager.cfg = {"models": {"C": {"model": "gpt-6-sol", "effort": "medium"}},
                   "execution": {"retries": 3}}

    class FakeBackend:
        def __init__(self):
            self.calls = []

        def complete(self, task, payload, prompt, schema):
            self.calls.append((task, payload))
            response = partial if task == "global_keyword_matching" else correction
            request = {"task": task, "input": payload, "prompt": prompt, "schema": schema,
                       "model": "gpt-6-sol", "reasoning_effort": "medium", "role": "C"}
            path = tmp_path / "model_calls" / "C" / fingerprint(request)[:24]
            path.mkdir(parents=True, exist_ok=True)
            (path / "request.json").write_text(json.dumps(request), encoding="utf-8")
            (path / "result.json").write_text(json.dumps(response), encoding="utf-8")
            return response

    backend = FakeBackend()
    manager.backend = lambda role: backend
    matches = manager.matching(extraction)
    assert len(backend.calls) == 4
    assert backend.calls[-1][0] == "global_keyword_matching_incremental"
    assert backend.calls[-1][1]["source_sentences"]
    assert len(matches["pairs"]) == 6
    manifest = json.loads((tmp_path / "c_lexicon_provenance.json").read_text(encoding="utf-8"))
    assert len(manifest["parts"]) == 1
    assert manifest["parts"][0]["requested_terms"] == ["note"]
    assert (tmp_path / manifest["base_result"]).exists()
    assert (tmp_path / manifest["parts"][0]["result_path"]).exists()
    assert manager.load_matching(extraction) == matches


def test_function_bindings_append_only_missing_pairs_and_preserve_base_order():
    hierarchy, extraction, lexicon = fixture()
    new_nodes = [
        {"id": "d1:p3:s001", "type": "sentence", "doc_id": "d1", "paragraph_id": "p3", "text": "Repair is pending."},
        {"id": "d1:p4:s001", "type": "sentence", "doc_id": "d1", "paragraph_id": "p4", "text": "Review is pending."},
    ]
    hierarchy["nodes"][4:4] = new_nodes
    extraction["sentences"].extend([
        {"sentence_id": n["id"], "keywords": [{"term": n["paragraph_id"], "quote": "pending"}],
         "propositions": [], "functions": []} for n in new_nodes])
    lexicon["unresolved_terms"].extend([
        {"term": "p3", "reason": "Distinct term."}, {"term": "p4", "reason": "Distinct term."}])
    base = enumerate_candidates(hierarchy, extraction, lexicon)
    tiers = {"within_paragraph": "paragraph", "same_doc_cross_paragraph": "document", "cross_document": "corpus"}
    for item in base["pairs"] + base["queries"]:
        item["matching_tier"] = item["tier"]
        item["tier"] = tiers[item["tier"]]
    rank = {"paragraph": 0, "document": 1, "corpus": 2}
    for name in ("pairs", "queries"):
        base[name].sort(key=lambda p: (rank[p["tier"]], p["source"], p["target"]))
    base_copy = deepcopy(base)
    extraction["sentences"][0]["functions"] = [
        {"function_type": "request", "source_quote": "Police may enter",
         "target_sentence_ids": ["d1:p4:s001", "d1:p2:s001"],
         "scope_sentence_ids": ["d1:p1:s001", "d1:p4:s001"]}]
    extraction["sentences"][1]["functions"] = [
        {"function_type": "contrast", "source_quote": "cannot enter",
         "target_sentence_ids": ["d1:p3:s001"], "scope_sentence_ids": ["d1:p1:s002"]}]
    extraction["sentences"][-2]["functions"] = [
        {"function_type": "feedback", "source_quote": "Repair is pending",
         "target_sentence_ids": ["d1:p1:s002"], "scope_sentence_ids": ["d1:p3:s001"]}]
    result = extend_function_candidates(hierarchy, extraction, base)
    n = len(base["pairs"])
    assert base == base_copy
    assert result["pairs"][:n] == base["pairs"]
    assert result["queries"][:n] == base["queries"]
    assert result["pairs"][0] is base["pairs"][0]
    assert result["base_pair_ids"] == [p["pair_id"] for p in base["pairs"]]
    assert [(p["source"], p["target"]) for p in result["pairs"][n:]] == [
        ("d1:p1:s001", "d1:p4:s001"), ("d1:p1:s002", "d1:p3:s001")]
    assert [len(p["functional_evidence"]) for p in result["pairs"][n:]] == [1, 2]
    assert all(p["tier"] == "document" and p["matching_tier"] == "same_doc_cross_paragraph"
               and p["matching_basis"] == "explicit_function_binding" and p["matched_concepts"] == []
               and p["match_evidence"] == [] for p in result["pairs"][n:])
    tier = result["coverage"]["tiers"]["same_doc_cross_paragraph"]
    original = base["coverage"]["tiers"]["same_doc_cross_paragraph"]
    assert tier["keyword_candidates"] == original["matched_candidates"]
    assert tier["functional_binding_additions"] == 2
    assert tier["matched_candidates"] == original["matched_candidates"] + 2
    assert tier["unmatched_space"] == original["unmatched_space"] - 2
