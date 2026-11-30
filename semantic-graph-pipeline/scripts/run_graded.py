"""Run the user-requested complete graded candidate workflow with live models."""
import argparse
import json
import sys
from pathlib import Path
from semgraph.graded_pipeline import run_graded

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--config",type=Path,default=Path("configs/graded.shared.yaml"))
    p.add_argument("--stage",choices=["extract","match","review","all","prime-paragraphs"],default="all")
    args=p.parse_args()
    result=run_graded(args.config,args.stage)
    print(json.dumps(result,ensure_ascii=True,indent=2))
    if result.get('pending',0):sys.exit(2)
