"""Full local HTTP-fake integration, not an actual LLM quality experiment.

This test exercises the real OpenAI-compatible adapter, English prompts, stage
schemas, orchestration, text editing and graph export. The local server returns
explicitly synthetic rule-backend replies. Independent generated Boolean gold is
read only after the pipeline run, never by the server or backend. Any temporary
manifest's adapter-mode label must not be presented as a successful real-LLM run.
"""
from __future__ import annotations

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading

import yaml

from semgraph.artifacts import read_jsonl
from semgraph.pipeline import run_pipeline
from semgraph.providers import FixtureProvider, TASKS
from semgraph.synthetic import generate_dataset

PROJECT=Path(__file__).resolve().parents[1]


@contextmanager
def synthetic_http_endpoint():
    """Serve deterministic fixture replies on localhost only; no external API."""
    delegate=FixtureProvider()
    state={"requests":[],"errors":[],"scope":"local HTTP fake; no actual LLM quality"}
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            try:
                assert self.path=="/v1/chat/completions"
                assert self.headers.get("Authorization")=="Bearer local-http-test-key"
                assert len(state["requests"])<1000,"Local test request ceiling exceeded."
                body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                assert body["response_format"]=={"type":"json_object"}
                assert body["model"].startswith("local-synthetic-")
                assert [message["role"] for message in body["messages"]]==["system","user"]
                prompt=body["messages"][0]["content"]
                assert prompt.isascii()
                assert "exact output schema" in prompt
                message=json.loads(body["messages"][1]["content"])
                assert set(message)=={"task","input"}
                task=message["task"];payload=message["input"]
                state["requests"].append({"task":task,"model":body["model"],"payload":payload})
                result=delegate.complete(task,payload,prompt)
                envelope={"model":body["model"],"synthetic_test_endpoint":True,
                          "choices":[{"message":{"role":"assistant","content":json.dumps(result)},
                                      "finish_reason":"stop"}]}
                raw=json.dumps(envelope).encode("utf-8")
                self.send_response(200)
            except Exception as error:
                state["errors"].append(type(error).__name__)
                raw=json.dumps({"error":"Local synthetic test handler failed."}).encode("utf-8")
                self.send_response(500)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self,*args):
            pass

    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/v1",state
    finally:
        server.shutdown();server.server_close();thread.join(timeout=2)


def test_full_pipeline_through_local_synthetic_http_adapter(tmp_path):
    dataset=tmp_path/"data"
    generate_dataset(dataset,seed=17)
    documents=read_jsonl(dataset/"documents.jsonl")
    output=tmp_path/"http_fake_run"
    with synthetic_http_endpoint() as (base_url,state):
        config=yaml.safe_load((PROJECT/"configs"/"default.yaml").read_text(encoding="utf-8"))
        config["prompts_dir"]=str(PROJECT/"prompts")
        config["models"]={
            "primary":{"kind":"openai_compatible","model":"local-synthetic-primary",
                       "base_url":base_url,"api_key_env":"LOCAL_HTTP_TEST_KEY","max_retries":0},
            "reviewer":{"kind":"openai_compatible","model":"local-synthetic-reviewer",
                        "base_url":base_url,"api_key_env":"LOCAL_HTTP_TEST_KEY","max_retries":0},
            "escalation":None,
        }
        config["execution"]["max_backend_calls"]=1000
        config_path=tmp_path/"http_fake.yaml"
        config_path.write_text("# Local synthetic HTTP test only; not an actual LLM run.\n"+
                               yaml.safe_dump(config,sort_keys=False),encoding="utf-8")
        manifest=run_pipeline(documents,config_path,output,
                              env={"LOCAL_HTTP_TEST_KEY":"local-http-test-key"})
    assert state["scope"]=="local HTTP fake; no actual LLM quality"
    assert state["errors"]==[]
    assert manifest["status"]=="complete"
    assert manifest["http_attempts"]==len(state["requests"])
    assert manifest["backend_calls"]==len(state["requests"])<1000
    assert {r["task"] for r in state["requests"]}==set(TASKS)
    assert {r["model"] for r in state["requests"]}=={"local-synthetic-primary","local-synthetic-reviewer"}
    assert manifest["providers"]["primary"]["kind"]=="openai_compatible"
    assert manifest["providers"]["primary"]["endpoint"]==base_url+"/chat/completions"

    # The local handler has never received gold labels or the gold-file path.
    for request in state["requests"]:
        assert "gold" not in request["payload"]
        if request["task"]=="judge":
            assert set(request["payload"])=={"world_id","probe","evidence","text","contract"}

    # Gold is loaded after execution, independently of the server and providers.
    gold=json.loads((dataset/"gold.json").read_text(encoding="utf-8"))["documents"][0]
    actual_real={(r["probe_id"],tuple(r["present_units"])):r["response"]
                 for r in read_jsonl(output/"responses.jsonl") if r["control_id"] is None}
    assert len(actual_real)==len(gold["responses"])==32
    for expected in gold["responses"]:
        actual=actual_real[(expected["probe_id"],tuple(expected["present_units"]))]
        assert (actual["support"],actual["refutation"])==(expected["support"],expected["refutation"])
    full=actual_real[("h1",("p1","p2","p3","p4"))]
    assert (full["support"],full["refutation"])==(1,1)

    graph=json.loads((output/"graph.json").read_text(encoding="utf-8"))
    assert len([node for node in graph["nodes"] if node["kind"]=="source"])==gold["expected_source_nodes"]==9
    assert (output/"graph.html").is_file()
    triple=[effect for effect in graph["factors"] if effect["probe_id"]=="h1"
            and effect["members"]==["p1","p2","p3"] and effect["context_visible"]==[]
            and effect["channel"]=="support"]
    assert len(triple)==1
    assert triple[0]["raw_effect"]==triple[0]["residual_effect"]==-1
    assert triple[0]["background_effect"]==0
    leak=[effect for effect in graph["factors"] if effect["probe_id"]=="h1"
          and effect["members"]==["p4"] and effect["context_visible"]==[]
          and effect["channel"]=="refutation"]
    assert leak and leak[0]["raw_effect"]==1 and leak[0]["residual_effect"]==0

