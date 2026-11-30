"""Print live ledger progress without treating it as release acceptance."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sqlite3

import yaml


def status(run):
    db=sqlite3.connect('file:'+str((run/'a_query_ledger.sqlite3').resolve())+'?mode=ro',uri=True)
    tiers={}
    for tier in ('paragraph','document','corpus'):
        rows=db.execute('SELECT relation_json,cf_json FROM queries WHERE tier=?',(tier,)).fetchall()
        relations=[json.loads(r) for r,c in rows if r]
        cfs=[json.loads(c) for r,c in rows if c]
        tiers[tier]={'planned_pairs':len(rows),'assessed_pairs':len(relations),
                     'primary_unresolved_pairs':sum(r['status']=='unresolved' for r in relations),
                     'screened_pairs':len(cfs),'pending_pairs':sum(not r or not c for r,c in rows),
                     'counterfactual_statuses':dict(Counter(c['status'] for c in cfs))}
    events_path=run/'a_events.jsonl'
    events=[json.loads(line) for line in events_path.read_text(encoding='utf-8').splitlines() if line.strip()] if events_path.exists() else []
    return {'run':str(run.resolve()),'tiers':tiers,
            'pending_pairs':sum(t['pending_pairs'] for t in tiers.values()),
            'recent_model_failures':[e for e in events if e['event']=='A_batch_pending'][-5:],
            'note':'Live progress only. Use check_graded_release.py for deterministic release acceptance; neither check certifies semantic accuracy.'}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=Path('configs/graded.shared.yaml'))
    args=parser.parse_args();cfg=yaml.safe_load(args.config.read_text(encoding='utf-8'))
    run=(args.config.parent/cfg['run_dir']).resolve()
    print(json.dumps(status(run),indent=2))
