"""Matched pair-budget STRUCTURAL comparisons; never infer semantic superiority."""
import argparse
from collections import Counter
import json
from pathlib import Path
from semgraph.hierarchical_config import HierarchicalConfig
from semgraph.hierarchical_pipeline import make_explorer
from semgraph.artifacts import write_json


def main():
    p=argparse.ArgumentParser();p.add_argument("--run",type=Path,required=True);p.add_argument("--output",type=Path,required=True);p.add_argument("--budget",type=int,default=36)
    args=p.parse_args()
    if args.output.exists(): raise FileExistsError("Use a new report path")
    topics=json.loads((args.run/"topics.json").read_text(encoding="utf-8"))
    cfg=HierarchicalConfig.model_validate(json.loads((args.run/"config.json").read_text(encoding="utf-8")))
    rows=[]
    for policy in ("random","static","bandit"):
        # No pending cap in a no-review structural comparison; all policies use same setting.
        local=cfg.model_copy(deep=True);local.exploration.max_pending_per_scope=None
        ex=make_explorer(topics["sentences"],local);selected=ex.select(args.budget,policy=policy)
        ids={sid for r in selected for sid in r["members"]};lookup=ex.space.sentences
        rows.append({"policy":policy,"selected_pairs":len(selected),"document_coverage":len({lookup[s]["doc_id"] for s in ids}),
                     "paragraph_coverage":len({lookup[s]["parent_id"] for s in ids}),"sentence_coverage":len(ids),
                     "scope_counts":dict(Counter(r["scope"] for r in selected)),"observed_rewards":len(ex.feedback)})
    result={"kind":"matched_budget_structural_no_semantic_quality_estimator","budget_pairs":args.budget,"rows":rows,
            "limitations":["No semantic labels acquired for these baseline selections.","Bandit has no reward feedback in this structural control.","No policy superiority or off-policy estimate established."]}
    write_json(args.output,result);print(json.dumps(result,ensure_ascii=True))


if __name__=="__main__": main()
