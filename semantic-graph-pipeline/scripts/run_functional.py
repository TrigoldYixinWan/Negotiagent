"""Functional overlay entry point; review imports and external ICL stay explicit."""
import argparse
import json
from pathlib import Path

import yaml

from semgraph.artifacts import read_jsonl, write_json, write_jsonl
from semgraph.functional_counterfactual import (
    FunctionalExperimentConfig, build_functional_worlds, export_functional_tasks,
    measure_functional_worlds,
)
from semgraph.hierarchical_pipeline import refine_hierarchical, finalize_hierarchical

ROOT = Path(__file__).resolve().parents[1]


def prepare_experiments(run: Path, config_path: Path):
    cfg=FunctionalExperimentConfig.model_validate(yaml.safe_load(config_path.read_text(encoding="utf-8")))
    h=json.loads((run/"hierarchy.json").read_text(encoding="utf-8"))
    layer=json.loads((run/"functional.json").read_text(encoding="utf-8"))
    recipes=json.loads((config_path.parent/cfg.recipes_path).resolve().read_text(encoding="utf-8"))
    prepared=build_functional_worlds(h,layer,recipes,cfg)
    export_functional_tasks(prepared,run)
    write_json(run/"functional_recipes.json",recipes)
    return cfg,prepared


def import_measurements(run:Path,config_path:Path):
    cfg,prepared=prepare_experiments(run,config_path)
    if not cfg.semantic_reviews_path or not cfg.validity_reviews_path:
        raise ValueError("Provide separate semantic and validity reviews; no fabricated fallback")
    semantic_pool=read_jsonl((config_path.parent/cfg.semantic_reviews_path).resolve())
    validity_pool=read_jsonl((config_path.parent/cfg.validity_reviews_path).resolve())
    current={w["world_id"] for w in prepared["worlds"]}
    semantic=[r for r in semantic_pool if r["world_id"] in current]
    validity=[r for r in validity_pool if r["world_id"] in current]
    write_json(run/"functional_unused_review_pool.json",{"semantic":[r for r in semantic_pool if r["world_id"] not in current],
                                                        "validity":[r for r in validity_pool if r["world_id"] not in current]})
    measured=measure_functional_worlds(prepared,semantic,validity)
    write_json(run/"functional_measurements.json",measured)
    write_jsonl(run/"functional_semantic_reviews.jsonl",semantic)
    write_jsonl(run/"functional_edit_reviews.jsonl",validity)
    comparison=json.loads((run/"functional_comparison.json").read_text(encoding="utf-8"))
    comparison["counterfactual"]=measured["summary"]
    comparison["cohort_policy"]="Legacy fixed evidence cohorts retained unchanged; new functional cohort evaluated separately."
    lookup={(w["probe_id"],w["variant_id"]):w for w in measured["worlds"]}
    pair_specs=[("fcf:confiscation_joint","unbound_reply","10","Replace the acceptance reply while retaining its offer, rather than deleting the offer."),
                ("fcf:guard_promise","invalid_scope_loss","10","Weaken promise force while preserving the exclusion condition."),
                ("fcf:hfa_answer_redundancy","unbound_first_answer","00","Neutralize the first answer/refinement while preserving both questions and the second pair.")]
    comparison["paired_edit_checks"]=[]
    for pid,bad,good,reason in pair_specs:
        if (pid,bad) not in lookup or (pid,good) not in lookup: continue
        before,after=lookup[pid,bad],lookup[pid,good]
        comparison["paired_edit_checks"].append({"probe_id":pid,"diagnostic_world_id":before["world_id"],"scoped_alternative_world_id":after["world_id"],
            "diagnostic_edit_valid":before["review"]["edit_valid"],"scoped_edit_valid":after["review"]["edit_valid"],
            "reason":reason,"scope":"Authored paired edit alternatives, not a measured baseline generator failure rate."})
    write_json(run/"functional_comparison.json",comparison)
    write_json(run/"functional_experiment_config.json",cfg.model_dump())
    return measured["summary"]


def review_api(args):
    from semgraph.cli import load_environment
    from semgraph.config import load_config
    from semgraph.providers import make_provider
    if args.output.exists(): raise FileExistsError("Choose a fresh review output")
    tasks=read_jsonl(args.tasks)
    if len(tasks)>args.max_calls: raise ValueError("Split queue to respect the explicit API call budget")
    provider=make_provider(load_config(args.model_config).models.primary,load_environment(args.env_file))
    if provider.synthetic: raise ValueError("Functional ICL requires a real provider; no fixture fallback")
    prompt_path=args.prompt or (args.run/"functional_prompt.txt" if args.kind=="functions" and args.run else ROOT/"prompts/hierarchy"/{"functions":"functional_extract.md","semantic":"functional_semantic_judge.md","validity":"functional_edit_review.md"}[args.kind])
    prompt=prompt_path.read_text(encoding="utf-8")
    if not prompt.isascii(): raise ValueError("Maintained functional prompts must be ASCII English")
    rows=[];records=[];covered=[]
    for task in tasks:
        answer=provider.complete({"functions":"extract","semantic":"judge","validity":"edit_review"}[args.kind],task,prompt)
        if args.kind=="functions":
            if set(answer.get("reviewed_sentence_ids",[])) != set(task["sentence_ids"]):
                raise ValueError("Functional ICL must account for every sentence in this task")
            covered.extend(answer["reviewed_sentence_ids"])
            for record in answer.get("records",[]):
                record.update(reviewer=provider.identity["model"],independence="single_model_external_not_ground_truth")
                records.append(record)
        else:
            if answer.get("world_id") != task["world_id"]: raise ValueError("External review returned a different world ID")
            answer.update(reviewer=provider.identity["model"],independence="single_model_external_not_ground_truth",execution="external_api")
            rows.append(answer)
    if args.kind=="functions":
        snapshot={s["id"]:s["text"] for t in tasks for s in t["sentences"] if s["id"] in set(covered)}
        write_json(args.output,{"records":records,"reviewed_sentence_ids":covered,"source_sentences":snapshot,
                               "execution":"external_api","external_api_completions":len(tasks)})
    else: write_jsonl(args.output,rows)
    return {"completed":len(tasks),"execution":"external_api","model":provider.identity["model"],"import_validation_still_required":True}


def main():
    parser=argparse.ArgumentParser(description="Functional bindings, scopes and text counterfactuals")
    sub=parser.add_subparsers(dest="command",required=True)
    for name in ("demo","prepare"):
        p=sub.add_parser(name);p.add_argument("--zip",type=Path,required=True);p.add_argument("--baseline",type=Path,required=True)
        p.add_argument("--output",type=Path,required=True);p.add_argument("--config",type=Path,default=ROOT/"configs/hierarchy.functional.fwb.yaml")
        p.add_argument("--experiments",type=Path,default=ROOT/"configs/functional-experiments.fwb.yaml")
    p=sub.add_parser("measure");p.add_argument("--run",type=Path,required=True)
    p.add_argument("--experiments",type=Path,default=ROOT/"configs/functional-experiments.fwb.yaml")
    p=sub.add_parser("review-api")
    for field in ("tasks","output","model-config"): p.add_argument("--"+field,type=Path,required=True)
    p.add_argument("--prompt",type=Path);p.add_argument("--run",type=Path)
    p.add_argument("--kind",choices=["functions","semantic","validity"],required=True);p.add_argument("--max-calls",type=int,default=12)
    p.add_argument("--env-file",type=Path)
    p=sub.add_parser("plan-change");p.add_argument("--run",type=Path,required=True)
    p.add_argument("--config",type=Path,default=ROOT/"configs/hierarchy.functional.fwb.yaml")
    p.add_argument("--experiments",type=Path,default=ROOT/"configs/functional-experiments.fwb.yaml")
    args=parser.parse_args()
    if args.command=="review-api": result=review_api(args)
    elif args.command=="plan-change":
        from semgraph.hierarchical_tools import change_plan
        result=change_plan(args.run,args.config)
        cfg=FunctionalExperimentConfig.model_validate(yaml.safe_load(args.experiments.read_text(encoding="utf-8")))
        previous=json.loads((args.run/"functional_experiment_config.json").read_text(encoding="utf-8")) if (args.run/"functional_experiment_config.json").exists() else {}
        recipes=json.loads((args.experiments.parent/cfg.recipes_path).resolve().read_text(encoding="utf-8"))
        old_recipes=json.loads((args.run/"functional_recipes.json").read_text(encoding="utf-8")) if (args.run/"functional_recipes.json").exists() else None
        result["functional_experiments"]={"changed_settings":[k for k,v in cfg.model_dump().items() if previous.get(k)!=v],
            "recipes_changed":recipes!=old_recipes,"recompute":"Changed text/probe needs fresh review; effect-context-only changes reuse exact reviewed worlds and recompute effects. Finalized runs remain immutable."}
    elif args.command=="measure":
        if (args.run/"graph.json").exists(): raise FileExistsError("Finalized run is immutable; use a fresh prepare output")
        summary=import_measurements(args.run,args.experiments)
        result={"functional":summary,"validation":finalize_hierarchical(args.run)}
    else:
        result=refine_hierarchical(args.baseline,args.zip,args.config,args.output,finalize=False)
        legacy=read_jsonl(args.baseline/"worlds.jsonl") if (args.baseline/"worlds.jsonl").exists() else []
        comparison=json.loads((args.output/"functional_comparison.json").read_text(encoding="utf-8"))
        comparison["legacy_counterfactual_cohort"]={"worlds":len(legacy),"reviewed":sum(bool(w.get("review")) for w in legacy),
            "edit_valid":sum(w.get("review",{}).get("edit_valid") is True for w in legacy),
            "edit_invalid":sum(w.get("review",{}).get("edit_valid") is False for w in legacy),
            "edit_unresolved":sum(w.get("review",{}).get("edit_valid") is None for w in legacy),
            "comparability":"Different fixed probes and edit contracts; no comparative validity improvement established."}
        write_json(args.output/"functional_comparison.json",comparison)
        cfg,prepared=prepare_experiments(args.output,args.experiments)
        if args.command=="demo":
            result["functional"]=import_measurements(args.output,args.experiments)
            result["validation"]=finalize_hierarchical(args.output)
            result["ui"]=str((args.output/"index.html").resolve())
        else: result["functional_queue"]={"worlds":len(prepared["worlds"]),"status":"awaiting_separate_review_roles"}
    print(json.dumps(result,ensure_ascii=True,indent=2))


if __name__=="__main__": main()
