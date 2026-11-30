"""Independent CLI; maintains old semgraph run/API semantics unchanged."""
import argparse
import json
from pathlib import Path
from semgraph.hierarchical_pipeline import prepare_hierarchical,advance_hierarchical,finalize_hierarchical,refine_hierarchical


def main():
    parser = argparse.ArgumentParser(description="Sentence-preserving counterfactual corpus graph")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--zip",type=Path,required=True); p.add_argument("--config",type=Path,default=Path("configs/hierarchy.yaml"));p.add_argument("--output",type=Path,required=True)
    p=sub.add_parser("refine")
    p.add_argument("--baseline",type=Path,required=True);p.add_argument("--zip",type=Path,required=True)
    p.add_argument("--config",type=Path,default=Path("configs/hierarchy.yaml"));p.add_argument("--output",type=Path,required=True)
    p = sub.add_parser("advance")
    p.add_argument("--baseline",type=Path,required=True);p.add_argument("--output",type=Path,required=True)
    p.add_argument("--reviews",type=Path,nargs="+",required=True);p.add_argument("--state",type=Path);p.add_argument("--config",type=Path)
    p.add_argument("--next-batch",type=int);p.add_argument("--replan",action="store_true")
    p = sub.add_parser("measure-queue")
    p.add_argument("--legacy-run",type=Path,required=True);p.add_argument("--run",type=Path,required=True);p.add_argument("--contracts",type=Path,default=Path("examples/fwb_measurement_contracts.json"))
    p = sub.add_parser("finalize")
    p.add_argument("--run",type=Path,required=True);p.add_argument("--worlds",type=Path);p.add_argument("--reviews",type=Path,nargs="+",default=[])
    p = sub.add_parser("query")
    p.add_argument("--run",type=Path,required=True);p.add_argument("--query",required=True);p.add_argument("--hops",type=int);p.add_argument("--limit",type=int)
    p.add_argument("--annotations",action="store_true")
    p = sub.add_parser("plan-change")
    p.add_argument("--baseline",type=Path,required=True);p.add_argument("--config",type=Path,required=True)
    p = sub.add_parser("review-api")
    p.add_argument("--tasks",type=Path,required=True);p.add_argument("--output",type=Path,required=True)
    p.add_argument("--kind",choices=["relations","measurement","edit"],required=True);p.add_argument("--prompt",type=Path,required=True)
    p.add_argument("--model-config",type=Path,required=True);p.add_argument("--env-file",type=Path);p.add_argument("--max-calls",type=int,default=12)
    p.add_argument("--validity-reviews",type=Path)
    args = parser.parse_args()
    if args.command == "prepare": result=prepare_hierarchical(args.zip,args.config,args.output)
    elif args.command=="refine":result=refine_hierarchical(args.baseline,args.zip,args.config,args.output)
    elif args.command == "advance": result=advance_hierarchical(args.baseline,args.output,args.reviews,args.state,args.config,args.next_batch,args.replan)
    elif args.command == "finalize": result=finalize_hierarchical(args.run,args.worlds,args.reviews)
    elif args.command == "measure-queue":
        from semgraph.hierarchical_measurement import prepare_measurement_tasks
        h=json.loads((args.run/"hierarchy.json").read_text(encoding="utf-8"))
        rows=prepare_measurement_tasks(args.legacy_run,args.run,args.contracts,h);result={"measurement_tasks":len(rows)}
    elif args.command == "query":
        from semgraph.hierarchical_tools import query_graph
        result=query_graph(args.run,args.query,args.hops,args.limit,args.annotations)
    elif args.command == "plan-change":
        from semgraph.hierarchical_tools import change_plan
        result=change_plan(args.baseline,args.config)
    else:
        from semgraph.hierarchical_tools import review_external
        from semgraph.cli import load_environment
        result=review_external(args.tasks,args.output,args.prompt,args.model_config,load_environment(args.env_file),args.kind,args.max_calls,args.validity_reviews)
    print(json.dumps(result, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
