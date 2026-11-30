"""Export the completed graph without changing the release or rerunning models."""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
from datetime import datetime
import json
from pathlib import Path
import shutil
import unicodedata
import zipfile
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def key(text):
    return ' '.join(unicodedata.normalize('NFKC', text).casefold().split())


def make_bundle(source: Path, output: Path, archive: Path):
    graph = json.loads((source / 'graph.json').read_text(encoding='utf-8'))
    acceptance = json.loads((source / 'acceptance.json').read_text(encoding='utf-8'))
    if acceptance['exit_code'] != 0 or any(graph['coverage'][t]['pending'] for t in ('paragraph','document','corpus')):
        raise ValueError('Only an accepted completed release can be packaged')
    output.mkdir(parents=True, exist_ok=True)
    work = ROOT / 'exports/graph_bundle_work'
    files = []

    def register(relative, role, count=None):
        record = {'path': relative, 'role': role, 'bytes': (output/relative).stat().st_size}
        if count is not None: record['records'] = count
        files.append(record)

    def copy(src, relative, role):
        target = output/relative; target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, target); register(relative, role)

    def write_json(relative, value, role):
        dump(output/relative, value); register(relative, role)

    def write_rows(relative, rows, role):
        path = output/relative; path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('wb') as stream:
            for row in rows:
                stream.write((json.dumps(row, ensure_ascii=False, separators=(',',':'))+'\n').encode('utf-8'))
        register(relative, role, len(rows))

    copy(source/'graph.json','canonical/graph.json','Byte-identical original graded-1 graph')
    copy(source/'index.html','viewer/index.html','Standalone reference UI with embedded original graph')
    for name in ('coverage.json','acceptance.json','execution_summary.json','quality_followups.json','lexicon.json'):
        copy(source/name,'provenance/'+name,'Original release record')
    copy(source/'REPORT.md','provenance/ORIGINAL_RELEASE_REPORT.md','Original report; historical local paths are descriptive only')
    for path in sorted((source/'prompts').glob('*.md')):
        copy(path,'provenance/prompts/'+path.name,'Exact maintained English inference prompt')
    for name in ('REGRESSION_TESTS.json','UI_PERFORMANCE.json','SILENT_ASSUMPTION_SWEEP.round1.json','SILENT_ASSUMPTION_SWEEP.round2.json'):
        copy(ROOT/'implement-stage/graded'/name,'provenance/'+name,'Recorded check or bounded audit')
    write_json('provenance/lineage.json',{
        'release_id':'shared_graded_release_v3',
        'input_archive_name':'Shared-20261116T064516Z-1-001.zip',
        'parent_release_id':'shared_graded_release_v2',
        'base_pairs':10945,'explicit_functional_additions':31,
        'context_protocol':'functional-actor-evidence-v2',
        'parent_outcomes_preserved':True,
        'runtime_paths_required':False,
    },'Portable lineage summary')

    collections = {
        'hierarchy_nodes':graph['hierarchy']['nodes'], 'hierarchy_edges':graph['hierarchy']['edges'],
        'sentences':graph['sentences'], 'concepts':graph['concepts'],
        'functions':graph['functions'], 'pair_reviews':graph['relations'],
        'semantic_edges':graph['semantic_edges'], 'queries':graph['queries'],
    }
    if 'argument_instances' in graph:
        if not isinstance(graph['argument_instances'], list):
            raise ValueError('argument_instances must be an array')
        collections['argument_instances'] = graph['argument_instances']
    for name, rows in collections.items(): write_rows('data/'+name+'.jsonl',rows,'Lossless split canonical collection')
    write_json('data/metadata.json',{
        'source_schema_version':graph['schema_version'],'metadata':graph['metadata'],
        'hierarchy':{k:v for k,v in graph['hierarchy'].items() if k not in ('nodes','edges')},
        'coverage':graph['coverage'],'execution':graph['execution'],
    },'Canonical non-collection fields; needed to reconstruct the original object')

    cf_summaries = []
    summary_keys = ('cf_id','pair_id','source','target','tier','status','probe','opposing_target','edit_axis',
                    'edit_valid','binding_ok','scope_ok','original_support','original_refutation',
                    'edited_support','edited_refutation','raw_support_change','raw_refutation_change',
                    'rationale','source_sentence_ids')
    for tier in ('paragraph','document','corpus'):
        relative = 'data/counterfactuals/'+tier+'.jsonl'
        path=output/relative; path.parent.mkdir(parents=True,exist_ok=True); count=0
        with path.open('wb') as stream:
            for record in graph['counterfactuals']:
                if record['tier'] != tier: continue
                encoded=(json.dumps(record,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf-8')
                location={'path':relative,'byte_offset':stream.tell(),'byte_length':len(encoded)}
                stream.write(encoded);count+=1
                summary={k:record.get(k) for k in summary_keys}
                summary['has_literal_edit']=bool(record['edits'])
                summary['record_location']=location
                summary['can_display_effect']=(record['status']=='validated' and all(record.get(k) is True for k in ('edit_valid','binding_ok','scope_ok'))
                    and all(type(record.get(k)) is int and record[k] in (0,1) for k in ('original_support','original_refutation','edited_support','edited_refutation')))
                cf_summaries.append(summary)
        register(relative,'Lossless full canonical counterfactual records, partitioned by tier',count)
    by_cf={c['cf_id']:c for c in cf_summaries}
    cf_summaries=[by_cf[c['cf_id']] for c in graph['counterfactuals']]
    write_rows('data/counterfactual_index.jsonl',cf_summaries,'Derived lightweight summary; full originals remain in tier partitions')

    indexes={name:defaultdict(list) for name in ('children_by_parent','sentence_ids_by_document','sentence_ids_by_paragraph',
        'semantic_edge_ids_by_sentence','function_ids_by_source','function_ids_by_target','function_ids_by_scope',
        'query_ids_by_sentence','cf_ids_by_sentence','sentence_ids_by_concept','concept_ids_by_sentence','concept_ids_by_normalized_term')}
    for node in graph['hierarchy']['nodes']:
        if node.get('parent_id') is not None:indexes['children_by_parent'][node['parent_id']].append(node['id'])
    term_concepts=defaultdict(set)
    for concept in graph['concepts']:
        for term in concept['terms']:term_concepts[key(term)].add(concept['concept_id'])
    for term,concepts in sorted(term_concepts.items()):indexes['concept_ids_by_normalized_term'][term]=sorted(concepts)
    for sentence in graph['sentences']:
        sid=sentence['id'];indexes['sentence_ids_by_document'][sentence['doc_id']].append(sid)
        indexes['sentence_ids_by_paragraph'][sentence['parent_id']].append(sid)
        concepts=sorted({cid for word in sentence['keywords'] for cid in term_concepts[key(word['term'])]})
        indexes['concept_ids_by_sentence'][sid]=concepts
        for cid in concepts:indexes['sentence_ids_by_concept'][cid].append(sid)
    for edge in graph['semantic_edges']:
        for sid in dict.fromkeys((edge['source'],edge['target'])):indexes['semantic_edge_ids_by_sentence'][sid].append(edge['edge_id'])
    for function in graph['functions']:
        fid=function['function_id'];indexes['function_ids_by_source'][function['source_sentence_id']].append(fid)
        for sid in function['target_sentence_ids']:indexes['function_ids_by_target'][sid].append(fid)
        for sid in function['scope_sentence_ids']:indexes['function_ids_by_scope'][sid].append(fid)
    for query in graph['queries']:
        for sid in dict.fromkeys((query['source'],query['target'])):indexes['query_ids_by_sentence'][sid].append(query['query_id'])
    for cf in graph['counterfactuals']:
        for sid in dict.fromkeys((cf['source'],cf['target'])):indexes['cf_ids_by_sentence'][sid].append(cf['cf_id'])
    write_json('data/indexes.json',dict(indexes),'Derived retrieval/adjacency indexes; scopes and targets remain distinct')

    for name in ('graph_adapter.mjs','read_counterfactual.py','verify_adapter.mjs'):
        copy(work/name,'reference/'+name,'Dependency-free integration example')
    for name in ('DATA_VERIFICATION.json','JS_INTEROP_VERIFICATION.json','EXPORT_REVIEW.md'):
        if (work/name).exists():copy(work/name,'provenance/'+name,'Export-specific verification record')
    copy(work/'INTEGRATION_REPORT.md','INTEGRATION_REPORT.md','Detailed English handoff specification')
    copy(work/'README.md','README.md','Package quick start')
    manifest={
        'bundle_schema_version':'semgraph-ui-bundle-1','graph_id':'shared-negotiation-v3',
        'release_id':'shared_graded_release_v3','source_schema_version':graph['schema_version'],
        'created_at':datetime.now(ZoneInfo('America/New_York')).isoformat(),
        'timezone':'America/New_York','language':'en','encoding':'UTF-8',
        'offset_unit':'unicode_code_point','offset_interval':'[start,end)',
        'canonical_graph':'canonical/graph.json','metadata':'data/metadata.json','indexes':'data/indexes.json',
        'counterfactual_summary':'data/counterfactual_index.jsonl','viewer':'viewer/index.html','report':'INTEGRATION_REPORT.md',
        'counts':{name:len(rows) for name,rows in collections.items()},
        'counterfactual_count':len(graph['counterfactuals']),
        'counterfactual_status_counts':dict(Counter(c['status'] for c in graph['counterfactuals'])),
        'files':files,
        'notes':['Canonical data and split collections are alternative representations, not additional observations.',
                 'Counterfactual byte locations address extracted UTF-8 JSONL files, not ZIP or gzip byte positions.',
                 'Source archive paths and historical machine paths are provenance, not required runtime links.',
                 'All semantic model outputs are unchanged; summary/index fields are deterministic export conveniences.'],
    }
    dump(output/'manifest.json',manifest)
    archive.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as package:
        for relative in ['manifest.json',*[f['path'] for f in files]]:
            package.write(output/relative,arcname=output.name+'/'+relative)
    return manifest


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=ROOT/'runs/shared_graded_release_v3')
    parser.add_argument('--output',type=Path,default=ROOT/'exports/shared_negotiation_graph_v3')
    parser.add_argument('--archive',type=Path,default=ROOT/'exports/shared_negotiation_graph_v3.zip')
    args=parser.parse_args();manifest=make_bundle(args.source,args.output,args.archive)
    print(json.dumps({'archive':str(args.archive.resolve()),'archive_bytes':args.archive.stat().st_size,'files':len(manifest['files'])+1,'counts':manifest['counts']},indent=2))
