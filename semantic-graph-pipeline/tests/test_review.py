"""Integration checks against the actual immutable v3 run, when available."""
from concurrent.futures import ThreadPoolExecutor
import base64
import gzip
import hashlib
from io import BytesIO
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from semgraph.review import ReviewIndex, comparison_key, handler_for, load, pair_id


RUN = Path(__file__).resolve().parents[1] / "runs/shared_graded_release_v3"


@pytest.fixture(scope="module")
def index():
    if not (RUN / "graph.json").exists():
        pytest.skip("Original v3 run is not installed")
    before = {str(p): (p.stat().st_size, p.stat().st_mtime_ns)
              for p in RUN.rglob("*") if p.is_file()}
    result = ReviewIndex(RUN)
    yield result
    after = {str(p): (p.stat().st_size, p.stat().st_mtime_ns)
             for p in RUN.rglob("*") if p.is_file()}
    assert before == after, "Reviewing artifacts must never modify the run"


def test_all_stages_are_complete_and_paginate_without_loss(index):
    expected = {"source": 900, "extraction": 604, "speakers": 328, "concepts": 69,
                "matching": 10976, "relations": 10976, "edges": 8442,
                "counterfactuals": 10976, "calls": 970, "events": 305}
    assert {s["id"]: s["count"] for s in index.overview()["stages"] if s["id"] in expected} == expected
    for stage, records in index.records.items():
        actual = []
        for offset in range(0, len(records), 100):
            page = index.listing(stage, offset=offset, limit=100)
            assert page["total"] == len(records)
            actual.extend(r["id"] for r in page["rows"])
        assert actual == list(records)
    counts = index.overview()
    assert counts["file_count"] == len([p for p in RUN.rglob("*") if p.is_file()])
    assert index.listing("files", status="empty")["total"] >= 2


def test_case_chain_preserves_conditions_unknowns_and_full_records(index):
    pid = "pair_83d4b74c7eef9e3118d6a597bb5a69797e03518c011f5a47fe9e3955dbaa75a7"
    detail = index.detail("counterfactuals", pid)
    cf = detail["comparison"]
    assert cf["preserved_conditions"] == ["who settle their status voluntarily"]
    assert cf["raw_support_change"] == -1 and cf["raw_refutation_change"] == 1
    assert any(s["title"] == "Original candidate matching record" for s in detail["sections"])
    assert any(l["stage"] == "extraction" for l in detail["links"])
    sid = "d02:p023:s005"
    source = index.detail("extraction", sid)
    assert source["record"] == index.extraction[sid]
    assert source["related_pair_count"] == index.listing("matching", q=sid)["total"]
    for status in ["validated", "not_applicable", "unresolved", "invalid"]:
        page = index.listing("counterfactuals", status=status)
        assert page["total"] > 0
        assert all(index.cfs[r["id"]]["status"] == status for r in page["rows"])
    concept = next(c for c in index.concept_records.values() if c.get("resolution") == "unresolved_exact_only")
    assert concept["original_unresolved_decision"]["reason"]


def test_raw_call_associations_never_join_batch_local_ids(index):
    local_ids = []
    validation_links = 0
    for call in index.calls.values():
        request = load(index.root / call["id"] / "request.json")
        payload = request["input"]
        endpoint_pairs = {(p["pair_id"], pair_id(p["source"], p["target"]))
                          for p in payload.get("pairs", []) if "source" in p and "target" in p}
        inputs = {p["pair_id"]: p for p in payload.get("counterfactuals", [])}
        for a in call["associations"]:
            assert a["pair_id"] in index.queries
            if a["basis"].startswith("exact endpoint"):
                assert (a["batch_pair_id"], a["pair_id"]) in endpoint_pairs
            else:
                validation_links += 1
                assert comparison_key(inputs[a["batch_pair_id"]]) == comparison_key(index.cfs[a["pair_id"]])
            local_ids.append(a["batch_pair_id"])
    assert validation_links > 1000
    assert local_ids.count("P0001") > 100  # Demonstrate why joining P0001 alone would be wrong.


def test_exact_downloads_and_read_only_http_boundary(index):
    # Exercise the actual HTTP parser/handler in memory: this environment blocks
    # outbound loopback sockets, including connections to a test server.
    class Connection:
        def __init__(self, raw):
            self.input = BytesIO(raw)
            self.output = BytesIO()
        def makefile(self, *_args):
            return self.input
        def sendall(self, raw):
            self.output.write(raw)
    def request(path, headers=None, method="GET"):
        headers = {"Host": "127.0.0.1:8790", **(headers or {})}
        raw = (method + " " + path + " HTTP/1.0\r\n" +
               "".join(f"{k}: {v}\r\n" for k, v in headers.items()) + "\r\n").encode("ascii")
        conn = Connection(raw)
        handler_for(index)(conn, ("127.0.0.1", 1), SimpleNamespace(server_port=8790))
        head, _, body = conn.output.getvalue().partition(b"\r\n\r\n")
        return int(head.split(b" ")[1]), head, body
    assert json.loads(request("/api/overview")[2])["read_only"] is True
    code, head, body = request("/raw?path=sources/d02.txt")
    assert code == 200 and body == (RUN / "sources/d02.txt").read_bytes()
    assert b"attachment" in head
    for path, headers, method, code in [
            ("/raw?path=../.env", {}, "GET", 404),
            ("/raw?path=%2e%2e%2fgraph.json", {}, "GET", 404),
            ("/api/list?stage=calls&limit=wrong", {}, "GET", 400),
            ("/api/overview", {"Origin": "https://example.com"}, "GET", 403),
            ("/api/overview", {"Host": "example.com"}, "GET", 403),
            ("/api/overview", {}, "POST", 405),
    ]:
        assert request(path, headers, method)[0] == code
    paths = ["/api/list?stage=" + s for s in index.records]
    with ThreadPoolExecutor(max_workers=4) as pool:
        actual = list(pool.map(lambda p: json.loads(request(p)[2])["total"], paths))
    assert actual == [len(r) for r in index.records.values()]


def test_offline_export_contains_every_original_byte(index):
    path = RUN.parents[2] / "exports/shared_graded_v3_casebook.html"
    if not path.exists():
        pytest.skip("Offline HTML has not been exported")
    html = path.read_text(encoding="utf-8")
    encoded = html.split('<script type="application/json" id="casebook-data">', 1)[1].split('</script>', 1)[0]
    payload = json.loads(encoded)
    assert set(payload["files"]) == set(index.inventory)
    core = json.loads(gzip.decompress(base64.b64decode(payload["core"])))
    assert core["overview"]["file_count"] == len(index.inventory)
    for stage, records in index.records.items():
        assert core["records"][stage] == records
    for rel, entry in payload["files"].items():
        actual = gzip.decompress(base64.b64decode(entry["gzip_base64"]))
        assert len(actual) == entry["bytes"]
        assert hashlib.sha256(actual).hexdigest() == entry["sha256"]
        assert actual == index.file(rel).read_bytes()
