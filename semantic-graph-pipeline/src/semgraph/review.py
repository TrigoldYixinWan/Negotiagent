"""Read-only, loopback-only inspection of every artifact in a graded run.

This module never invokes models, edits the run, or treats a retained attempt as
an accepted result. Batch-local pair IDs are never joined across requests.
"""
from __future__ import annotations

import argparse
import base64
from collections import Counter, defaultdict
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, quote, urlsplit


ASSETS = Path(__file__).with_name("review_assets")
COMPARISON_FIELDS = ("probe", "opposing_target", "edit_axis", "original_text",
                     "edited_text", "edits", "preserved_conditions", "target_binding_note")
STAGES = {
    "source": ("01 · Source hierarchy", "Every document, paragraph, sentence and fragment, including empty paragraphs."),
    "extraction": ("02 · B extraction", "Every source unit's exact keywords, attributed propositions and functional acts."),
    "speakers": ("03 · B act attribution", "Function binding and speaker attribution are separate judgments."),
    "concepts": ("04 · C retrieval concepts", "Retrieval groups and unresolved exact-term fallbacks; membership does not mean agreement."),
    "matching": ("05 · Candidate matching", "All paragraph / keyword candidates and explicit functional-binding additions."),
    "relations": ("06 · B pair assessments", "Primary and additional relations, including none and unresolved outcomes."),
    "edges": ("07 · Semantic claims", "Flattened non-none claims; these are another representation of the assessments."),
    "counterfactuals": ("08 · D edits + B review", "Every screening, exact text edit, validity judgment and independent evidence channel."),
    "calls": ("09 · Raw model calls", "All retained requests, outputs, retries and execution records. Retained does not mean accepted."),
    "events": ("10 · Manager events", "The original manager event log in file order."),
    "release": ("11 · Protocol and audits", "Configuration, frozen protocol, coverage, acceptance, revisions and open quality reviews."),
    "files": ("12 · All original files", "The complete run inventory, with bounded text previews and full original downloads."),
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalized(value):
    import unicodedata
    return " ".join(unicodedata.normalize("NFKC", str(value)).casefold().split())


def pair_id(source, target):
    raw = json.dumps([source, target], ensure_ascii=False, separators=(",", ":"))
    return "pair_" + hashlib.sha256(raw.encode("utf-8")).hexdigest()


def comparison_key(record):
    return json.dumps({k: record.get(k) for k in COMPARISON_FIELDS},
                      ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def export_offline(index, target):
    """Write one portable HTML containing all indexed cases and original bytes."""
    def packed(raw):
        return base64.b64encode(gzip.compress(raw, compresslevel=6, mtime=0)).decode("ascii")
    core = {"overview": index.overview(), "records": index.records,
            "summaries": index.search_rows, "queries": index.queries,
            "by_sentence": index.by_sentence, "call_pairs": index.call_pairs,
            "call_docs": index.call_docs}
    payload = {"format": "pipeline-casebook-offline-1", "core": packed(
        json.dumps(core, ensure_ascii=False, separators=(",", ":")).encode("utf-8")), "files": {}}
    for rel in index.inventory:
        raw = index.file(rel).read_bytes()
        payload["files"][rel] = {"gzip_base64": packed(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                                  "bytes": len(raw)}
    html = (ASSETS / "index.html").read_text(encoding="utf-8")
    css = (ASSETS / "review.css").read_text(encoding="utf-8")
    script = (ASSETS / "offline.js").read_text(encoding="utf-8") + "\n" + (ASSETS / "review.js").read_text(encoding="utf-8")
    data = json.dumps(payload, ensure_ascii=True, separators=(",", ":"))
    html = html.replace('<link rel="stylesheet" href="/review.css">', "<style>" + css + "</style>")
    html = html.replace('<script src="/review.js" defer></script>', "")
    html = html.replace("</body>", '<script type="application/json" id="casebook-data">' + data +
                        '</script><script>' + script + '</script></body>')
    target = Path(target).resolve()
    if target.is_relative_to(index.root):
        raise ValueError("Write the offline casebook outside the immutable run directory")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(html, encoding="utf-8")
    return {"path": str(target), "bytes": target.stat().st_size, "original_files": len(payload["files"]),
            "original_bytes": sum(v["bytes"] for v in payload["files"].values())}


class ReviewIndex:
    def __init__(self, root):
        self.root = Path(root).resolve(strict=True)
        self.graph = load(self.root / "graph.json")
        if self.graph.get("schema_version") != "graded-1":
            raise ValueError("Choose a graded-1 run directory.")
        self.nodes = {r["id"]: r for r in self.graph["hierarchy"]["nodes"]}
        self.sentences = {r["id"]: r for r in self.graph["sentences"]}
        self.queries = {r["pair_id"]: r for r in self.graph["queries"]}
        self.relations = {r["pair_id"]: r for r in self.graph["relations"]}
        self.cfs = {r["pair_id"]: r for r in self.graph["counterfactuals"]}
        self.extraction = {r["sentence_id"]: r for r in load(self.root / "extraction.json")["sentences"]}
        self.attributions = {r["function_id"]: r for r in load(self.root / "function_speakers.json")["speakers"]}
        self.candidates = {r["pair_id"]: r for r in load(self.root / "matching.json")["pairs"]}
        self.functions = {r["function_id"]: r for r in self.graph["functions"]}
        self.by_sentence = defaultdict(list)
        self.edges_by_pair = defaultdict(list)
        for q in self.queries.values():
            for sid in (q["source"], q["target"]):
                self.by_sentence[sid].append(q["pair_id"])
        for e in self.graph["semantic_edges"]:
            self.edges_by_pair[e["pair_id"]].append(e)
        self.inventory = {}
        for p in sorted(self.root.rglob("*")):
            if p.is_file() and p.resolve().is_relative_to(self.root):
                rel = p.relative_to(self.root).as_posix()
                self.inventory[rel] = {"path": rel, "bytes": p.stat().st_size,
                                       "kind": p.suffix.lstrip(".") or "file"}
        self.call_pairs = defaultdict(list)
        self.call_docs = defaultdict(list)
        self.calls = self._index_calls()
        lexicon = load(self.root / "lexicon.json")
        self.concepts = {c["concept_id"]: c for c in self.graph["concepts"]}
        unresolved = {normalized(r["term"]): r for r in lexicon["unresolved_terms"]}
        self.concept_occurrences = defaultdict(list)
        for sid, r in self.extraction.items():
            terms = {normalized(k["term"]) for k in r.get("keywords", [])}
            for c in self.concepts.values():
                if terms.intersection(map(normalized, c["terms"])):
                    self.concept_occurrences[c["concept_id"]].append(sid)
        self.concept_records = {}
        for cid, c in self.concepts.items():
            self.concept_records[cid] = {**c, "occurrence_sentence_ids": self.concept_occurrences[cid]}
            if c.get("resolution") == "unresolved_exact_only":
                self.concept_records[cid]["original_unresolved_decision"] = unresolved.get(normalized(c["terms"][0]))
        self.records = {stage: {} for stage in STAGES}
        self._fill_records()
        self.search_rows = {stage: [self._summary(stage, key, row) for key, row in rows.items()]
                            for stage, rows in self.records.items()}

    def _index_calls(self):
        comparisons = defaultdict(list)
        for pid, c in self.cfs.items():
            if c.get("edits"):
                comparisons[comparison_key(c)].append(pid)
        calls = {}
        for rel in self.inventory:
            if not re.fullmatch(r"model_calls/[^/]+/[^/]+/request\.json", rel):
                continue
            p = self.root / rel
            request = load(p)
            key = p.parent.relative_to(self.root).as_posix()
            execution_path = p.parent / "execution.json"
            execution = load(execution_path) if execution_path.exists() else {}
            payload = request.get("input", {})
            associations = []
            # Pair IDs in request payloads are batch-local, often P0001.
            # Only exact endpoint identities or exact comparison inputs join.
            for row in payload.get("pairs", []):
                if "source" in row and "target" in row:
                    pid = pair_id(row["source"], row["target"])
                    if pid in self.queries:
                        associations.append({"pair_id": pid, "batch_pair_id": row.get("pair_id"),
                                             "basis": "exact endpoint IDs; batch membership, not acceptance"})
            for row in payload.get("counterfactuals", []):
                matches = comparisons.get(comparison_key(row), [])
                for pid in matches:
                    associations.append({"pair_id": pid, "batch_pair_id": row.get("pair_id"),
                                         "basis": "exact comparison input; multiple matches retained"})
            files = [r for r in self.inventory if r.startswith(key + "/")]
            task = request.get("task", "unknown")
            doc = payload.get("doc_id", "")
            item = {"id": key, "task": task, "role": request.get("role"),
                    "model": request.get("model"), "reasoning_effort": request.get("reasoning_effort"),
                    "execution": execution, "doc_id": doc, "associations": associations, "files": files,
                    "lineage_note": "This is a retained call, not a certification that its output was accepted. "
                                    "Batches may belong to inherited, retried or superseded work. "
                                    "Validation links require exact current comparison input; no local-ID join is used."}
            calls[key] = item
            for a in associations:
                self.call_pairs[a["pair_id"]].append({"call_id": key, "task": task, **a})
            if doc:
                self.call_docs[doc].append(key)
        return calls

    def _fill_records(self):
        self.records["source"] = self.nodes
        self.records["extraction"] = self.extraction
        self.records["speakers"] = {
            fid: {"function": f, "attribution": self.attributions.get(fid)}
            for fid, f in self.functions.items()}
        self.records["concepts"] = self.concept_records
        self.records["matching"] = self.candidates
        self.records["relations"] = self.relations
        self.records["edges"] = {r["edge_id"]: r for r in self.graph["semantic_edges"]}
        self.records["counterfactuals"] = self.cfs
        self.records["calls"] = self.calls
        event_path = self.root / "a_events.jsonl"
        self.records["events"] = {str(i): r for i, r in enumerate(
            (json.loads(l) for l in event_path.read_text(encoding="utf-8").splitlines() if l.strip()), 1)}
        self.records["release"] = {
            name: {"path": name, "value": load(self.root / name)}
            for name in ("config.json", "review_protocol.json", "revision.json", "coverage.json",
                         "acceptance.json", "quality_followups.json", "execution_summary.json",
                         "c_lexicon_provenance.json", "sources/ingestion.json")
            if name in self.inventory}
        self.records["files"] = self.inventory

    def _summary(self, stage, key, row):
        q = self.queries.get(row.get("pair_id", key), {})
        if stage == "source":
            label, text, status = row.get("type", "source"), row.get("text", row.get("filename", key)), row.get("unit_kind", "")
        elif stage == "extraction":
            label, text, status = "B extraction", self.sentences.get(key, {}).get("text", ""), "reviewed"
        elif stage == "speakers":
            f = row["function"]
            label, text, status = f["function_type"], f["source_quote"], f.get("speaker_resolution", "unknown")
        elif stage == "concepts":
            label, text, status = row["label"], ", ".join(row["terms"]), row.get("resolution", "retrieval_group")
        elif stage in {"matching", "relations", "edges", "counterfactuals"}:
            label = row.get("probe") or row.get("relation_type") or row.get("matching_basis", "paragraph / keyword match")
            text = " → ".join(self.sentences.get(row.get(k, q.get(k)), {}).get("text", "") for k in ("source", "target"))
            status = row.get("status", "")
        elif stage == "calls":
            label, text, status = row["task"], f'{row["role"]} · {row["model"]} · {row["reasoning_effort"]}', row["execution"].get("status", "no execution record")
        elif stage == "events":
            label, text, status = row.get("event", "event"), json.dumps(row, ensure_ascii=False), "logged"
        elif stage == "files":
            label, text, status = row["path"], f'{row["bytes"]:,} bytes', "empty" if row["bytes"] == 0 else row["kind"]
        else:
            label, text, status = key, "Protocol / audit record", "recorded"
        doc_ids = set()
        for sid in (row.get("source"), row.get("target"), key, row.get("doc_id")):
            if sid and re.match(r"^d\d{2}(?:[:.]|$)", sid):
                doc_ids.add(sid[:3])
        if stage == "speakers":
            doc_ids.add(row["function"]["source_sentence_id"][:3])
        if stage == "concepts":
            doc_ids.update(s[:3] for s in row["occurrence_sentence_ids"])
        search = normalized(json.dumps(row, ensure_ascii=False) + " " + text)
        return {"id": key, "label": label, "text": text[:380], "status": status,
                "tier": row.get("tier", ""), "docs": sorted(doc_ids), "_search": search}

    def overview(self):
        return {"run": self.root.name, "read_only": True,
                "file_count": len(self.inventory), "file_bytes": sum(r["bytes"] for r in self.inventory.values()),
                "stages": [{"id": k, "label": v[0], "description": v[1], "count": len(self.records[k]),
                            "statuses": dict(Counter(r["status"] for r in self.search_rows[k]))} for k, v in STAGES.items()],
                "documents": [{"id": n["id"], "filename": n["filename"]} for n in self.nodes.values() if n["type"] == "document"],
                "coverage": self.graph["coverage"],
                "quality_followups": load(self.root / "quality_followups.json"),
                "limits": "Source text, model interpretation and hypothetical edits remain distinct. "
                          "Validated means model-validated; effects are conditional on disclosed text packets. "
                          "All retained attempts are inspectable, including failed and superseded calls. "
                          "Raw CLI logs do not contain undocumented internal reasoning."}

    def listing(self, stage, q="", status="", doc="", tier="", offset=0, limit=30):
        if stage not in self.records:
            raise KeyError("Unknown stage")
        terms = normalized(q).split()
        endpoint = q.strip() if q.strip() in self.sentences and stage in {"matching", "relations", "edges", "counterfactuals"} else None
        rows = [r for r in self.search_rows[stage]
                if (not status or r["status"] == status) and (not doc or doc in r["docs"])
                and (not endpoint or endpoint in (self.records[stage][r["id"]].get("source"), self.records[stage][r["id"]].get("target")))
                and (not tier or r["tier"] == tier) and all(t in r["_search"] for t in terms)]
        return {"total": len(rows), "offset": offset, "limit": limit,
                "rows": [{k: v for k, v in r.items() if k != "_search"} for r in rows[offset:offset + limit]]}

    def detail(self, stage, key):
        record = self.records[stage][key]
        result = {"stage": stage, "id": key, "record": record, "sections": [], "links": [], "files": []}
        def section(title, value):
            result["sections"].append({"title": title, "value": value})
        def link(stage_id, rid, label):
            result["links"].append({"stage": stage_id, "id": rid, "label": label})
        sid = key if stage in {"source", "extraction"} else record.get("function", {}).get("source_sentence_id")
        if sid in self.sentences:
            section("Original source unit", self.sentences[sid])
            section("Full original paragraph", self.nodes[self.sentences[sid]["parent_id"]])
            section("B extraction", self.extraction[sid])
            section("Functional acts with separate attribution", [
                self.records["speakers"][fid] for fid, f in self.functions.items() if f["source_sentence_id"] == sid])
            concepts = [c for c in self.concept_records.values() if sid in c["occurrence_sentence_ids"]]
            section("C retrieval concepts", concepts)
            result["related_pair_count"] = len(self.by_sentence[sid])
            result["related_pair_search"] = sid
            for pid in self.by_sentence[sid][:30]:
                link("relations", pid, "Pair · " + self.relations[pid]["relation_type"] + " · " + pid)
            for cid in self.call_docs[sid[:3]]:
                link("calls", cid, "Document call · " + self.calls[cid]["task"])
            for c in concepts:
                link("concepts", c["concept_id"], "Concept · " + c["label"])
            result["files"] = [p for p in (f"sources/{sid[:3]}.txt", f"b_extraction_raw/{sid[:3]}.json",
                                          f"b_function_speakers_raw/{sid[:3]}.json") if p in self.inventory]
        if stage == "source" and record["type"] != "sentence":
            for node in self.nodes.values():
                if node.get("parent_id") == key:
                    link("source", node["id"], node["id"] + " · " + node.get("text", node.get("filename", ""))[:100])
        pid = record.get("pair_id")
        if stage in {"matching", "relations", "edges", "counterfactuals"} and pid in self.queries:
            q = self.queries[pid]
            section("Original endpoints", [self.sentences[q[k]] for k in ("source", "target")])
            section("Original candidate matching record", self.candidates[pid])
            section("Ordered A query ledger projection", q)
            section("Accepted B pair assessment", self.relations[pid])
            section("All semantic claims on the pair", self.edges_by_pair[pid])
            section("Final counterfactual screening / comparison", self.cfs[pid])
            section("Related retained model-call batches", self.call_pairs[pid])
            result["comparison"] = self.cfs[pid]
            for k in ("source", "target"):
                link("extraction", q[k], "Follow source → extraction · " + q[k])
            for a in self.call_pairs[pid]:
                link("calls", a["call_id"], a["task"] + " · local " + str(a["batch_pair_id"]) + " · " + a["basis"])
        if stage == "concepts":
            for sid in record["occurrence_sentence_ids"]:
                link("extraction", sid, sid + " · " + self.sentences[sid]["text"][:100])
            result["files"] = ["lexicon.json", "c_lexicon_raw.json", "c_lexicon_provenance.json", "c_matching_tasks.json"]
        if stage == "calls":
            result["files"] = record["files"]
            request = load(self.root / key / "request.json")
            section("Exact stage prompt", request.get("prompt", ""))
            section("Exact model input", request.get("input"))
            section("Output JSON schema", request.get("schema"))
            for name in ("result.json", "last_message.json", "execution.json"):
                if key + "/" + name in self.inventory:
                    section(name, load(self.root / key / name))
            result["association_count"] = len(record["associations"])
            for pid in dict.fromkeys(a["pair_id"] for a in record["associations"]):
                link("counterfactuals", pid, "Associated candidate · " + pid)
        if stage == "release":
            result["files"] = [key]
        if stage == "files":
            path = self.file(key)
            result["files"] = [key]
            if path.suffix.lower() in {".json", ".jsonl", ".md", ".txt", ".html", ".yaml", ".py", ".mjs"}:
                with path.open("rb") as stream:
                    preview = stream.read(256 * 1024)
                result["preview"] = preview.decode("utf-8", errors="replace")
                result["preview_truncated"] = path.stat().st_size > len(preview)
            else:
                result["preview"] = "Binary artifact. Download the complete original file."
        return result

    def file(self, rel):
        if rel not in self.inventory:
            raise KeyError("File is not in the selected run inventory")
        path = (self.root / rel).resolve(strict=True)
        if not path.is_relative_to(self.root) or not path.is_file():
            raise KeyError("File is outside the selected run")
        return path


def handler_for(index):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, data, content_type="application/json; charset=utf-8", status=200):
            if not isinstance(data, bytes):
                data = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            self.reply({"error": "Read-only explorer; GET only"}, status=405)

        do_PUT = do_PATCH = do_DELETE = do_POST

        def do_GET(self):
            host = self.headers.get("Host", "")
            expected = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
            origin = self.headers.get("Origin")
            if host not in expected or origin and origin not in {"http://" + h for h in expected}:
                self.reply({"error": "Loopback origin required"}, status=403)
                return
            url = urlsplit(self.path)
            params = {k: v[-1] for k, v in parse_qs(url.query).items()}
            try:
                if url.path in {"/", "/review.js", "/review.css"}:
                    filename, mime = {"/": ("index.html", "text/html; charset=utf-8"),
                                      "/review.js": ("review.js", "text/javascript; charset=utf-8"),
                                      "/review.css": ("review.css", "text/css; charset=utf-8")}[url.path]
                    self.reply((ASSETS / filename).read_bytes(), mime)
                elif url.path == "/api/overview":
                    self.reply(index.overview())
                elif url.path == "/api/list":
                    offset = max(0, int(params.get("offset", 0)))
                    limit = min(100, max(1, int(params.get("limit", 30))))
                    self.reply(index.listing(params.get("stage", "source"), q=params.get("q", ""),
                                             status=params.get("status", ""), doc=params.get("doc", ""),
                                             tier=params.get("tier", ""), offset=offset, limit=limit))
                elif url.path == "/api/record":
                    self.reply(index.detail(params["stage"], params["id"]))
                elif url.path == "/raw":
                    path = index.file(params["path"])
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(path.name))
                    self.send_header("Content-Length", str(path.stat().st_size))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    with path.open("rb") as stream:
                        while chunk := stream.read(1024 * 1024):
                            self.wfile.write(chunk)
                else:
                    self.reply({"error": "Not found"}, status=404)
            except KeyError:
                self.reply({"error": "Unknown stage, record or run file"}, status=404)
            except ValueError:
                self.reply({"error": "Invalid pagination or request"}, status=400)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, default=Path(__file__).resolve().parents[2] / "runs/shared_graded_release_v3")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--export-html", type=Path, help="Export a complete offline HTML and exit")
    args = parser.parse_args()
    print("Indexing original artifacts; no model calls or run writes...", flush=True)
    index = ReviewIndex(args.run)
    if args.export_html:
        print(json.dumps(export_offline(index, args.export_html)), flush=True)
        return
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(index))
    print(json.dumps({"url": f"http://127.0.0.1:{server.server_port}/", "run": index.root.name,
                      "files": len(index.inventory), "calls": len(index.calls), "read_only": True}), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
