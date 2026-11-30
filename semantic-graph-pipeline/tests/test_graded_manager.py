import json

from semgraph.graded_pipeline import GradedManager


def test_resume_persists_global_validation_join_id_and_keeps_model_alias(tmp_path):
    manager=GradedManager.__new__(GradedManager);manager.run=tmp_path
    matches={'queries':[{'pair_id':'global_pair','tier':'paragraph'}]}
    db=manager.register(matches)
    cf={'pair_id':'global_pair','validation':{'pair_id':'P0001','edit_valid':True}}
    db.execute('UPDATE queries SET cf_json=?',(json.dumps(cf),));db.commit();db.close()
    db=manager.register(matches)
    saved=json.loads(db.execute('SELECT cf_json FROM queries').fetchone()[0])
    assert saved['validation']=={'pair_id':'global_pair','batch_pair_id':'P0001','edit_valid':True}
    assert manager.normalize_validation_ids(db)==0
