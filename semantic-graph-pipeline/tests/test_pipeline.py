"""Whole-pipeline regressions using generated documents and injected backends."""
from __future__ import annotations

from copy import deepcopy
import json
from pathlib import Path

import pytest

from semgraph.artifacts import read_jsonl
from semgraph.experiments import unknown_response
from semgraph.providers import FixtureProvider
from semgraph.synthetic import generate_dataset

PROJECT=Path(__file__).resolve().parents[1]
CONFIG=PROJECT/"configs"/"default.yaml"


class RecordingProvider:
    """Explicit synthetic adapter; records exact per-slot inputs without gold."""
    synthetic=True

    def __init__(self, *, first_judge_unknown=False, malformed_quote=False, omit_metadata=False):
        self.delegate=FixtureProvider()
        # Deliberately identical for both slots: cache isolation must include slot.
        self.identity=dict(self.delegate.identity)
        self.last_usage={}
        self.total_http_attempts=0
        self.calls=[]
        self.first_judge_unknown=first_judge_unknown
        self.malformed_quote=malformed_quote
        self.omit_metadata=omit_metadata

    def complete(self,task,payload,system_prompt):
        self.calls.append((task,deepcopy(payload),system_prompt))
        result=self.delegate.complete(task,payload,system_prompt)
        if task=="extract" and self.malformed_quote:
            result["units"][0]["quote"]="This sentence was not in the original document."
        if task=="extract" and self.omit_metadata:
            result["units"]=[u for u in result["units"] if u["kind"]!="metadata"]
        if task=="judge" and self.first_judge_unknown:
            self.first_judge_unknown=False
            return unknown_response("Injected reviewer uncertainty.")
        return result

    def calls_for(self,task):
        return [(payload,prompt) for current,payload,prompt in self.calls if current==task]


@pytest.fixture
def generated(tmp_path):
    data=tmp_path/"data"
    generate_dataset(data,seed=7)
    return read_jsonl(data/"documents.jsonl"),data/"gold.json"


def run(documents,output,**kwargs):
    from semgraph.pipeline import run_pipeline
    return run_pipeline(documents,CONFIG,output,**kwargs)


def test_end_to_end_preserves_sources_overlaps_conflict_and_negative_triple(generated,tmp_path):
    documents,_=generated
    output=tmp_path/"run"
    manifest=run(documents,output)
    assert manifest["status"]=="complete"
    assert manifest["execution_mode"]=="synthetic_rules"
    assert manifest["model_training"] is False
    assert manifest["source_nodes"]==9
    for name in ("manifest.json","graph.json","graph.html","responses.jsonl","effects.jsonl",
                 "graph_input/nodes.jsonl","graph_input/effects.jsonl","coverage.json"):
        assert (output/name).is_file(),name
    graph=json.loads((output/"graph.json").read_text(encoding="utf-8"))
    sources=[n for n in graph["nodes"] if n["kind"]=="source"]
    assert len(sources)==9
    assert any(n["unit_id"]=="u1" for n in sources)
    effects=read_jsonl(output/"effects.jsonl")
    triple=[e for e in effects if e["probe_id"]=="h1" and e["channel"]=="support"
            and e["members"]==["p1","p2","p3"] and e["context_visible"]==[]]
    assert len(triple)==1 and triple[0]["residual_effect"]==-1
    p2_targets={e["probe_id"] for e in effects if "p2" in e["members"]}
    assert {"h1","h2"}<=p2_targets
    leak=[e for e in effects if e["probe_id"]=="h1" and e["members"]==["p4"]
          and e["channel"]=="refutation" and e["context_visible"]==[]]
    assert leak and leak[0]["raw_effect"]==1 and leak[0]["residual_effect"]==0
    responses=read_jsonl(output/"responses.jsonl")
    full=[r for r in responses if r["probe_id"]=="h1" and r["control_id"] is None
          and set(r["present_units"])=={"p1","p2","p3","p4"}]
    assert len(full)==1
    assert (full[0]["response"]["support"],full[0]["response"]["refutation"])==(1,1)
    saved=json.loads((output/"manifest.json").read_text(encoding="utf-8"))
    assert saved==manifest


def test_cache_cannot_serve_primary_judgment_to_blind_reviewer(generated,tmp_path):
    documents,_=generated
    primary=RecordingProvider();reviewer=RecordingProvider()
    manifest=run(documents,tmp_path/"recorded",providers_override={"primary":primary,"reviewer":reviewer})
    assert manifest["status"]=="complete"
    assert primary.identity==reviewer.identity
    assert primary.calls_for("judge") and reviewer.calls_for("judge")
    assert len(primary.calls_for("judge"))==len(reviewer.calls_for("judge"))
    for payload,prompt in primary.calls_for("judge")+reviewer.calls_for("judge"):
        assert set(payload)=={"world_id","probe","evidence","text","contract"}
        assert set(payload["probe"])=={"target","opposing_target"}
        assert prompt.isascii()
        for forbidden in ("control_id","present_units","before_text","after_text","original_document",
                          "expected_response","gold","other_judge_answer"):
            assert forbidden not in payload


def test_disagreement_escalates_every_corner_and_background_in_family(generated,tmp_path):
    documents,_=generated
    primary=RecordingProvider()
    reviewer=RecordingProvider(first_judge_unknown=True)
    escalation=RecordingProvider()
    output=tmp_path/"escalated"
    manifest=run(documents,output,providers_override={"primary":primary,"reviewer":reviewer,"escalation":escalation})
    assert manifest["status"] in {"complete","needs_review"}
    reviews=read_jsonl(output/"family_review.jsonl")
    assert reviews and any(r["action"]=="remeasured_entire_family" for r in reviews)
    family_responses=read_jsonl(output/"family_responses.jsonl")
    effects=read_jsonl(output/"effects.jsonl")
    affected=[r for r in reviews if r["action"]=="remeasured_entire_family"
              and len(r["all_corner_keys"])>=12]
    assert affected,"At least a two-variable family should be rerun, not only a single corner."
    family=affected[0]
    rows=[r for r in family_responses if r["family_id"]==family["family_id"]
          and r["doc_id"]==family["doc_id"] and r["probe_id"]==family["probe_id"]]
    actual={(tuple(r["present_units"]),r["control_id"]) for r in rows}
    expected={(tuple(mask),cid) for mask,cid in family["all_corner_keys"]}
    assert actual==expected
    assert {r["protocol_id"] for r in rows}=={family["protocol_id"]}
    same_effects=[e for e in effects if e["family_id"]==family["family_id"]
                  and e["doc_id"]==family["doc_id"] and e["probe_id"]==family["probe_id"]]
    assert same_effects and all(e["protocol_id"]==family["protocol_id"] for e in same_effects)
    assert all(e["status"]=="measured" for e in same_effects)
    assert escalation.calls_for("judge")


def test_world_budget_keeps_unmeasured_queue_instead_of_partial_effects(generated,tmp_path):
    documents,_=generated
    output=tmp_path/"limited"
    run(documents,output,overrides=["sampling.max_real_worlds_per_probe=2",
                                  "sampling.complete_if_fits=false"])
    queue=read_jsonl(output/"unmeasured.jsonl")
    assert any(r["reason_unmeasured"]=="world_budget" for r in queue)
    effects=read_jsonl(output/"effects.jsonl")
    assert effects
    for effect in effects:
        assert len(effect["members"])==1
        assert effect["status"]=="measured"
    coverage=json.loads((output/"coverage.json").read_text(encoding="utf-8"))
    assert all(p["planned_real_worlds"]<=2 for p in coverage["probes"])
    assert all(p["possible_real_worlds"]==16 for p in coverage["probes"])


def test_existing_output_directory_is_never_overwritten(generated,tmp_path):
    documents,_=generated
    output=tmp_path/"existing"
    output.mkdir();marker=output/"keep.txt";marker.write_text("keep",encoding="utf-8")
    with pytest.raises(FileExistsError):run(documents,output)
    assert marker.read_text(encoding="utf-8")=="keep"
    assert not (output/"manifest.json").exists()


def test_fabricated_source_quote_fails_before_graph_export(generated,tmp_path):
    from semgraph.pipeline import StageError
    documents,_=generated
    output=tmp_path/"bad_quote"
    with pytest.raises(StageError,match="quote"):
        run(documents,output,providers_override={"primary":RecordingProvider(malformed_quote=True)})
    manifest=json.loads((output/"manifest.json").read_text(encoding="utf-8"))
    assert manifest["status"]=="failed"
    assert not (output/"graph.json").exists()


def test_omitted_source_information_requires_review_not_clean_success(generated,tmp_path):
    documents,_=generated
    output=tmp_path/"omitted"
    manifest=run(documents,output,providers_override={"primary":RecordingProvider(omit_metadata=True)})
    assert manifest["status"]=="needs_review"
    coverage=json.loads((output/"coverage.json").read_text(encoding="utf-8"))
    assert all(not p["source_complete"] for p in coverage["probes"])
    issues=json.loads((output/"quality_issues.json").read_text(encoding="utf-8"))
    assert any("coverage" in i["reason"].lower() for i in issues)
    stored_documents=read_jsonl(output/"documents.jsonl")
    assert stored_documents==documents
    effects=read_jsonl(output/"effects.jsonl")
    assert effects and all(e["status"]=="unidentifiable" for e in effects)


def test_backend_budget_exhaustion_cannot_create_measured_effects(generated,tmp_path):
    documents,_=generated
    output=tmp_path/"budget"
    manifest=run(documents,output,overrides=["execution.max_backend_calls=10"])
    assert manifest["backend_calls"]<=10
    assert manifest["status"]=="needs_review"
    effects=read_jsonl(output/"effects.jsonl")
    assert effects and all(e["status"]=="unidentifiable" for e in effects)

