"""Local transport/contract tests. These tests never call an external model."""
from __future__ import annotations

from contextlib import contextmanager
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
from types import SimpleNamespace
from urllib.error import URLError

import pytest

from semgraph.providers import (
    FixtureProvider, OpenAICompatibleProvider, ProviderConfigurationError,
    ProviderResponseError, ProviderTransportError, TASKS, make_provider,
    normalize_endpoint,
)


def envelope(content=None, *, finish="stop", usage=None):
    return {"choices":[{"message":{"content":json.dumps({"ok":True}) if content is None else content},"finish_reason":finish}],
            "usage":usage or {}}


@contextmanager
def backend(responses):
    state={"requests":[],"responses":list(responses)}
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            length=int(self.headers.get("Content-Length","0"))
            state["requests"].append({"path":self.path,"body":json.loads(self.rfile.read(length).decode("utf-8")),
                                      "authorization":self.headers.get("Authorization")})
            status,payload=state["responses"].pop(0)
            self.send_response(status)
            self.send_header("Content-Type","application/json")
            if status==302:self.send_header("Location","http://127.0.0.1:1/should-not-follow")
            self.end_headers()
            raw=payload if isinstance(payload,bytes) else json.dumps(payload).encode("utf-8")
            self.wfile.write(raw)
        def log_message(self,*args):pass
    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:yield f"http://127.0.0.1:{server.server_port}",state
    finally:
        server.shutdown();server.server_close();thread.join(timeout=2)


def live(url,**updates):
    config={"kind":"openai_compatible","model":"test-model","base_url":url,
            "api_key_env":"TEST_KEY","max_retries":1}
    config.update(updates)
    client=OpenAICompatibleProvider(config,env={"TEST_KEY":"unit-test-secret"})
    client._sleep=lambda seconds:None
    return client


@pytest.mark.parametrize("base,expected",[
    ("https://example.test","https://example.test/chat/completions"),
    ("https://example.test/","https://example.test/chat/completions"),
    ("https://example.test/v1","https://example.test/v1/chat/completions"),
    ("https://example.test/v1/","https://example.test/v1/chat/completions"),
    ("https://example.test/v1/chat/completions","https://example.test/v1/chat/completions"),
    ("https://example.test/api/v2","https://example.test/api/v2/chat/completions"),
])
def test_endpoint_normalization(base,expected):
    assert normalize_endpoint(base)==expected


@pytest.mark.parametrize("base",[
    "", "example.test", "ftp://example.test/v1",
    "https://user:password@example.test/v1", "https://example.test/v1?key=secret",
    "https://example.test/v1#fragment", "https://example.test:bad/v1",
])
def test_unsafe_or_invalid_endpoint_rejected(base):
    with pytest.raises(ProviderConfigurationError):normalize_endpoint(base)


def test_local_http_serialization_and_usage():
    with backend([(200,envelope('{"support":1,"refutation":0}',usage={
        "prompt_tokens":8,"completion_tokens":3,"total_tokens":11,"unsafe":"unit-test-secret"}))]) as (url,state):
        provider=live(url+"/v1",temperature=None,json_mode=True)
        result=provider.complete("judge",{"text":"Unicode document: \u4e3b\u673a"},"Return JSON. Follow the evidence.")
        assert result=={"support":1,"refutation":0}
        req=state["requests"][0]
        assert req["path"]=="/v1/chat/completions"
        assert req["authorization"]=="Bearer unit-test-secret"
        assert req["body"]["response_format"]=={"type":"json_object"}
        assert "temperature" not in req["body"]
        assert json.loads(req["body"]["messages"][1]["content"])=={"task":"judge","input":{"text":"Unicode document: \u4e3b\u673a"}}
        assert provider.last_usage=={"prompt_tokens":8,"completion_tokens":3,"total_tokens":11}
        assert provider.total_http_attempts==1
        assert provider.identity["endpoint"]==url+"/v1/chat/completions"
        assert provider.synthetic is False
        assert "unit-test-secret" not in repr(provider)
        assert "unit-test-secret" not in json.dumps(provider.identity)


def test_transient_http_retries_then_succeeds():
    with backend([(429,{"error":"private server text"}),(200,envelope())]) as (url,state):
        provider=live(url)
        assert provider.complete("judge",{},"Return JSON.")=={"ok":True}
        assert len(state["requests"])==provider.total_http_attempts==2


def test_retry_exhaustion_redacts_server_body():
    with backend([(503,b"unit-test-secret"),(503,b"unit-test-secret")]) as (url,state):
        provider=live(url,max_retries=1)
        with pytest.raises(ProviderTransportError) as error:
            provider.complete("judge",{},"Return JSON.")
        assert "503" in str(error.value)
        assert "unit-test-secret" not in str(error.value)
        assert len(state["requests"])==2


def test_nonretryable_http_never_echoes_key():
    with backend([(401,b"Authorization failed: unit-test-secret")]) as (url,state):
        provider=live(url,max_retries=3)
        with pytest.raises(ProviderTransportError) as error:provider.complete("judge",{},"Return JSON.")
        assert len(state["requests"])==1
        assert "unit-test-secret" not in str(error.value)


def test_redirect_is_not_followed_with_credentials():
    with backend([(302,{})]) as (url,state):
        provider=live(url,max_retries=2)
        with pytest.raises(ProviderTransportError,match="302"):
            provider.complete("judge",{},"Return JSON.")
        assert len(state["requests"])==1


@pytest.mark.parametrize("response",[
    envelope("Not JSON. Secret server body."),
    envelope('["not","an","object"]'),
    envelope('```json\n{"support":1}\n```'),
    envelope('{"support":NaN}'),
    envelope('{"support":0,"support":1}'),
    {"choices":[]},
    {"error":"unit-test-secret"},
    envelope('{"support":1}',finish="length"),
    {"choices":[{"message":{"content":None,"refusal":"unit-test-secret"},"finish_reason":"stop"}]},
])
def test_malformed_or_refused_response_is_not_transport_retried(response):
    with backend([(200,response)]) as (url,state):
        provider=live(url,max_retries=3)
        with pytest.raises(ProviderResponseError) as error:provider.complete("judge",{},"Return JSON.")
        assert len(state["requests"])==1
        assert "unit-test-secret" not in str(error.value)
        assert "Secret server body" not in str(error.value)


def test_network_error_redacted_and_retried(monkeypatch):
    provider=live("https://example.test/v1",max_retries=1)
    calls=[]
    def fail(*args,**kwargs):
        calls.append(1);raise URLError("unit-test-secret")
    monkeypatch.setattr(provider._opener,"open",fail)
    with pytest.raises(ProviderTransportError) as error:provider.complete("judge",{},"Return JSON.")
    assert len(calls)==provider.total_http_attempts==2
    assert "unit-test-secret" not in str(error.value)


def test_factory_env_placeholders_and_explicit_empty_env():
    provider=make_provider({"kind":"openai_compatible","model":"${MODEL}",
                            "base_url":"${URL}","api_key_env":"KEY"},
                           env={"MODEL":"selected-model","URL":"http://localhost:1234/v1","KEY":"secret"})
    assert provider.model=="selected-model"
    assert provider.endpoint=="http://localhost:1234/v1/chat/completions"
    with pytest.raises(ProviderConfigurationError):
        make_provider({"kind":"openai_compatible","model":"${MODEL}","base_url":"https://example.test"},env={})
    with pytest.raises(ProviderConfigurationError):
        make_provider({"kind":"openai_compatible","model":"x","base_url":"https://example.test"},env={})
    with pytest.raises(ProviderConfigurationError):
        make_provider({"kind":"openai_compatible","model":"x-${MODEL}","base_url":"https://example.test"},env={"MODEL":"x"})


def test_unknown_provider_never_falls_back():
    with pytest.raises(ProviderConfigurationError):make_provider({"kind":"not-live"})
    assert isinstance(make_provider({"kind":"fixture","model":"rules"}),FixtureProvider)


def test_invalid_header_credentials_are_redacted_before_network():
    with pytest.raises(ProviderConfigurationError) as error:
        make_provider({"kind":"openai_compatible","model":"x","base_url":"https://example.test","api_key_env":"KEY"},
                      env={"KEY":"unit-test-secret\nInvalid"})
    assert "unit-test-secret" not in str(error.value)


def test_task_and_prompt_validation():
    provider=FixtureProvider()
    with pytest.raises(ProviderConfigurationError):provider.complete("unknown",{},"Return JSON.")
    with pytest.raises(ProviderConfigurationError):provider.complete("judge",{},"")
    with pytest.raises(ProviderConfigurationError):provider.complete("judge",{},"\u8bf7\u8fd4\u56deJSON")


def test_all_maintained_prompts_are_english_ascii():
    prompts=Path(__file__).resolve().parents[1]/"prompts"
    assert {p.stem for p in prompts.glob("*.md")}==set(TASKS)
    for task in TASKS:
        content=(prompts/(task+".md")).read_text(encoding="utf-8")
        assert content.isascii(),task
        assert "Demonstration" in content,task
        assert "JSON" in content,task
    judge=(prompts/"judge.md").read_text(encoding="utf-8")
    for marker in ("support only","refutation only","both","neither","roles do not match","necessary is not sufficient"):
        assert marker in judge


def test_fixture_delegates_all_eight_stages_without_reading_gold():
    provider=FixtureProvider()
    document={"doc_id":"provider_smoke","text":"\n".join([
        "If Sensor A is calibrated and Main machine has power, then Main machine is allowed to start.",
        "If Emergency bypass is authorized, then Main machine is allowed to start.",
        "If A leak is detected, then Main machine is forbidden to start.",
        "Sensor A is calibrated.","Main machine has power.",
        "Emergency bypass is authorized.","A leak is detected.","Recorder is Robin."])}
    units=provider.complete("extract",{"document":document,"segments":[]},"Extract JSON.")["units"]
    units=provider.complete("normalize",{"document":document,"units":units},"Normalize JSON.")["units"]
    probes=provider.complete("probes",{"document":document,"units":units},"Create probes JSON.")["probes"]
    candidates=provider.complete("candidates",{"units":units,"probes":probes},"Create candidates JSON.")["candidates"]
    controls=provider.complete("controls",{"document":document,"units":units,"probes":probes,"control_count":2},"Create controls JSON.")["controls"]
    evidence=[{"unit_id":u["unit_id"],"text":u["text"]} for u in units]
    assert provider.complete("edit_review",{"operation":"hide","evidence":evidence},"Review edits JSON.")["valid"]
    response=provider.complete("judge",{"probe":probes[0],"evidence":evidence},"Judge evidence JSON.")
    audit=provider.complete("audit",{"document":document,"units":units},"Audit JSON.")
    assert (response["support"],response["refutation"])==(1,1)
    assert candidates and len(controls)==2 and not audit["issues"]
    assert provider.synthetic is True and provider.total_http_attempts==0

