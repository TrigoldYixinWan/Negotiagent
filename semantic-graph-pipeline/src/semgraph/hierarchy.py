"""Lossless, source-offset sentence hierarchy for a multi-document corpus.

Sentence boundaries are pySBD boundaries, not claims or causal judgments.  A
heading, chat turn or log fragment remains a first-class unit when it has no
sentence-final punctuation.  No source text is normalized or rewritten.
"""
from __future__ import annotations

from collections import Counter, defaultdict
import re
from typing import Any


_FINAL_PUNCTUATION = re.compile(r"[.!?\u3002\uff01\uff1f][\"'\u2019\u201d)\]}]*$")


def _segment(text: str, segmenter: Any) -> list[tuple[int, int]]:
    """Return trimmed original offsets; trim whitespace only, never content."""
    spans = []
    for span in segmenter.segment(text):
        start, end = span.start, span.end
        # pySBD includes separating whitespace in its spans.  It stays in the
        # paragraph text; sentence offsets exclude it for clean exact quoting.
        while start < end and text[start].isspace():
            start += 1
        while end > start and text[end - 1].isspace():
            end -= 1
        if start < end:
            spans.append((start, end))
    if text.strip() and not spans:
        raise ValueError("Sentence backend returned no units for nonempty text")
    return spans


def build_hierarchy(documents: list[dict], language: str = "en") -> dict:
    """Create corpus -> document -> paragraph -> sentence/fragment nodes.

    Offsets are Python Unicode character offsets into each original paragraph.
    Exact source paragraphs remain on their parent nodes; sentence gaps may
    contain whitespace only.  Duplicate document/paragraph IDs are rejected.
    """
    import pysbd

    if not isinstance(documents, list):
        raise TypeError("documents must be a list")
    segmenter = pysbd.Segmenter(language=language, clean=False, char_span=True)
    nodes = [{"id": "corpus", "type": "corpus", "parent_id": None}]
    edges = []
    document_ids: set[str] = set()
    for document in documents:
        did = document["doc_id"]
        if not isinstance(did, str) or not did or did == "corpus" or did in document_ids:
            raise ValueError("Document IDs must be distinct, nonempty strings")
        document_ids.add(did)
        nodes.append({"id": did, "type": "document", "parent_id": "corpus",
                      "doc_id": did, "filename": document.get("filename", did),
                      "archive_path": document.get("archive_path")})
        edges.append({"source": "corpus", "target": did, "kind": "contains"})
        paragraph_ids: set[str] = set()
        previous_sentence = None
        for paragraph in document["paragraphs"]:
            pid = paragraph["paragraph_id"]
            if not isinstance(pid, str) or not pid or pid in paragraph_ids:
                raise ValueError("Paragraph IDs must be distinct nonempty strings within a document")
            paragraph_ids.add(pid)
            text = paragraph["text"]
            if not isinstance(text, str):
                raise TypeError("Paragraph text must be a string")
            parent = f"{did}:{pid}"
            nodes.append({"id": parent, "type": "paragraph", "parent_id": did,
                          "doc_id": did, "paragraph_id": pid, "text": text,
                          "source_part": paragraph.get("part")})
            edges.append({"source": did, "target": parent, "kind": "contains"})
            for index, (start, end) in enumerate(_segment(text, segmenter), 1):
                sid = f"{parent}:s{index:03d}"
                sentence = text[start:end]
                nodes.append({"id": sid, "type": "sentence", "parent_id": parent,
                              "doc_id": did, "paragraph_id": pid,
                              "sentence_index": index, "text": sentence,
                              "start": start, "end": end,
                              "unit_kind": "sentence" if _FINAL_PUNCTUATION.search(sentence) else "fragment"})
                edges.append({"source": parent, "target": sid, "kind": "contains"})
                if previous_sentence is not None:
                    edges.append({"source": previous_sentence, "target": sid,
                                  "kind": "next_sentence"})
                previous_sentence = sid
    hierarchy = {"schema_version": "hierarchical-1", "corpus_id": "corpus",
                 "parsing": {"backend": "pysbd", "language": language,
                             "clean": False, "char_span": True,
                             "offset_unit": "unicode_code_point",
                             "boundary_semantics": "sentence_or_retained_fragment_not_proposition"},
                 "nodes": nodes, "edges": edges}
    hierarchy["coverage"] = validate_hierarchy(hierarchy)
    return hierarchy


def validate_hierarchy(hierarchy: dict, *, raise_on_error: bool = True) -> dict:
    """Check topology, ordering, exact offsets and non-whitespace coverage.

    Returns numeric coverage and validation counts.  Invalid data raises by
    default; callers that need an audit record may set ``raise_on_error=False``.
    This checks preservation and structure, not linguistic boundary accuracy.
    """
    nodes, edges = hierarchy["nodes"], hierarchy["edges"]
    ids = [n["id"] for n in nodes]
    lookup = {n["id"]: n for n in nodes}
    counts = Counter(n["type"] for n in nodes)
    errors: list[str] = []
    if len(lookup) != len(nodes):
        errors.append("duplicate_node_id")
    corpus_id = hierarchy.get("corpus_id")
    root = lookup.get(corpus_id)
    if counts["corpus"] != 1 or root is None or root.get("type") != "corpus" or root.get("parent_id") is not None:
        errors.append("invalid_corpus_root")
    parents = {"document": "corpus", "paragraph": "document", "sentence": "paragraph"}
    for node in nodes:
        typ = node["type"]
        if typ == "corpus":
            continue
        parent = lookup.get(node.get("parent_id"))
        if typ not in parents or parent is None or parent["type"] != parents[typ]:
            errors.append("invalid_parent:" + node["id"])
            continue
        if typ in ("paragraph", "sentence") and node.get("doc_id") != parent.get("doc_id", parent["id"]):
            errors.append("wrong_document:" + node["id"])
        if typ == "sentence" and node.get("paragraph_id") != parent.get("paragraph_id"):
            errors.append("wrong_paragraph:" + node["id"])
    actual_contains = [(e["source"], e["target"]) for e in edges if e["kind"] == "contains"]
    expected_contains = {(n["parent_id"], n["id"]) for n in nodes if n["type"] != "corpus"}
    if len(set(actual_contains)) != len(actual_contains) or set(actual_contains) != expected_contains:
        errors.append("contains_edges_do_not_match_parents")
    for edge in edges:
        if edge["source"] not in lookup or edge["target"] not in lookup:
            errors.append("unknown_edge_endpoint")

    by_paragraph: dict[str, list[dict]] = defaultdict(list)
    by_document: dict[str, list[dict]] = defaultdict(list)
    offset_errors = overlap_characters = uncovered = nonwhitespace = 0
    for node in nodes:
        if node["type"] == "sentence":
            by_paragraph[node["parent_id"]].append(node)
            by_document[node["doc_id"]].append(node)
    for paragraph in (n for n in nodes if n["type"] == "paragraph"):
        text = paragraph["text"]
        covered = bytearray(len(text))
        sentences = by_paragraph[paragraph["id"]]
        if [s.get("sentence_index") for s in sentences] != list(range(1, len(sentences) + 1)):
            errors.append("invalid_sentence_order:" + paragraph["id"])
        previous_end = 0
        for sentence in sentences:
            start, end = sentence.get("start"), sentence.get("end")
            if (type(start) is not int or type(end) is not int or not (0 <= start < end <= len(text))
                    or sentence.get("text") != text[start:end] or not sentence.get("text", "").strip()):
                offset_errors += 1
                continue
            if start < previous_end:
                errors.append("nonmonotonic_sentence_offset:" + sentence["id"])
            previous_end = end
            for index in range(start, end):
                if covered[index]:
                    overlap_characters += 1
                covered[index] = 1
            if sentence.get("unit_kind") not in ("sentence", "fragment"):
                errors.append("invalid_unit_kind:" + sentence["id"])
        nonwhitespace += sum(not c.isspace() for c in text)
        uncovered += sum(not c.isspace() and not covered[i] for i, c in enumerate(text))
    expected_next = {(a["id"], b["id"]) for sentences in by_document.values()
                     for a, b in zip(sentences, sentences[1:])}
    actual_next = [(e["source"], e["target"]) for e in edges if e["kind"] == "next_sentence"]
    if len(set(actual_next)) != len(actual_next) or set(actual_next) != expected_next:
        errors.append("next_sentence_edges_do_not_match_source_order")
    report = {"documents": counts["document"], "paragraphs": counts["paragraph"],
              "sentences": counts["sentence"],
              "complete_sentence_units": sum(n.get("unit_kind") == "sentence" for n in nodes),
              "fragments": sum(n.get("unit_kind") == "fragment" for n in nodes),
              "nodes": len(nodes), "edges": len(edges),
              "non_whitespace_characters": nonwhitespace,
              "exact_offset_errors": offset_errors,
              "uncovered_nonwhitespace": uncovered,
              "overlap_characters": overlap_characters,
              "structural_errors": len(errors), "error_examples": errors[:10],
              "valid": not (errors or offset_errors or uncovered or overlap_characters),
              "scope": "Source preservation and hierarchy integrity, not sentence-boundary semantic accuracy"}
    if raise_on_error and not report["valid"]:
        raise ValueError("Invalid sentence hierarchy: " + str(report))
    return report
