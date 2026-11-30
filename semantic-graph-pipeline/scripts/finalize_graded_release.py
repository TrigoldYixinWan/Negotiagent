"""Verify a completed graded ledger, publish the final UI and write its report."""
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import time
import argparse

from semgraph.graded_pipeline import GradedManager
from semgraph.artifacts import write_json
from check_graded_release import audit_release, SHARED_EXPECTATIONS


def finalize(config):
    manager=GradedManager(config)
    db=sqlite3.connect(manager.run/'a_query_ledger.sqlite3')
    pending=db.execute('SELECT COUNT(*) FROM queries WHERE relation_json IS NULL OR cf_json IS NULL').fetchone()[0]
    if pending:
        print(json.dumps({'status':'pending','pending_pairs':pending}));return 2
    manager.prepare()
    extraction=manager.load_extraction();matches=manager.load_matching(extraction)
    for doc in extraction['documents']:
        if not (manager.run/'b_function_speakers_raw'/(doc['doc_id']+'.json')).is_file():
            raise ValueError('Finalization requires existing authenticated function-speaker records')
    speakers=manager.function_speakers(extraction)
    enriched=manager.enrich_function_actors(extraction,speakers)
    manager.normalize_validation_ids(db)
    revision_path=manager.run/'revision.json'
    if revision_path.exists():
        revision=json.loads(revision_path.read_text(encoding='utf-8'))
        if revision.get('parent_run') and matches.get('base_pair_ids'):
            parent=sqlite3.connect('file:'+str(Path(revision['parent_run'])/'a_query_ledger.sqlite3')+'?mode=ro',uri=True)
            old={pid:(q,r,c) for pid,q,r,c in parent.execute('SELECT pair_id,query_json,relation_json,cf_json FROM queries')}
            current={pid:(q,r,c) for pid,q,r,c in db.execute('SELECT pair_id,query_json,relation_json,cf_json FROM queries')}
            for pid in matches['base_pair_ids']:
                if pid not in old or pid not in current or tuple(map(json.loads,old[pid]))!=tuple(map(json.loads,current[pid])):
                    raise ValueError('Additive revision changed an existing parent query or outcome')
            parent.close()
    manager.publish(db,matches,enriched,'complete_declared_candidate_set')
    acceptance=audit_release(manager.run,{**SHARED_EXPECTATIONS,'queries':len(matches['queries'])})
    write_json(manager.run/'acceptance.json',acceptance)
    if acceptance['exit_code']:
        print(json.dumps({'status':acceptance['status'],'errors':acceptance['errors'],'pending':acceptance['pending']}))
        return acceptance['exit_code']
    graph=json.loads((manager.run/'graph.json').read_text(encoding='utf-8'))
    cfs=graph['counterfactuals'];coverage=graph['coverage']
    source=coverage['source'];units=manager.h['coverage']
    propositions=sum(len(s['propositions']) for s in extraction['sentences'])
    function_count=len(graph['functions'])
    binding_coverage=coverage.get('functional_target_pairs',{})
    lexicon=json.loads((manager.run/'lexicon.json').read_text(encoding='utf-8'))
    terms=lexicon['coverage']
    events=[json.loads(s) for s in (manager.run/'a_events.jsonl').read_text(encoding='utf-8').splitlines() if s.strip()]
    start=min(e['time_unix'] for e in events if e['event']=='source_ready')
    now=time.time();minutes=(now-start)/60
    model_rows=[]
    for role in ('B','C','D'):
        stats=graph['execution']['roles'][role]
        model_rows.append(f"| {role} | {stats['model']} | {stats['reasoning_effort']} | {stats['requests']} | {stats['completed']} | {stats['failed']} | {stats['elapsed_seconds_sum']/60:.1f} |")
    tier_rows=[]
    for tier in ('paragraph','document','corpus'):
        c=coverage[tier];f=c['counterfactual']
        tier_rows.append(f"| {tier} | {c['universe']:,} | {c['matched']:,} | {c['reviewed']:,} | {c['pending']} | {c['unmatched']:,} | {f['constructed']:,} | {f['validated']:,} |")
    statuses=Counter(c['status'] for c in cfs)
    edge_types=Counter(e['relation_type'] for e in graph['semantic_edges'])
    ledger=(Path(__file__).resolve().parents[1]/'implement-stage/graded/ASSUMPTIONS.md').read_text(encoding='utf-8')
    regression_path=Path(__file__).resolve().parents[1]/'implement-stage/graded/REGRESSION_TESTS.json'
    regression=json.loads(regression_path.read_text(encoding='utf-8')) if regression_path.exists() else {'status':'not recorded'}
    stamp=datetime.fromtimestamp(now,timezone.utc).isoformat()
    report=f'''# Shared graded graph release

Completed at {stamp}. All {len(graph['queries']):,} declared candidates have a relation result and a counterfactual screening result. Deterministic acceptance: {acceptance['status']}, exit code 0. No candidate is pending.

Regression check: {json.dumps(regression,sort_keys=True)}.

Open `index.html` for the English interactive graph. Source containment, keyword/concept indexes, functional target/scope bindings, multiplex relationships, the full query ledger and literal counterfactual worlds are retained. The initial logical view is a presentation filter; topic/context links remain available.

## Source and coverage

{source['documents']} DOCX documents; {source['paragraphs']} paragraphs; {source['sentences']} sentence/fragment units ({units['complete_sentence_units']} complete-sentence units and {units['fragments']} fragments); {propositions} propositions; {function_count} functional records. Source-offset replay reports zero uncovered non-whitespace characters and zero offset errors. Sentence-boundary semantic accuracy has not been measured against human gold.

The C lexicon covers all {terms['distinct_b_terms']:,} normalized B terms: {terms['assigned_terms']:,} assigned, {terms['unresolved_terms']} explicitly unresolved. There are {len(lexicon['concepts'])} model-generated retrieval groups, plus exact-term retrieval for unresolved aliases. Cross-concept duplicate suppression retains every unique candidate.

| Tier | Pair universe | Matched | Assessed | Pending | Unexamined | Edits constructed | Validated |
|---|---:|---:|---:|---:|---:|---:|---:|
{chr(10).join(tier_rows)}

An assessed pair includes an explicit negative or unresolved result. Unexamined pairs were not retrieved; they are not established unrelated. The exported graph contains {len(graph['semantic_edges']):,} non-none semantic edges and {function_count} separately attributed functional records. Negative relation judgments remain in the pair ledger. Pair unresolved counts refer to the primary relation; claim-level counts are separate.

Direct non-self functional target coverage: {json.dumps(binding_coverage,sort_keys=True)}. The final additive revision retains all base paragraph/keyword candidates and additionally tests target-bound replies even when they share no keywords. Base query ordering and outcomes are preserved; provenance points to the verified parent ledger.

## Counterfactual outcomes

All {len(cfs):,} candidates were screened. Status counts: {json.dumps(dict(statuses),sort_keys=True)}. Literal edits: {sum(bool(c['edits']) for c in cfs):,}. Both support and refutation changes are shown only for validated comparisons. Invalid or unresolved comparisons have no numeric effect.

Each eligible candidate receives one selected fixed probe and one endpoint edit. This is not enumeration of all possible interventions, clause-level relationships or higher-order interactions. Validity is judged by models, not independent human annotation. No semantic accuracy or recall rate is established. Textual effects do not identify real-world causality, distributional OOD status, or encoder background-subtracted effects.

Counterfactual worlds contain the disclosed packet of endpoint paragraphs, declared scopes, cited premises and actor-evidence paragraphs. They are not necessarily full documents or the full corpus. Effects are conditional on those packets; relevant redundancy elsewhere may be unmeasured. B's relationship review separately receives full involved-document context.

## Execution and configuration

No model training or local GPU was used. B/C use authenticated gpt-6-sol medium; D uses low through a local JSON API facade over the authenticated Codex CLI. English prompts and typed schemas are separate modules. The corrected revision's processing envelope was {minutes:.1f} minutes, including checks and pauses; this is inference/runtime, not training time.

| Role | Model | Effort | Logged requests | Completed calls | Failed/interrupted calls | Sum of call minutes |
|---|---|---|---:|---:|---:|---:|
{chr(10).join(model_rows)}

Logged calls include authenticated provenance inherited from the superseded revision, bounded repairs and initial checks. Exact cached requests are not new calls. Call durations overlap, so their sum is not wall-clock time or cost. No credentials are stored in the release.

Run `python scripts/graded_status.py` for live ledger counts, `python scripts/run_graded.py --stage all` to resume, and `python scripts/check_graded_release.py --run runs/{manager.run.name} --expected-queries {len(matches['queries'])}` for acceptance. Change `configs/graded.shared.yaml` for execution settings and `prompts/graded/*.md` for reasoning rules. Changed reviewed source/prompt/schema/model identities require a fresh run directory. See `docs/SHARED_GRADED_WORKFLOW.md` for the decoupled stages and adjustment consequences.

## Audit and follow-ups

Two bounded same-family implementation audits found issues and undeclared decisions. The final audit verdict was gaps with two undeclared semantic decisions; these are now declared in G24/G25. Actor-context, UI-channel, negative-edge and fresh-recovery defects were corrected and regression-tested after that audit. The final release and additive functional coverage are executor-verified; they were not independently or cross-family certified. Exact audit JSON is preserved under `implement-stage/graded/`.

The superseded paragraph revision omitted actor premises in 39 contexts, including 23 previously validated comparisons. All final candidate outcomes were recomputed under the corrected actor-evidence context or reused only for identical requests. The corrected paragraph replay found no missing required context sentences. This does not estimate how many semantic judgments changed.

`quality_followups.json` records qualitative leads for agreement target precision, the function taxonomy for revised choices, and refutation-channel calibration. They remain visible research limitations rather than measured corpus error rates. Raw model scores are retained so these cases can be inspected and revised explicitly.

Semantic edge type counts: {json.dumps(dict(edge_types),sort_keys=True)}.

## Full assumption and interface record

{ledger}
'''
    (manager.run/'REPORT.md').write_text(report,encoding='utf-8')
    print(json.dumps({'status':'complete','pending_pairs':0,'queries':len(cfs),'semantic_edges':len(graph['semantic_edges']),'counterfactual_statuses':dict(statuses),'acceptance_exit_code':0,'report':str(manager.run/'REPORT.md')},indent=2))
    return 0


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=Path('configs/graded.shared.yaml'))
    raise SystemExit(finalize(parser.parse_args().config))
