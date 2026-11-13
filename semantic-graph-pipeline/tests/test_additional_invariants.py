"""Additional invariants found during independent implementation review."""
import json
from pathlib import Path
import pytest
from semgraph.artifacts import read_jsonl
from semgraph.cli import main
from semgraph.experiments import combine_blind_responses,unknown_response
from semgraph.pipeline import Pipeline,BackendBudgetExceeded,run_pipeline
from semgraph.providers import FixtureProvider
from semgraph.synthetic import generate_dataset
ROOT=Path(__file__).resolve().parents[1]
CONFIG=ROOT/"configs/default.yaml"

def test_agreed_positive_survives_unknown_opposition():
    partial=unknown_response("Opposing scope unresolved")
    partial.update(support=1,support_paths=[{"unit_ids":["p1"],"target":"x"}],scope_checked=True,coverage_status="partial")
    result=combine_blind_responses(partial,partial)
    assert result["support"]==1
    assert result["refutation"] is None
    assert result["support_paths"][0]["unit_ids"]==["p1"]

def test_disagreement_preserves_other_agreed_positive():
    left={"support":1,"refutation":1,"support_paths":[{"unit_ids":["a"],"target":"x"}],"refutation_paths":[{"unit_ids":["b"],"target":"y"}],
          "scope_checked":True,"unresolved":[],"coverage_status":"complete_for_contract"}
    right={**left,"support":0,"support_paths":[]}
    result=combine_blind_responses(left,right)
    assert result["support"] is None
    assert result["refutation"]==1

def test_noninvoked_escalation_does_not_enter_used_slots(tmp_path):
    class LiveLabeledFixture(FixtureProvider):
        synthetic=False
    engine=Pipeline(CONFIG,tmp_path/"run",providers_override={"escalation":LiveLabeledFixture()})
    engine.calls=engine.config.execution.max_backend_calls
    with pytest.raises(BackendBudgetExceeded):
        engine.call("judge",{"probe":{}},slot="escalation")
    assert "escalation" not in engine.used_slots
    engine.cache.close()

def test_single_judge_does_not_require_unused_live_reviewer(tmp_path):
    data=generate_dataset(tmp_path/"data")
    manifest=run_pipeline(read_jsonl(Path(data["documents_path"])),CONFIG,tmp_path/"run",
                          overrides=["review.blind_judgment=false","models.reviewer.kind=openai_compatible",
                                     "models.reviewer.base_url=${NOT_CONFIGURED_UNUSED_URL}"],env={})
    assert manifest["status"]=="complete"
    assert manifest["review_independence"]=="single_judge_no_blind_review"
    assert "reviewer" not in manifest["used_provider_slots"]

def test_evaluate_command_keeps_existing_report_unchanged(tmp_path,capsys):
    run=tmp_path/"run";run.mkdir()
    old=run/"evaluation.json";old.write_text('{"preserve":"original"}',encoding="utf-8")
    gold=tmp_path/"gold.json";gold.write_text('{"documents":[]}',encoding="utf-8")
    assert main(["evaluate","--run",str(run),"--gold",str(gold)])==0
    assert old.read_text(encoding="utf-8")=='{"preserve":"original"}'
    assert main(["evaluate","--run",str(run),"--gold",str(gold),"--output",str(old)])==1
    assert old.read_text(encoding="utf-8")=='{"preserve":"original"}'

def test_omitted_source_is_retained_as_unresolved_graph_node(tmp_path):
    class OmitMetadata(FixtureProvider):
        def complete(self,task,payload,system_prompt):
            result=super().complete(task,payload,system_prompt)
            if task=="extract":result["units"]=[u for u in result["units"] if u["kind"]!="metadata"]
            return result
    data=generate_dataset(tmp_path/"data")
    run=tmp_path/"run"
    manifest=run_pipeline(read_jsonl(Path(data["documents_path"])),CONFIG,run,providers_override={"primary":OmitMetadata()})
    graph=json.loads((run/"graph.json").read_text(encoding="utf-8"))
    assert manifest["status"]=="needs_review"
    retained=[n for n in graph["nodes"] if n.get("source_kind")=="unresolved"]
    assert any("Recorder is " in n["quote"] for n in retained)
    assert graph["coverage"]["probes"][0]["source_coverage"]<1

def test_full_task_character_budget_is_enforced_before_provider(tmp_path):
    engine=Pipeline(CONFIG,tmp_path/"run",overrides=["execution.max_input_chars=100"])
    with pytest.raises(Exception,match="prompt plus serialized input"):
        engine.call("judge",{"text":"tiny"})
    assert engine.calls==0
    assert not engine.used_slots
    engine.cache.close()

