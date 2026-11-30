import json
from pathlib import Path
from types import SimpleNamespace
import subprocess
import pytest
from semgraph.graded_backend import CodexCliBackend,BackendFailure,execution_summary


def test_backend_uses_exact_model_effort_stdin_and_reuses_identical_request(tmp_path,monkeypatch):
    executable=tmp_path/"codex.exe";executable.write_text("fixture")
    monkeypatch.setenv("CODEX_APP_RUNTIME_CLI_PATH",str(executable));calls=[]
    def run(args,**kwargs):
        calls.append((args,kwargs))
        Path(args[args.index('--output-last-message')+1]).write_text('{"answer":"ok"}',encoding='utf-8')
        return SimpleNamespace(returncode=0,stdout='{"type":"turn.completed","usage":{"output_tokens":4}}\n',stderr='')
    monkeypatch.setattr(subprocess,"run",run)
    b=CodexCliBackend(tmp_path/"jobs","D","low")
    schema={"type":"object"}
    assert b.complete('x',{'text':'Quoted document'},'Return JSON only.',schema)=={'answer':'ok'}
    assert b.complete('x',{'text':'Quoted document'},'Return JSON only.',schema)=={'answer':'ok'}
    assert len(calls)==1
    args,kwargs=calls[0]
    assert args[args.index('-m')+1]=='gpt-6-sol'
    assert 'model_reasoning_effort="low"' in args and args[-1]=='-'
    assert 'Quoted document' in kwargs['input']
    assert execution_summary(tmp_path/'jobs')['roles']['D']['completed']==1


def test_timeout_records_pending_failure_without_losing_role(tmp_path,monkeypatch):
    executable=tmp_path/"codex.exe";executable.write_text('fixture')
    monkeypatch.setenv('CODEX_APP_RUNTIME_CLI_PATH',str(executable))
    def fail(*args,**kwargs):raise subprocess.TimeoutExpired('fixture',1)
    monkeypatch.setattr(subprocess,'run',fail)
    with pytest.raises(BackendFailure):CodexCliBackend(tmp_path/'jobs','B','medium').complete('t',{},'Return JSON.',{})
    summary=execution_summary(tmp_path/'jobs')
    assert summary['roles']['B']['failed']==1


def test_english_prompt_and_approved_effort_enforced(tmp_path):
    with pytest.raises(ValueError):CodexCliBackend(tmp_path,'B','high').complete('x',{},'JSON',{})
    with pytest.raises(ValueError):CodexCliBackend(tmp_path,'B','medium').complete('x',{},'\u4e2d\u6587',{})
