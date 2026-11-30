"""Verify lossless split data, byte locators, indexes and compressed payloads."""
from __future__ import annotations
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import zipfile

ROOT=Path(__file__).resolve().parents[1]


def rows(path):
    with path.open(encoding='utf-8') as stream:return [json.loads(line) for line in stream if line.strip()]


def verify(bundle,archive,source):
    manifest=json.loads((bundle/'manifest.json').read_text(encoding='utf-8'))
    original=json.loads((bundle/'canonical/graph.json').read_text(encoding='utf-8'))
    assert (bundle/'canonical/graph.json').read_bytes()==(source/'graph.json').read_bytes()
    metadata=json.loads((bundle/'data/metadata.json').read_text(encoding='utf-8'))
    names=('hierarchy_nodes','hierarchy_edges','sentences','concepts','functions','pair_reviews','semantic_edges','queries')
    has_arguments = 'argument_instances' in original
    argument_entries = [
        entry for entry in manifest['files']
        if entry['path'] == 'data/argument_instances.jsonl'
    ]
    assert ('argument_instances' in manifest['counts']) == has_arguments
    assert len(argument_entries) == int(has_arguments)
    if has_arguments:
        names += ('argument_instances',)
        assert argument_entries[0]['records'] == manifest['counts']['argument_instances']
    tables={name:rows(bundle/'data'/(name+'.jsonl')) for name in names}
    for name,table in tables.items():assert len(table)==manifest['counts'][name]
    cfs=[row for tier in ('paragraph','document','corpus') for row in rows(bundle/'data/counterfactuals'/(tier+'.jsonl'))]
    by_pair={c['pair_id']:c for c in cfs};assert len(by_pair)==len(cfs)
    reconstructed={'schema_version':metadata['source_schema_version'],'metadata':metadata['metadata'],
      'hierarchy':{**metadata['hierarchy'],'nodes':tables['hierarchy_nodes'],'edges':tables['hierarchy_edges']},
      'sentences':tables['sentences'],'concepts':tables['concepts'],'relations':tables['pair_reviews'],
      'semantic_edges':tables['semantic_edges'],'functions':tables['functions'],'queries':tables['queries'],
      'counterfactuals':[by_pair[q['pair_id']] for q in tables['queries']],
      'coverage':metadata['coverage'],'execution':metadata['execution']}
    if has_arguments:
        reconstructed['argument_instances'] = tables['argument_instances']
    assert reconstructed==original,'Split representation failed complete canonical-object roundtrip'
    summaries=rows(bundle/'data/counterfactual_index.jsonl')
    assert [c['cf_id'] for c in summaries]==[c['cf_id'] for c in original['counterfactuals']]
    handles={};gated=0
    try:
      for summary in summaries:
        location=summary['record_location'];path=location['path']
        if path not in handles:handles[path]=(bundle/path).open('rb')
        stream=handles[path];stream.seek(location['byte_offset']);payload=stream.read(location['byte_length'])
        assert payload.endswith(b'\n')
        record=json.loads(payload.decode('utf-8'));assert record==by_pair[summary['pair_id']]
        assert record['cf_id']==summary['cf_id']
        for name in ('status','probe','source','target','tier'):assert summary[name]==record[name]
        assert summary['can_display_effect']==(record['status']=='validated')
        assert summary['has_literal_edit']==bool(record['edits'])
        gated+=summary['can_display_effect']
    finally:
      for stream in handles.values():stream.close()
    index=json.loads((bundle/'data/indexes.json').read_text(encoding='utf-8'))
    expected=defaultdict(list)
    for f in original['functions']:
      for sid in f['target_sentence_ids']:expected[sid].append(f['function_id'])
    assert index['function_ids_by_target']==dict(expected)
    expected=defaultdict(list)
    for f in original['functions']:
      for sid in f['scope_sentence_ids']:expected[sid].append(f['function_id'])
    assert index['function_ids_by_scope']==dict(expected)
    edge_map={e['edge_id']:e for e in original['semantic_edges']}
    for sid,ids in index['semantic_edge_ids_by_sentence'].items():
      assert all(sid in (edge_map[eid]['source'],edge_map[eid]['target']) for eid in ids)
    expected_names={bundle.name+'/manifest.json',*[bundle.name+'/'+f['path'] for f in manifest['files']]}
    with zipfile.ZipFile(archive) as package:
      assert package.testzip() is None,'Archive CRC check failed'
      assert set(package.namelist())==expected_names
      for name in package.namelist():
        relative=Path(name).relative_to(bundle.name)
        with package.open(name) as zipped,(bundle/relative).open('rb') as plain:
          while True:
            a=zipped.read(1024*1024);b=plain.read(1024*1024);assert a==b
            if not a:break
    for entry in manifest['files']:assert (bundle/entry['path']).stat().st_size==entry['bytes']
    return {'status':'passed','canonical_graph_byte_identical':True,'complete_split_roundtrip':True,
      'counterfactual_locators_verified':len(summaries),'validated_effect_summaries':gated,
      'archive_crc_and_all_member_bytes_verified':True,'archive_files':len(expected_names),
      'counterfactual_status_counts':dict(Counter(c['status'] for c in cfs)),
      'counts':manifest['counts'],'scope':'Export/data consistency only; original semantic judgments unchanged'}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle',type=Path,default=ROOT/'exports/shared_negotiation_graph_v3')
    parser.add_argument('--archive',type=Path,default=ROOT/'exports/shared_negotiation_graph_v3.zip')
    parser.add_argument('--source',type=Path,default=ROOT/'runs/shared_graded_release_v3')
    parser.add_argument('--report',type=Path,default=ROOT/'exports/shared_negotiation_graph_v3.verification.json')
    args=parser.parse_args();result=verify(args.bundle,args.archive,args.source)
    args.report.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(result,indent=2))
