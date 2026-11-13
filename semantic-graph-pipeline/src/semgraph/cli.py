"""Execution, evaluation, and adjustment CLI."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
from .artifacts import read_jsonl,write_json
from .config import load_config,resolve_prompts_dir
from .contracts import STAGE_MODELS
from .pipeline import run_pipeline,validate_prompts
from .providers import make_provider
PROJECT_ROOT=Path(__file__).resolve().parents[2]
DEFAULT_CONFIG=PROJECT_ROOT/"configs/default.yaml"

def load_environment(path):
    env=dict(os.environ)
    if path is None:return env
    for index,raw in enumerate(path.read_text(encoding="utf-8-sig").splitlines(),1):
        line=raw.strip()
        if not line or line.startswith("#"):continue
        if "=" not in line:raise ValueError(f"Invalid env-file entry at line {index}")
        key,value=line.split("=",1);key=key.strip();value=value.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*",key):raise ValueError(f"Invalid env-file key at line {index}")
        if len(value)>=2 and value[0]==value[-1] and value[0] in ("'",'"'):value=value[1:-1]
        env[key]=value
    return env

def output(value):print(json.dumps(value,ensure_ascii=False,indent=2))

def main(argv=None):
    parser=argparse.ArgumentParser(description="Frozen-model ICL semantic graph pipeline")
    sub=parser.add_subparsers(dest="command",required=True)
    for name in ("smoke","generate","demo"):
        p=sub.add_parser(name);p.add_argument("--output",type=Path,required=True)
        if name in ("generate","demo"):p.add_argument("--variants",type=int,default=2 if name=="demo" else 1)
        if name=="generate":p.add_argument("--seed",type=int,default=42)
    p=sub.add_parser("run");p.add_argument("--input",type=Path,required=True);p.add_argument("--output",type=Path,required=True)
    p.add_argument("--config",type=Path,default=DEFAULT_CONFIG);p.add_argument("--set",dest="overrides",action="append",default=[]);p.add_argument("--env-file",type=Path)
    p=sub.add_parser("evaluate");p.add_argument("--run",type=Path,required=True);p.add_argument("--gold",type=Path,required=True);p.add_argument("--output",type=Path)
    p=sub.add_parser("designs");p.add_argument("--json",action="store_true")
    p=sub.add_parser("plan-change");p.add_argument("--baseline",type=Path,required=True);p.add_argument("--config",type=Path,default=DEFAULT_CONFIG);p.add_argument("--set",dest="overrides",action="append",default=[])
    p=sub.add_parser("validate-prompts");p.add_argument("--config",type=Path,default=DEFAULT_CONFIG)
    p=sub.add_parser("check-api");p.add_argument("--config",type=Path,required=True);p.add_argument("--env-file",type=Path)
    args=parser.parse_args(argv)
    try:
        if args.command=="smoke":
            args.output.mkdir(parents=True,exist_ok=False);write_json(args.output/"spine_smoke.json",{"status":"spine_only","model_inference_executed":False})
            print(str(args.output/"spine_smoke.json"));return 0
        if args.command=="generate":
            from .synthetic import generate_dataset
            output(generate_dataset(args.output,args.seed,args.variants));return 0
        if args.command=="demo":
            from .synthetic import generate_dataset
            from .evaluation import evaluate_run
            with tempfile.TemporaryDirectory(prefix="semgraph-data-") as tmp:
                data=generate_dataset(Path(tmp),seed=load_config(DEFAULT_CONFIG).seed,variants=args.variants)
                manifest=run_pipeline(read_jsonl(Path(data["documents_path"])),DEFAULT_CONFIG,args.output)
                shutil.copyfile(data["gold_path"],args.output/"evaluation_gold.json")
                write_json(args.output/"evaluation.json",evaluate_run(args.output,args.output/"evaluation_gold.json"))
            output({"run":str(args.output.resolve()),"status":manifest["status"],"execution_mode":manifest["execution_mode"],"source_nodes":manifest["source_nodes"],
                    "effect_records":manifest["effect_records"],"graph":str((args.output/"graph.html").resolve())})
            return 0 if manifest["status"]=="complete" else 2
        if args.command=="run":
            documents=read_jsonl(args.input) if args.input.suffix.lower()==".jsonl" else [{"doc_id":args.input.stem,"text":args.input.read_text(encoding="utf-8"),"source_path":str(args.input.resolve())}]
            manifest=run_pipeline(documents,args.config,args.output,args.overrides,load_environment(args.env_file))
            output({"run":str(args.output.resolve()),"status":manifest["status"],"execution_mode":manifest["execution_mode"],"backend_calls":manifest["backend_calls"],"graph":str((args.output/"graph.html").resolve())})
            return 0 if manifest["status"]=="complete" else 2
        if args.command=="evaluate":
            from .evaluation import evaluate_run
            value=evaluate_run(args.run,args.gold)
            if args.output:
                if args.output.exists():raise FileExistsError("Evaluation output already exists; choose a new report path")
                write_json(args.output,value)
            output(value);return 0
        if args.command=="designs":
            from .tuning import describe_designs
            value=describe_designs()
            if args.json:output(value)
            else:
                for design in value["designs"]:print(f"{design['path']:<44} [{design['risk']}] {design['description']}")
            return 0
        if args.command=="plan-change":
            from .tuning import plan_change
            output(plan_change(args.baseline,args.config,args.overrides));return 0
        if args.command=="validate-prompts":
            config=load_config(args.config);output(validate_prompts(resolve_prompts_dir(args.config,config)));return 0
        if args.command=="check-api":
            config=load_config(args.config);provider=make_provider(config.models.primary,load_environment(args.env_file))
            prompt=(resolve_prompts_dir(args.config,config)/"edit_review.md").read_text(encoding="utf-8")
            prompt+="\nReturn one object matching this schema:\n"+json.dumps(STAGE_MODELS["edit_review"].model_json_schema(),ensure_ascii=True)
            value=provider.complete("edit_review",{"world_id":"connectivity_check","operation":"hide","before_text":"Recorder is Alice.","after_text":"Recorder is Alice.","edits":[],"evidence":[{"unit_id":"u1","text":"Recorder is Alice."}]},prompt)
            output({"identity":provider.identity,"result":STAGE_MODELS["edit_review"].model_validate(value).model_dump(mode="json"),"usage":getattr(provider,"last_usage",{})});return 0
    except Exception as exc:
        print(f"{type(exc).__name__}: {exc}",file=sys.stderr);return 1
    return 1


