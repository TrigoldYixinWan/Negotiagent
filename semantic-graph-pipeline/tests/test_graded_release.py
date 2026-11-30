"""Acceptance checker fixtures test artifact contracts, not language accuracy."""
from copy import deepcopy
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest

from scripts.check_graded_release import audit_release, _render
from semgraph.hierarchy import build_hierarchy
from semgraph.graded_ui import render_graded_ui


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")


def fixture_run(tmp_path, *, complete=True, constructed=False, actor_context=False, same_document_pair=False):
    run=tmp_path/"release";run.mkdir()
    (run/"prompts").mkdir();(run/"prompts/agent_b.md").write_text("Read source text as evidence. Return exact source spans.\n",encoding="utf-8")
    documents=[
        {"doc_id":"d1","filename":"Offer.docx","paragraphs":[{"paragraph_id":"p1","text":"Offer O1 requires clearance. We accept O1."}]},
        {"doc_id":"d2","filename":"Status.docx","paragraphs":[{"paragraph_id":"p1","text":"The following speaker is Guard K." if actor_context else "Clearance is pending."}]}]
    if same_document_pair:
        documents[0]["paragraphs"].append({**documents[1]["paragraphs"][0],"paragraph_id":"p2"})
        documents.pop()
    h=build_hierarchy(documents)
    ss=[n for n in h["nodes"] if n["type"]=="sentence"];a,b,c=ss
    pairs=[{"pair_id":"p1","source":a["id"],"target":b["id"],"tier":"paragraph"},
           {"pair_id":"p2","source":a["id"],"target":c["id"],"tier":"document" if same_document_pair else "corpus"}]
    queries=[{**p,"query_id":"q"+str(i),"matched_concepts":[] if p["tier"]=="paragraph" else ["clearance"],
              "a_plan_sequence":i,"status":"reviewed" if complete else "pending","question_template":"Assess this fixture pair."} for i,p in enumerate(pairs,1)]
    relations=[];cfs=[]
    if complete:
        for pair in pairs:
            relation={**pair,"relation_type":"agreement" if pair["tier"]=="paragraph" else "topic_association",
                      "direction":"target_to_source","assertor":"Fixture source","scope_sentence_ids":[pair["source"],pair["target"]],
                      "evidence":[{"sentence_id":pair["source"],"start":0,"end":len(a["text"])}],"rationale":"Explicit structural fixture.",
                      "status":"reviewed","resolution_status":"resolved","model":"gpt-6-sol","reasoning_effort":"medium","additional_relations":[]}
            relations.append(relation)
            cfs.append({**pair,"cf_id":"cf:"+pair["pair_id"],"status":"not_applicable","edits":[],"original_text":"","edited_text":"",
                        "source_sentence_ids":[s["id"] for s in ss] if actor_context else [],
                        "edit_valid":None,"original_support":None,"original_refutation":None,"edited_support":None,"edited_refutation":None,
                        "raw_support_change":None,"raw_refutation_change":None,"rationale":"No constructed comparison in this structural fixture."})
    if complete and constructed:
        context=[a,b,c] if actor_context else [a,b];docs={"d1":"Offer.docx","d2":"Status.docx"};old="accept";new="understand"
        modified=[{**s,"text":s["text"].replace(old,new,1)} if s["id"]==b["id"] else s for s in context]
        cfs[0].update(status="validated",probe="Does the response accept O1?",opposing_target="The response rejects O1.",
                      original_text=_render(context,docs),edited_text=_render(modified,docs),source_sentence_ids=[s["id"] for s in context],
                      edits=[{"sentence_id":b["id"],"old_text":old,"new_text":new,"start":b["text"].index(old),"operation":"replace"}],
                      original_sentences=[{"sentence_id":s["id"],"text":s["text"]} for s in context],
                      current_sentences=[{"sentence_id":s["id"],"text":s["text"]} for s in modified],
                      edit_valid=True,binding_ok=True,scope_ok=True,original_support=1,original_refutation=0,edited_support=0,edited_refutation=0,
                      raw_support_change=-1,raw_refutation_change=0,preserved_conditions=[],
                      validation={"pair_id":"p1","batch_pair_id":"local:1","edit_valid":True})
    edges=[]
    for relation in relations:
        common={k:relation[k] for k in ("pair_id","source","target","tier","model","reasoning_effort")}
        for i,edge in enumerate([relation,*relation.get("additional_relations",[])]):
            edges.append({**common,**{k:v for k,v in edge.items() if k!="additional_relations"},"edge_id":relation["pair_id"]+":"+str(i),"primary":i==0})
    functions=[{"function_id":"f1","source_sentence_id":a["id"],"source_quote":"requires clearance","function_type":"requirement",
                "target_sentence_ids":[a["id"]],"scope_sentence_ids":[a["id"]],"condition_quotes":[],"status":"resolved"}]
    if actor_context:
        functions[0].update(speaker="Guard K.",speaker_evidence=[{"sentence_id":c["id"],"start":0,"end":len(c["text"])}])
    coverage={"source":{"documents":len(documents),"paragraphs":2,"sentences":3}}
    universes={"paragraph":1,"document":2 if same_document_pair else 0,"corpus":0 if same_document_pair else 2}
    for tier in universes:
        qq=[q for q in queries if q["tier"]==tier];rr=[r for r in relations if r["tier"]==tier];cc=[c for c in cfs if c["tier"]==tier]
        coverage[tier]={"universe":universes[tier],"matched":len(qq),"planned":len(qq),"reviewed":len(rr),"pending":len(qq)-len(rr),
                        "unmatched":universes[tier]-len(qq),"unresolved":0,"unresolved_any_claim":0,"unresolved_claims":0,
                        "counterfactual":{"planned":len(qq),"screened":len(cc),"constructed":sum(bool(c["edits"]) for c in cc),
                        "validated":sum(c["status"]=="validated" for c in cc),"not_applicable":sum(c["status"]=="not_applicable" for c in cc),
                        "unresolved":0,"pending":len(qq)-len(cc)}}
    coverage["counterfactual"]={"planned":2,"screened":len(cfs),"constructed":int(complete and constructed),"valid":int(complete and constructed),
                                "unresolved":0,"not_applicable":len(cfs)-int(complete and constructed),"pending":2-len(cfs)}
    graph={"schema_version":"graded-1","metadata":{"title":"Fixture graded graph","execution_status":"complete_declared_candidate_set" if complete else "reviewing",
        "model_roles":{"A":{"model":"current main chat"},"B":{"model":"gpt-6-sol","reasoning_effort":"medium"},
                       "C":{"model":"gpt-6-sol","reasoning_effort":"medium"},"D":{"model":"gpt-6-sol","reasoning_effort":"low"}}},
        "hierarchy":h,"sentences":ss,"relations":relations,"semantic_edges":edges,"functions":functions,"queries":queries,"counterfactuals":cfs,"coverage":coverage}
    write_json(run/"hierarchy.json",h);write_json(run/"matching.json",{"pairs":pairs})
    write_json(run/"extraction.json",{"sentences":[{"sentence_id":s["id"]} for s in ss]})
    persist(run,graph)
    expected={"documents":len(documents),"paragraphs":2,"sentences":3,"paragraph_pairs":1,"queries":2}
    return run,graph,expected


def persist(run,graph):
    write_json(run/"graph.json",graph);(run/"index.html").write_text(render_graded_ui(graph),encoding="utf-8")
    db=sqlite3.connect(run/"a_query_ledger.sqlite3")
    try:
        db.execute("CREATE TABLE IF NOT EXISTS queries(pair_id TEXT PRIMARY KEY,sequence INTEGER,tier TEXT,query_json TEXT,relation_json TEXT,cf_json TEXT,status TEXT)")
        db.execute("DELETE FROM queries")
        relations={r["pair_id"]:r for r in graph["relations"]};cfs={c["pair_id"]:c for c in graph["counterfactuals"]}
        for q in graph["queries"]:
            pid=q["pair_id"];base={**q,"status":"awaiting_relation"}
            db.execute("INSERT INTO queries VALUES(?,?,?,?,?,?,?)",(pid,q["a_plan_sequence"],q["tier"],json.dumps(base),
                       json.dumps(relations[pid]) if pid in relations else None,json.dumps(cfs[pid]) if pid in cfs else None,
                       "reviewed" if pid in relations else "pending"))
        db.commit()
    finally:db.close()


def add_functional_candidate_proof(run,graph):
    """Treat the second fixture pair as an append-only source-bound addition."""
    query=graph["queries"][1]
    a,b,c=graph["sentences"]
    function={"function_id":"f2","source_sentence_id":c["id"],"source_quote":c["text"],
              "function_type":"condition","target_sentence_ids":[a["id"]],"scope_sentence_ids":[a["id"],c["id"]],
              "condition_quotes":[],"status":"resolved"}
    graph["functions"].append(function)
    evidence={k:function[k] for k in ("function_id","source_quote","function_type","source_sentence_id","scope_sentence_ids")}
    evidence["target_sentence_id"]=a["id"]
    query.update(matching_basis="explicit_function_binding",functional_evidence=[evidence],matched_concepts=[])
    matching=json.loads((run/"matching.json").read_text(encoding="utf-8"))
    base=[deepcopy(matching["pairs"][0])]
    matching["base_pair_ids"]=[base[0]["pair_id"]]
    matching["pairs"][1].update(matching_basis=query["matching_basis"],functional_evidence=deepcopy(query["functional_evidence"]))
    write_json(run/"matching.json",matching)
    base_path=run.parent/"base-matching.json";write_json(base_path,{"pairs":base})
    write_json(run/"revision.json",{"parent_run":"fixture-base","base_matching_path":str(base_path)})
    for tier in ("paragraph","document","corpus"):
        qq=[q for q in graph["queries"] if q["tier"]==tier]
        additions=sum(q.get("matching_basis")=="explicit_function_binding" for q in qq)
        graph["coverage"][tier].update(keyword_candidates=len(qq)-additions,functional_binding_additions=additions)
    graph["coverage"]["functional_target_pairs"]={"total":1,"planned":1,"screened":int(bool(graph["counterfactuals"])),"pending":int(not graph["counterfactuals"]),"not_planned":0}
    persist(run,graph)
    return matching


def test_complete_declared_candidate_set_passes_without_writing(tmp_path):
    run,g,expected=fixture_run(tmp_path,constructed=True)
    before={str(p.relative_to(run)):p.read_bytes() for p in run.rglob('*') if p.is_file()}
    result=audit_release(run,expected)
    assert result["exit_code"]==0,result["errors"]
    assert result["status"]=="complete_declared_candidate_set"
    assert result["counts"]["pair_judgments"]==2 and result["counts"]["semantic_edges"]==2
    assert before=={str(p.relative_to(run)):p.read_bytes() for p in run.rglob('*') if p.is_file()}


def test_initial_paragraph_pass_never_completes_pending_ledger(tmp_path):
    run,g,expected=fixture_run(tmp_path,complete=False)
    (run/"b_paragraph_primed.jsonl").write_text(json.dumps({"pair_id":"p1","status":"resolved"})+"\n",encoding="utf-8")
    result=audit_release(run,expected)
    assert result["exit_code"]==2 and not result["errors"]
    assert result["counts"]["pair_judgments"]==0 and result["counts"]["ledger_pending"]==2
    assert result["counts"]["initial_pass_rows_not_counted"]==1


def test_source_bound_addition_can_reverse_pair_orientation_and_have_no_keyword(tmp_path):
    run,g,expected=fixture_run(tmp_path,same_document_pair=True)
    add_functional_candidate_proof(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==0,result["errors"]
    assert result["checks"]["query_function_binding_evidence"]
    assert result["checks"]["functional_additions_external_base_unchanged"]
    assert result["checks"]["functional_target_pairs_all_planned"] and result["checks"]["functional_target_pairs_all_screened"]
    assert result["counts"]["base_candidates"]==result["counts"]["functional_binding_additions"]==1


@pytest.mark.parametrize("extended",[False,True])
def test_unplanned_function_target_is_reported_for_base_policy_and_rejected_for_extension(tmp_path,extended):
    run,g,expected=fixture_run(tmp_path,same_document_pair=True)
    if extended:add_functional_candidate_proof(run,g)
    a,b,c=g["sentences"]
    g["functions"].append({"function_id":"f-missing-target","source_sentence_id":c["id"],"source_quote":c["text"],
        "function_type":"condition","target_sentence_ids":[b["id"]],"scope_sentence_ids":[b["id"],c["id"]],"condition_quotes":[],"status":"resolved"})
    g["coverage"]["functional_target_pairs"]={"total":2 if extended else 1,"planned":int(extended),
        "screened":int(extended),"pending":0,"not_planned":1}
    persist(run,g)
    result=audit_release(run,expected)
    assert result["counts"]["functional_target_pairs"]["not_planned"]==1
    if extended:
        assert result["exit_code"]==1 and not result["checks"]["functional_target_pairs_all_planned"]
    else:
        assert result["exit_code"]==0,result["errors"]
        assert "functional_target_pairs_all_planned" not in result["checks"]


def test_planned_function_binding_waits_for_counterfactual_screening(tmp_path):
    run,g,expected=fixture_run(tmp_path,same_document_pair=True)
    add_functional_candidate_proof(run,g)
    g["counterfactuals"].pop()
    g["metadata"]["execution_status"]="reviewing"
    g["coverage"]["document"]["counterfactual"].update(screened=0,not_applicable=0,pending=1)
    g["coverage"]["counterfactual"].update(screened=1,not_applicable=1,pending=1)
    g["coverage"]["functional_target_pairs"].update(screened=0,pending=1)
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==2 and not result["errors"]
    assert result["counts"]["functional_target_pairs"]["pending"]==1
    assert "functional_target_pairs_all_screened" not in result["checks"]


@pytest.mark.parametrize("defect",["unknown_function","scope_only","wrong_scope","missing_proof","changed_base","reordered_queries","wrong_basis_count"])
def test_functional_addition_requires_source_binding_and_unchanged_ordered_base(tmp_path,defect):
    run,g,expected=fixture_run(tmp_path,same_document_pair=True)
    matching=add_functional_candidate_proof(run,g)
    if defect=="unknown_function":g["queries"][1]["functional_evidence"][0]["function_id"]="missing"
    elif defect=="scope_only":g["functions"][1]["target_sentence_ids"]=[]
    elif defect=="wrong_scope":g["queries"][1]["functional_evidence"][0]["scope_sentence_ids"]=[g["queries"][1]["source"]]
    elif defect=="missing_proof":g["queries"][1]["functional_evidence"]=[]
    elif defect=="changed_base":
        matching["pairs"][0]["question_template"]="A replacement base question."
        write_json(run/"matching.json",matching)
    elif defect=="reordered_queries":g["queries"].reverse()
    else:g["coverage"]["document"]["functional_binding_additions"]=0
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1 and result["errors"]


@pytest.mark.parametrize("defect",["missing_sentence","missing_paragraph_pair","duplicate_edge","missing_function_target","wrong_coverage","wrong_cf_tier_coverage"])
def test_artifact_inconsistencies_fail_final_acceptance(tmp_path,defect):
    run,g,expected=fixture_run(tmp_path)
    if defect=="missing_sentence":g["sentences"].pop()
    elif defect=="missing_paragraph_pair":g["queries"][0]["tier"]="document"
    elif defect=="duplicate_edge":g["semantic_edges"].append(deepcopy(g["semantic_edges"][0]))
    elif defect=="missing_function_target":g["functions"][0]["target_sentence_ids"]=["missing"]
    elif defect=="wrong_coverage":g["coverage"]["corpus"]["reviewed"]=0
    else:g["coverage"]["paragraph"]["counterfactual"]["not_applicable"]=0
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1 and result["errors"]


@pytest.mark.parametrize("defect",["wrong_start","wrong_edit_text","wrong_original","unknown_effect","missing_validation"])
def test_literal_edits_and_effect_contracts_are_checked(tmp_path,defect):
    run,g,expected=fixture_run(tmp_path,constructed=True);c=g["counterfactuals"][0]
    if defect=="wrong_start":c["edits"][0]["start"]+=1
    elif defect=="wrong_edit_text":c["edited_text"]+=" Invented extra evidence."
    elif defect=="wrong_original":c["original_text"]=""
    elif defect=="unknown_effect":c.update(status="unresolved",edited_refutation=None)
    else:c["scope_ok"]=None
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1 and result["errors"]


def test_unknown_counterfactual_can_keep_partial_scores_without_numeric_effect(tmp_path):
    run,g,expected=fixture_run(tmp_path,constructed=True);c=g["counterfactuals"][0]
    c.update(status="unresolved",edited_refutation=None,raw_support_change=None,raw_refutation_change=None)
    g["coverage"]["paragraph"]["counterfactual"].update(validated=0,unresolved=1)
    g["coverage"]["counterfactual"].update(valid=0,unresolved=1)
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==0,result["errors"]


def test_pending_ledger_and_published_graph_lag_return_two(tmp_path):
    run,g,expected=fixture_run(tmp_path,complete=False)
    db=sqlite3.connect(run/"a_query_ledger.sqlite3")
    try:
        db.execute("UPDATE queries SET relation_json=? WHERE pair_id='p1'",(json.dumps({"pair_id":"p1","status":"reviewed"}),));db.commit()
    finally:db.close()
    result=audit_release(run,expected)
    assert result["exit_code"]==2
    assert any("snapshots differ" in p for p in result["pending"])


def test_none_pair_judgment_stays_in_ledger_without_exported_semantic_edge(tmp_path):
    run,g,expected=fixture_run(tmp_path)
    g["relations"][0].update(relation_type="none",direction="none")
    g["semantic_edges"]=[e for e in g["semantic_edges"] if e["pair_id"]!="p1"]
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==0,result["errors"]
    assert result["counts"]["pair_judgments"]==2 and result["counts"]["semantic_edges"]==1
    g["semantic_edges"].append({**g["relations"][0],"edge_id":"p1:0","primary":True})
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1
    assert not result["checks"]["multiplex_edges_equal_pair_expansion"]


def test_secondary_unresolved_claim_has_its_own_coverage_counts(tmp_path):
    run,g,expected=fixture_run(tmp_path)
    primary=g["relations"][0]
    secondary={"relation_type":"condition","direction":"source_to_target","status":"unresolved",
               "scope_sentence_ids":[primary["source"],primary["target"]],"evidence":[],"rationale":"Scope is unresolved."}
    primary["additional_relations"]=[secondary]
    common={k:primary[k] for k in ("pair_id","source","target","tier","model","reasoning_effort")}
    g["semantic_edges"].insert(1,{**common,**secondary,"edge_id":"p1:1","primary":False})
    g["coverage"]["paragraph"].update(unresolved_any_claim=1,unresolved_claims=1)
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==0,result["errors"]
    assert result["counts"]["tiers"]["paragraph"]["unresolved"]==0
    assert result["counts"]["tiers"]["paragraph"]["unresolved_any_claim"]==1
    g["coverage"]["paragraph"]["unresolved_claims"]=0
    persist(run,g)
    assert audit_release(run,expected)["exit_code"]==1


@pytest.mark.parametrize("processing",[False,True])
def test_nested_validation_pair_id_requires_global_identity_at_completion(tmp_path,processing):
    run,g,expected=fixture_run(tmp_path,constructed=True)
    g["counterfactuals"][0]["validation"]["pair_id"]="local:1"
    if processing:
        g["metadata"]["execution_status"]="reviewing"
        g["counterfactuals"][1]["status"]="generated"
        g["coverage"]["corpus"]["counterfactual"]["not_applicable"]=0
        g["coverage"]["counterfactual"]["not_applicable"]=0
    persist(run,g)
    result=audit_release(run,expected)
    if processing:
        assert result["exit_code"]==2 and not result["errors"]
        assert "counterfactual_validation_global_pair_id" not in result["checks"]
    else:
        assert result["exit_code"]==1
        assert not result["checks"]["counterfactual_validation_global_pair_id"]


def test_graph_ledger_equality_remains_exact_for_nested_validation_ids(tmp_path):
    run,g,expected=fixture_run(tmp_path,constructed=True)
    db=sqlite3.connect(run/"a_query_ledger.sqlite3")
    try:
        stored=deepcopy(g["counterfactuals"][0]);stored["validation"]["pair_id"]="local:1"
        db.execute("UPDATE queries SET cf_json=? WHERE pair_id='p1'",(json.dumps(stored),));db.commit()
    finally:db.close()
    g["metadata"]["execution_status"]="reviewing"
    write_json(run/"graph.json",g);(run/"index.html").write_text(render_graded_ui(g),encoding="utf-8")
    result=audit_release(run,expected)
    assert result["exit_code"]==2
    assert any("snapshots differ" in p for p in result["pending"])


@pytest.mark.parametrize("status",["not_applicable","unresolved","validated"])
def test_every_screening_retains_endpoint_function_speaker_premises(tmp_path,status):
    run,g,expected=fixture_run(tmp_path,constructed=status=="validated",actor_context=True)
    comparison=g["counterfactuals"][0]
    if status=="unresolved":
        comparison["status"]="unresolved"
        g["coverage"]["paragraph"]["counterfactual"].update(not_applicable=0,unresolved=1)
        g["coverage"]["counterfactual"].update(not_applicable=1,unresolved=1)
    persist(run,g)
    baseline=audit_release(run,expected)
    assert baseline["exit_code"]==0,baseline["errors"]
    assert baseline["counts"]["counterfactual_speaker_context_screenings"]==2
    assert baseline["counts"]["counterfactuals_with_speaker_premises"]==2
    actor_id=g["functions"][0]["speaker_evidence"][0]["sentence_id"]
    comparison["source_sentence_ids"].remove(actor_id)
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1
    assert not result["checks"]["counterfactual_speaker_evidence_context"]
    assert not result["checks"]["counterfactual_speaker_paragraph_context"]


def test_speaker_premise_requires_its_full_paragraph_context(tmp_path):
    run,g,expected=fixture_run(tmp_path,actor_context=True)
    a,b,c=g["sentences"]
    # Retain the declared evidence sentence while omitting its paragraph
    # sibling. Direct premise inclusion alone must not satisfy the contract.
    g["functions"][0]["speaker_evidence"]=[{"sentence_id":a["id"],"start":0,"end":len(a["text"])}]
    g["counterfactuals"][0]["source_sentence_ids"]=[a["id"],c["id"]]
    persist(run,g)
    result=audit_release(run,expected)
    assert result["exit_code"]==1
    assert result["checks"]["counterfactual_speaker_evidence_context"]
    assert not result["checks"]["counterfactual_speaker_paragraph_context"]


def test_cli_uses_default_shared_count_expectations_and_real_exit_code(tmp_path):
    run,g,expected=fixture_run(tmp_path,complete=False)
    script=Path(__file__).resolve().parents[1]/"scripts/check_graded_release.py"
    result=subprocess.run([sys.executable,str(script),"--run",str(run),"--expected-sentences","3","--expected-paragraph-pairs","1","--expected-queries","2"],capture_output=True,text=True,encoding="utf-8")
    # Document/paragraph defaults remain specific to Shared, but candidate work
    # is pending, so the CLI must still return the pending exit status.
    assert result.returncode==2,result.stderr
    assert json.loads(result.stdout)["exit_code"]==2
