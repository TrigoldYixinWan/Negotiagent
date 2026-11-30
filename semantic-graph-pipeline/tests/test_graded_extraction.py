import copy
import json

import pytest

from semgraph.graded_extraction import (
    EXTRACTION_SCHEMA, RELATION_SCHEMA, FUNCTION_SPEAKER_SCHEMA,
    build_extraction_tasks, build_relation_tasks, build_function_speaker_tasks,
    validate_extraction, validate_relations, validate_function_speakers,
)


def fixture_hierarchy():
    a, b, c = "d1:p1:s001", "d1:p1:s002", "d2:p1:s001"
    return {"nodes": [
        {"id": "d1", "type": "document", "filename": "one.docx"},
        {"id": "d2", "type": "document", "filename": "two.docx"},
        {"id": "d1:p1", "type": "paragraph", "doc_id": "d1", "text": "Food is required. Yes."},
        {"id": "d2:p1", "type": "paragraph", "doc_id": "d2", "text": "A heading"},
        {"id": a, "type": "sentence", "doc_id": "d1", "parent_id": "d1:p1", "text": "Food is required.",
         "start": 0, "end": 17, "unit_kind": "sentence"},
        {"id": b, "type": "sentence", "doc_id": "d1", "parent_id": "d1:p1", "text": "Yes.",
         "start": 18, "end": 22, "unit_kind": "sentence"},
        {"id": c, "type": "sentence", "doc_id": "d2", "parent_id": "d2:p1", "text": "A heading",
         "start": 0, "end": 9, "unit_kind": "fragment"},
    ]}, a, b, c


def fixture_extraction(a, b, c):
    return [
        {"doc_id": "d1", "sentences": [
            {"sentence_id": a, "keywords": [{"term": "Food", "quote": "Food"}],
             "propositions": [{"text": "Food is required", "evidence": [{"sentence_id": a, "start": 0, "end": 17}],
                               "speaker": "document", "polarity": "positive", "modality": "asserted", "conditions": []}],
             "functions": [{"function_type": "requirement", "source_quote": "Food is required",
                            "target_sentence_ids": [a], "scope_sentence_ids": [a], "condition_quotes": [],
                            "status": "resolved", "resolution_note": "Explicit requirement."}]},
            {"sentence_id": b, "keywords": [], "propositions": [],
             "functions": [{"function_type": "feedback", "source_quote": "Yes.",
                            "target_sentence_ids": [], "scope_sentence_ids": [a, b], "condition_quotes": [],
                            "status": "unresolved", "resolution_note": "Reply force is ambiguous."}]},
        ]},
        {"doc_id": "d2", "sentences": [{"sentence_id": c, "keywords": [], "propositions": [], "functions": []}]},
    ]


def fixture_relation(a, b):
    return {"pair_id": "p1", "relation_type": "none", "direction": "none", "assertor": "unknown",
            "scope_sentence_ids": [a, b], "evidence": [], "rationale": "Ambiguous reply.", "status": "unresolved",
            "additional_relations": []}


def test_extraction_tasks_cover_every_sentence_and_fragment():
    h, a, b, c = fixture_hierarchy()
    tasks = build_extraction_tasks(h)
    assert [t["doc_id"] for t in tasks] == ["d1", "d2"]
    assert [s["sentence_id"] for t in tasks for s in t["sentences"]] == [a, b, c]
    assert tasks[0]["paragraphs"][0]["text"] == "Food is required. Yes."
    assert tasks[1]["sentences"][0]["unit_kind"] == "fragment"


def test_extraction_validation_coverage_and_exact_spans():
    h, a, b, c = fixture_hierarchy()
    outputs = fixture_extraction(a, b, c)
    result = validate_extraction(h, outputs)
    assert result["coverage"] == {"documents": 2, "sentences": 3, "complete": True}
    assert result["sentences"][0]["propositions"][0]["evidence"][0]["quote"] == "Food is required."
    assert result["sentences"][1]["functions"][0]["status"] == "unresolved"
    bad = copy.deepcopy(outputs)
    bad[0]["sentences"].pop()
    with pytest.raises(ValueError, match="coverage"):
        validate_extraction(h, bad)
    bad = copy.deepcopy(outputs)
    bad[0]["sentences"][0]["propositions"][0]["evidence"][0]["end"] = 999
    with pytest.raises(ValueError, match="offsets"):
        validate_extraction(h, bad)
    bad = copy.deepcopy(outputs)
    bad[0]["sentences"][1]["functions"][0]["target_sentence_ids"] = [a]
    with pytest.raises(ValueError, match="unresolved"):
        validate_extraction(h, bad)
    bad = copy.deepcopy(outputs)
    bad[0]["sentences"][0]["functions"][0]["target_sentence_ids"] = [b]
    with pytest.raises(ValueError, match="scope"):
        validate_extraction(h, bad)
    bad = copy.deepcopy(outputs)
    bad[0]["sentences"][0]["keywords"][0]["term"] = "Rations"
    with pytest.raises(ValueError, match="exact source phrase"):
        validate_extraction(h, bad)


def test_partial_extraction_resume_rejects_unverified_document_checkpoints(tmp_path):
    from semgraph.graded_pipeline import GradedManager
    h,a,b,c=fixture_hierarchy();raws=fixture_extraction(a,b,c)
    rawdir=tmp_path/'b_extraction_raw';rawdir.mkdir()
    for raw in raws:(rawdir/(raw['doc_id']+'.json')).write_text(json.dumps(raw),encoding='utf-8')
    prompts=tmp_path/'prompts';prompts.mkdir()
    (prompts/'agent_b_extract.md').write_text('Current extraction rules.',encoding='utf-8')
    manager=GradedManager.__new__(GradedManager)
    manager.h=h;manager.run=tmp_path;manager.prompts=prompts
    manager.cfg={'models':{'B':{'model':'gpt-6-sol','effort':'medium'}},'execution':{'extraction_workers':2}}
    with pytest.raises(ValueError,match='no matching live result'):
        manager.extract()


def test_relation_batches_have_full_document_context_and_complete_review():
    h, a, b, _ = fixture_hierarchy()
    pairs = [{"pair_id": "p1", "source": a, "target": b}]
    tasks = build_relation_tasks(h, pairs, batch_size=1)
    assert len(tasks) == 1
    assert {s["sentence_id"] for s in tasks[0]["document_context"]} == {a, b}
    assert tasks[0]["pairs"][0]["pair_id"] == "p1"
    result = validate_relations(h, pairs, {"relations": [fixture_relation(a, b)]})
    assert result["coverage"] == {"pairs": 1, "complete": True}
    with pytest.raises(ValueError, match="coverage"):
        validate_relations(h, pairs, {"relations": []})
    bad = fixture_relation(a, b)
    bad["relation_type"] = "agreement"
    bad["status"] = "resolved"
    bad["direction"] = "source_to_target"
    with pytest.raises(ValueError, match="evidence"):
        validate_relations(h, pairs, {"relations": [bad]})


def test_cross_document_pair_has_both_contexts_and_endpoint_evidence():
    h, a, _, c = fixture_hierarchy()
    pairs = [{"pair_id": "cross", "source": a, "target": c}]
    task = build_relation_tasks(h, pairs)[0]
    assert task["doc_ids"] == ["d1", "d2"]
    assert {s["sentence_id"] for s in task["document_context"]} == {a, "d1:p1:s002", c}
    record = {"pair_id": "cross", "relation_type": "topic_association", "direction": "symmetric",
              "assertor": "document", "scope_sentence_ids": [a, c],
              "evidence": [{"sentence_id": a, "start": 0, "end": 4},
                           {"sentence_id": c, "start": 0, "end": 1}],
              "rationale": "Shared context.", "status": "resolved", "additional_relations": []}
    assert validate_relations(h, pairs, {"relations": [record]})["coverage"]["complete"]
    record["evidence"].pop()
    with pytest.raises(ValueError, match="both endpoints"):
        validate_relations(h, pairs, {"relations": [record]})


def test_schemas_are_strict_and_all_fields_required():
    for schema in (EXTRACTION_SCHEMA, RELATION_SCHEMA, FUNCTION_SPEAKER_SCHEMA):
        assert schema["additionalProperties"] is False
        assert set(schema["properties"]) == set(schema["required"])


def test_multiplex_relations_and_candidate_metadata():
    h, a, b, _ = fixture_hierarchy()
    pairs = [{"pair_id": "p1", "source": a, "target": b,
              "question_template": "Do these acts connect?", "matched_concepts": ["food"],
              "match_evidence": [{"term": "Food"}]}]
    assert build_relation_tasks(h, pairs)[0]["pairs"][0]["question_template"] == "Do these acts connect?"
    primary = {"pair_id": "p1", "relation_type": "contextual_link", "direction": "source_to_target",
               "assertor": "document", "scope_sentence_ids": [a, b],
               "evidence": [{"sentence_id": a, "start": 0, "end": 4},
                            {"sentence_id": b, "start": 0, "end": 3}],
               "rationale": "Reply follows requirement.", "status": "resolved"}
    extra = {k: v for k, v in primary.items() if k != "pair_id"}
    extra["relation_type"] = "topic_association"
    extra["direction"] = "symmetric"
    primary["additional_relations"] = [extra]
    assert len(validate_relations(h, pairs, {"relations": [primary]})["relations"][0]["additional_relations"]) == 1
    extra["relation_type"] = "contextual_link"
    extra["direction"] = "source_to_target"
    with pytest.raises(ValueError, match="Duplicate"):
        validate_relations(h, pairs, {"relations": [primary]})


def test_function_speaker_tasks_and_complete_validation():
    h, a, b, c = fixture_hierarchy()
    extraction = validate_extraction(h, fixture_extraction(a, b, c))
    tasks = build_function_speaker_tasks(h, extraction, batch_size=1)
    assert [t["functions"][0]["function_id"] for t in tasks] == [f"fn:{a}:0", f"fn:{b}:0"]
    assert all(len(t["document_context"]) == 2 for t in tasks)
    outputs = [{"speakers": [{"function_id": f"fn:{a}:0", "speaker": "document",
                               "status": "resolved", "evidence": [{"sentence_id": a, "start": 0, "end": 4}],
                               "rationale": "Document states requirement."}]},
               {"speakers": [{"function_id": f"fn:{b}:0", "speaker": "unknown",
                               "status": "unresolved", "evidence": [], "rationale": "Actor unclear."}]}]
    assert validate_function_speakers(h, extraction, outputs)["coverage"]["functions"] == 2
    with pytest.raises(ValueError, match="coverage"):
        validate_function_speakers(h, extraction, outputs[:1])
