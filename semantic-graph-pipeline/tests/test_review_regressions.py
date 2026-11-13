"""Regressions for concrete semantics defects found by the implementation review."""
from __future__ import annotations

from copy import deepcopy
import json
from pathlib import Path

import pytest

from semgraph.artifacts import read_jsonl
from semgraph.experiments import complete_probe
from semgraph.pipeline import Pipeline, StageError, run_pipeline
from semgraph.providers import FixtureProvider
from semgraph.synthetic import generate_dataset

PROJECT=Path(__file__).resolve().parents[1]
CONFIG=PROJECT/"configs"/"default.yaml"
SMALL=["sampling.max_real_worlds_per_probe=2","sampling.complete_if_fits=false"]


def make_unit(uid, *, editable=True, group=None):
    return {"unit_id":uid,"kind":"fact","source_id":"s"+uid,"quote":uid+".","text":uid+".",
            "atom":uid,"requires":[],"concludes":None,"edit_group":group or uid,
            "editable":editable,"unresolved":[]}


def make_probe(*editable,unresolved=()):
    return {"probe_id":"h","target":"allow_start(main_machine)",
            "opposing_target":"forbid_start(main_machine)","fixed_units":[],
            "editable_units":list(editable),"withhold_units":[],"unresolved":list(unresolved)}


def test_complete_probe_rejects_declared_noneditable_unit():
    with pytest.raises(ValueError,match="independently editable"):
        complete_probe(make_probe("p1"),[make_unit("p1",editable=False)])


def test_complete_probe_rejects_independent_masking_of_multi_unit_group():
    units=[make_unit("p1",group="shared_sentence"),make_unit("p2",group="shared_sentence")]
    with pytest.raises(ValueError,match="Multi-unit edit groups"):
        complete_probe(make_probe("p1","p2"),units)
    # Selecting just one member does not make the shared source independently editable.
    with pytest.raises(ValueError,match="Multi-unit edit groups"):
        complete_probe(make_probe("p1"),units)


class RecordingProvider:
    synthetic=True

    def __init__(self,slot,trace, *, reverse_probes=False, invalid_global_control=False, reject_global_rename=False):
        self.slot=slot;self.trace=trace
        self.inner=FixtureProvider();self.identity=dict(self.inner.identity)
        self.last_usage={};self.total_http_attempts=0
        self.reverse_probes=reverse_probes
        self.invalid_global_control=invalid_global_control
        self.reject_global_rename=reject_global_rename

    def complete(self,task,payload,system_prompt):
        self.trace.append((self.slot,task,deepcopy(payload)))
        if task=="edit_review" and payload["operation"]=="replace" and self.reject_global_rename:
            before=payload["before_text"];after=payload["after_text"]
            # A global rename of both a rule's sensor and its fact preserves their binding.
            if before.count("Sensor A")>=2 and after.count("Sensor B")==before.count("Sensor A") and "Sensor A" not in after:
                return {"valid":False,"violations":["Global consistent rename preserves the required calibration binding."],"unresolved":[]}
        result=self.inner.complete(task,payload,system_prompt)
        if task=="probes" and self.reverse_probes:
            result["probes"].reverse()
        if task=="controls" and self.invalid_global_control:
            units=payload["units"]
            result["controls"][-1]={
                "control_id":"invalid_global_rename",
                "patches":[{"unit_id":u["unit_id"],"old_text":u["quote"],
                            "new_text":u["quote"].replace("Sensor A","Sensor B")}
                           for u in units if "Sensor A" in u["quote"]],
                "preserves":["Sentence shape","Calibration rule and fact binding"],
                "changes":["Claimed calibration-binding break"],
                "mismatches":[]
            }
        return result


class FixedJudge:
    synthetic=True

    def __init__(self, response):
        self.response=response;self.calls=[]
        self.identity={"kind":"fixture","model":"fixed-test-response"}
        self.last_usage={};self.total_http_attempts=0

    def complete(self,task,payload,system_prompt):
        self.calls.append((task,deepcopy(payload)))
        assert task=="judge"
        return deepcopy(self.response)


def startup_world():
    return {"world_id":"opaque","valid":True,"violations":[],
            "text":"If Main machine has power, then Main machine is allowed to start.\nMain machine has power.",
            "evidence":[{"unit_id":"r1","text":"If Main machine has power, then Main machine is allowed to start."},
                        {"unit_id":"p1","text":"Main machine has power."}]}


def positive_response(target):
    return {"support":1,"refutation":0,
            "support_paths":[{"unit_ids":["r1","p1"],"target":target}],
            "refutation_paths":[],"scope_checked":True,"unresolved":[],
            "coverage_status":"complete_for_contract"}


def test_unresolved_probe_never_accepts_a_numeric_response(tmp_path):
    p=make_probe("p1",unresolved=["Permission priority is not specified."])
    judge=FixedJudge(positive_response(p["target"]))
    pipeline=Pipeline(CONFIG,tmp_path/"unresolved",providers_override={"primary":judge})
    try:
        response=pipeline.safe_judge(startup_world(),p,True,"primary")
        assert response["support"] is None and response["refutation"] is None
        assert "probe contract" in " ".join(response["unresolved"])
        assert judge.calls==[],"An unresolved contract must be caught before scoring."
    finally:
        pipeline.cache.close()


@pytest.mark.parametrize("override",[
    "models.primary.temperature=0.7",
    "models.primary.max_tokens=2501",
    "models.primary.json_mode=false",
])
def test_protocol_changes_when_model_settings_change_with_same_identity(tmp_path,override):
    first=Pipeline(CONFIG,tmp_path/"first")
    second=Pipeline(CONFIG,tmp_path/"second",overrides=[override])
    try:
        assert first.providers["primary"].identity==second.providers["primary"].identity
        assert first.protocol(("primary",))!=second.protocol(("primary",))
        assert first.base_protocol!=second.base_protocol
    finally:
        first.cache.close();second.cache.close()


@pytest.fixture
def documents(tmp_path):
    directory=tmp_path/"dataset";generate_dataset(directory)
    return read_jsonl(directory/"documents.jsonl")


def test_background_replacement_is_blind_reviewed_before_any_hiding(documents,tmp_path):
    trace=[]
    primary=RecordingProvider("primary",trace)
    reviewer=RecordingProvider("reviewer",trace)
    output=tmp_path/"review_sequence"
    run_pipeline(documents,CONFIG,output,overrides=SMALL,
                 providers_override={"primary":primary,"reviewer":reviewer})
    replaces=[(i,slot,payload) for i,(slot,task,payload) in enumerate(trace)
              if task=="edit_review" and payload["operation"]=="replace"]
    hides=[i for i,(_,task,payload) in enumerate(trace)
           if task=="edit_review" and payload["operation"]=="hide"]
    assert len(replaces)==2 and hides
    assert max(i for i,_,_ in replaces)<min(hides)
    for _,slot,payload in replaces:
        assert slot=="reviewer"
        assert payload["before_text"]==documents[0]["text"]
        assert payload["after_text"]!=payload["before_text"]
        assert len(payload["evidence"])==9,"Complete controls must be reviewed before any inference masking."
        assert all(edit["operation"]=="replace" for edit in payload["edits"])
        assert payload["contract"]["changes"]


def test_semantically_invalid_global_rename_control_can_be_rejected(documents,tmp_path):
    trace=[]
    primary=RecordingProvider("primary",trace,invalid_global_control=True)
    reviewer=RecordingProvider("reviewer",trace,reject_global_rename=True)
    output=tmp_path/"rejected_control"
    with pytest.raises(StageError,match="Background replacement failed semantic edit review"):
        run_pipeline(documents,CONFIG,output,overrides=SMALL,
                     providers_override={"primary":primary,"reviewer":reviewer})
    reviews=read_jsonl(output/"control_reviews.jsonl")
    invalid=[r for r in reviews if r["control_id"]=="invalid_global_rename"]
    assert len(invalid)==1 and invalid[0]["review"]["valid"] is False
    assert not any(task=="judge" for _,task,_ in trace)
    assert not any(task=="edit_review" and payload["operation"]=="hide" for _,task,payload in trace)
    assert json.loads((output/"manifest.json").read_text(encoding="utf-8"))["status"]=="failed"


def _lexical_tables(output):
    folder=output/"cooccurrence"
    raw_files=[p for p in folder.glob("*.jsonl") if not p.name.endswith("_residual.jsonl")]
    residual_files=list(folder.glob("*_residual.jsonl"))
    assert len(raw_files)==len(residual_files)==1
    return read_jsonl(raw_files[0]),read_jsonl(residual_files[0])


def _full_control_text(original,control):
    text=original
    for patch in control["patches"]:
        assert text.count(patch["old_text"])==1
        text=text.replace(patch["old_text"],patch["new_text"],1)
    return text


def _allowed_start_rate(text):
    lines=[line for line in text.splitlines() if line.strip()]
    count=sum("allowed" in line.lower().split() and "start" in line.lower().rstrip(".").split() for line in lines)
    return count/len(lines)


def test_lexical_background_uses_full_source_despite_withheld_target_and_probe_order(documents,tmp_path):
    doc=deepcopy(documents[0])
    # This direct assertion is withheld for startup inference, but remains source text.
    doc["text"]+="\nMain machine is allowed to start."
    outputs=[]
    traces=[]
    for index,reverse in enumerate((False,True)):
        trace=[];primary=RecordingProvider("primary",trace,reverse_probes=reverse)
        reviewer=RecordingProvider("reviewer",trace)
        output=tmp_path/f"lexical_{index}"
        run_pipeline([doc],CONFIG,output,overrides=SMALL,
                     providers_override={"primary":primary,"reviewer":reviewer})
        outputs.append(output);traces.append(trace)
    tables=[_lexical_tables(output) for output in outputs]
    assert tables[0]==tables[1],"Co-occurrence must not depend on which probe happens to be first."
    raw,residual=tables[0]
    assert all(row["windows"]==10 for row in raw)
    real_pair=next(r for r in raw if (r["left"],r["right"])==("allowed","start"))
    assert real_pair["rate"]==pytest.approx(_allowed_start_rate(doc["text"]))
    residual_pair=next(r for r in residual if (r["left"],r["right"])==("allowed","start"))
    controls=read_jsonl(outputs[0]/"controls.jsonl")
    expected_background=sum(_allowed_start_rate(_full_control_text(doc["text"],c)) for c in controls)/len(controls)
    assert residual_pair["background_rate"]==pytest.approx(expected_background)
    assert residual_pair["raw_rate"]==pytest.approx(real_pair["rate"])
    startup=next(p for p in read_jsonl(outputs[0]/"probes.jsonl") if p["target"]=="allow_start(main_machine)")
    assert startup["withhold_units"],"The test must actually exercise target withholding."
    for _,task,payload in traces[0]:
        if task=="judge" and payload["probe"]["target"]==startup["target"]:
            assert not (set(startup["withhold_units"]) & {e["unit_id"] for e in payload["evidence"]})
    replacement_reviews=[p for _,task,p in traces[0] if task=="edit_review" and p["operation"]=="replace"]
    assert all("Main machine is allowed to start." in p["after_text"] for p in replacement_reviews)


def test_unsupported_target_alias_keeps_icl_judgment_instead_of_false_symbolic_zero(tmp_path):
    # The text is in the restricted grammar, but this legitimate canonical alias
    # is outside that checker's explicitly supported target namespace.
    p=make_probe("p1")
    p["target"]="allow_startup(main_machine)"
    p["opposing_target"]="forbid_startup(main_machine)"
    judge=FixedJudge(positive_response(p["target"]))
    output=tmp_path/"unsupported_alias"
    pipeline=Pipeline(CONFIG,output,providers_override={"primary":judge})
    try:
        response=pipeline.safe_judge(startup_world(),p,True,"primary")
        assert response["support"]==1 and response["refutation"]==0
        verification=read_jsonl(output/"verification_log.jsonl")
        assert verification[-1]["level"]=="evidence_ids_and_contract_only"
        assert verification[-1]["issues"]==[]
    finally:
        pipeline.cache.close()


def test_supported_target_still_runs_restricted_semantic_check(tmp_path):
    p=make_probe("p1")
    judge=FixedJudge({"support":0,"refutation":0,"support_paths":[],"refutation_paths":[],
                      "scope_checked":True,"unresolved":[],"coverage_status":"complete_for_contract"})
    output=tmp_path/"supported_target"
    pipeline=Pipeline(CONFIG,output,providers_override={"primary":judge})
    try:
        response=pipeline.safe_judge(startup_world(),p,True,"primary")
        assert response["support"] is None and response["refutation"] is None
        verification=read_jsonl(output/"verification_log.jsonl")
        assert verification[-1]["level"]=="restricted_english_rule_check"
        assert any("disagrees" in issue for issue in verification[-1]["issues"])
    finally:
        pipeline.cache.close()

