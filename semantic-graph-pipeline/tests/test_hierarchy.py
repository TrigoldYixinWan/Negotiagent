from copy import deepcopy

import pytest

from semgraph.hierarchy import build_hierarchy, validate_hierarchy


def document(paragraphs, doc_id="d01"):
    return {"doc_id": doc_id, "filename": doc_id + ".docx",
            "paragraphs": [{"paragraph_id": f"p{i:03d}", "text": text, "part": "word/document.xml"}
                           for i, text in enumerate(paragraphs, 1)]}


def sentences(graph):
    return [n for n in graph["nodes"] if n["type"] == "sentence"]


def test_abbreviations_decimals_and_exact_source_offsets():
    text = "  Dr. Smith paid 3.14 dollars. He left at 4 p.m. the same day.  "
    graph = build_hierarchy([document([text])])
    units = sentences(graph)
    assert [n["text"] for n in units] == ["Dr. Smith paid 3.14 dollars.", "He left at 4 p.m. the same day."]
    assert units[0]["start"] == 2
    assert all(text[n["start"]:n["end"]] == n["text"] for n in units)
    assert graph["coverage"]["uncovered_nonwhitespace"] == 0


def test_header_chat_fragments_and_multiline_paragraph_are_retained():
    text = "Meeting notes\nG[--]: Where? Not like there are other jobs.\nF[--]: Heard the city needed police.\nNo signature"
    graph = build_hierarchy([document([text])])
    units = sentences(graph)
    assert [n["text"] for n in units] == ["Meeting notes", "G[--]: Where?", "Not like there are other jobs.",
                                        "F[--]: Heard the city needed police.", "No signature"]
    assert [n["unit_kind"] for n in units] == ["fragment", "sentence", "sentence", "sentence", "fragment"]
    assert graph["coverage"]["fragments"] == 2
    assert graph["coverage"]["valid"]


def test_unicode_quotes_and_conditional_clause_remain_source_exact():
    text = "“If guards are excluded, they won’t cooperate,” she said. A condition; not its converse."
    graph = build_hierarchy([document([text])])
    units = sentences(graph)
    assert len(units) == 2
    assert units[0]["text"] == "“If guards are excluded, they won’t cooperate,” she said."
    assert units[1]["text"] == "A condition; not its converse."


def test_hierarchy_is_not_flat_and_next_links_never_cross_documents():
    docs = [document(["First. Second.", "Header", "Third."]), document(["Other."], "d02")]
    before = deepcopy(docs)
    graph = build_hierarchy(docs)
    lookup = {n["id"]: n for n in graph["nodes"]}
    assert docs == before
    assert lookup["d01:p001:s002"]["parent_id"] == "d01:p001"
    assert lookup["d01:p001"]["parent_id"] == "d01"
    assert lookup["d01"]["parent_id"] == "corpus"
    next_edges = [e for e in graph["edges"] if e["kind"] == "next_sentence"]
    assert len(next_edges) == 3
    assert all(lookup[e["source"]]["doc_id"] == lookup[e["target"]]["doc_id"] for e in next_edges)
    assert {"source": "d01:p001:s002", "target": "d01:p002:s001", "kind": "next_sentence"} in next_edges


def test_whitespace_only_paragraph_is_preserved_without_inventing_sentence():
    graph = build_hierarchy([document([" \t\n", "Text without punctuation"])])
    assert graph["coverage"]["paragraphs"] == 2
    assert graph["coverage"]["sentences"] == 1
    assert graph["coverage"]["fragments"] == 1


def test_duplicate_source_ids_are_rejected():
    with pytest.raises(ValueError, match="Document IDs"):
        build_hierarchy([document(["One."]), document(["Two."])])
    bad = document(["One.", "Two."])
    bad["paragraphs"][1]["paragraph_id"] = "p001"
    with pytest.raises(ValueError, match="Paragraph IDs"):
        build_hierarchy([bad])


def test_validator_detects_dropped_source_and_modified_quote():
    graph = build_hierarchy([document(["First. Second."])])
    bad = deepcopy(graph)
    removed = bad["nodes"].pop()
    bad["edges"] = [e for e in bad["edges"] if removed["id"] not in (e["source"], e["target"])]
    report = validate_hierarchy(bad, raise_on_error=False)
    assert report["uncovered_nonwhitespace"] > 0
    assert not report["valid"]
    with pytest.raises(ValueError, match="Invalid sentence hierarchy"):
        validate_hierarchy(bad)
    bad = deepcopy(graph)
    sentences(bad)[0]["text"] = "Changed."
    assert validate_hierarchy(bad, raise_on_error=False)["exact_offset_errors"] == 1


def test_validator_detects_overlapping_spans_and_bad_parent_edge():
    graph = build_hierarchy([document(["One. Two."])])
    bad = deepcopy(graph)
    units = sentences(bad)
    units[1].update(start=0, end=4, text="One.")
    report = validate_hierarchy(bad, raise_on_error=False)
    assert report["overlap_characters"] > 0
    bad = deepcopy(graph)
    bad["edges"].pop(0)
    assert validate_hierarchy(bad, raise_on_error=False)["structural_errors"] > 0


def test_empty_corpus_has_valid_root():
    graph = build_hierarchy([])
    assert graph["nodes"] == [{"id": "corpus", "type": "corpus", "parent_id": None}]
    assert graph["coverage"]["valid"]
