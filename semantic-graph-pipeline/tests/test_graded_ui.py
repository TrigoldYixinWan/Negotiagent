"""Offline execution contracts; these are not visual browser acceptance tests."""
from copy import deepcopy
import json
import re
import shutil
import subprocess

import pytest

from semgraph.graded_ui import render_graded_ui


def example_graph():
    ss=[{"id":"d1:p1:s1","type":"sentence","parent_id":"d1:p1","doc_id":"d1","text":"Offer O1 requires prior clearance.","start":0,"end":33,"keywords":[{"term":"clearance","quote":"clearance"}]},
        {"id":"d1:p1:s2","type":"sentence","parent_id":"d1:p1","doc_id":"d1","text":"Yes, we accept O1.","start":34,"end":52},
        {"id":"d2:p1:s1","type":"sentence","parent_id":"d2:p1","doc_id":"d2","text":"Clearance remains pending.","start":0,"end":26}]
    nodes=[{"id":"all","type":"corpus","parent_id":None},
           {"id":"d1","type":"document","parent_id":"all","doc_id":"d1","filename":"Offer.docx"},
           {"id":"d1:p1","type":"paragraph","parent_id":"d1","doc_id":"d1","text":"Offer O1 requires prior clearance. Yes, we accept O1."},
           {"id":"d2","type":"document","parent_id":"all","doc_id":"d2","filename":"Status.docx"},
           {"id":"d2:p1","type":"paragraph","parent_id":"d2","doc_id":"d2","text":"Clearance remains pending."},*ss]
    q1={"query_id":"q1","pair_id":"p1","source":ss[0]["id"],"target":ss[1]["id"],"tier":"paragraph","matched_concepts":[],"question_template":"Does the reply accept this conditional offer?","status":"awaiting_A"}
    q2={"query_id":"q2","pair_id":"p2","source":ss[0]["id"],"target":ss[2]["id"],"tier":"corpus","matched_concepts":["clearance"],"question_template":"How do the clearance statements interact?","status":"pending"}
    return {"schema_version":"graded-1","metadata":{"title":"Shared document graph","execution_status":"partially_reviewed","model_roles":{"B":{"model":"gpt-6-sol","reasoning_effort":"medium"},"D":{"model":"gpt-6-sol","reasoning_effort":"low"}}},
            "hierarchy":{"nodes":nodes,"edges":[],"coverage":{}},"sentences":ss,
            "concepts":[{"concept_id":"clearance","label":"Prior clearance","terms":["clearance"],"sentence_ids":[ss[0]["id"],ss[2]["id"]]}],
            "relations":[{"pair_id":"p1","source":ss[0]["id"],"target":ss[1]["id"],"tier":"paragraph","relation_type":"agreement","direction":"target_to_source","assertor":"Quoted speaker","scope_sentence_ids":[ss[0]["id"],ss[1]["id"]],"evidence":[{"sentence_id":ss[1]["id"],"start":0,"end":3}],"rationale":"Acceptance retains the condition.","status":"reviewed"}],
            "functions":[{"function_id":"f1","function_type":"acceptance","source_sentence_id":ss[1]["id"],"source_quote":"Yes, we accept O1.","target_sentence_ids":[ss[0]["id"]],"scope_sentence_ids":[ss[0]["id"],ss[1]["id"]],"condition_quotes":["prior clearance"],"status":"resolved","speaker":"Quoted speaker"}],
            "queries":[q1,q2],"counterfactuals":[{"cf_id":"cf1","pair_id":"p1","source":ss[0]["id"],"target":ss[1]["id"],"probe":"Does the reply accept O1?","original_text":"Yes, we accept O1.","edited_text":"We understand O1.","edits":[{"old_text":"Yes, we accept","new_text":"We understand"}],"edit_valid":True,"original_support":1,"original_refutation":0,"edited_support":0,"edited_refutation":0,"status":"generated","rationale":"A proposed change awaiting semantic validation."}],
            "coverage":{"source":{"documents":2,"paragraphs":2,"sentences":3},"paragraph":{"universe":1,"matched":1,"reviewed":1,"pending":0},"document":{"universe":0,"matched":0,"reviewed":0,"pending":0},"corpus":{"universe":2,"matched":1,"reviewed":0,"pending":1},"counterfactual":{"planned":2,"screened":1,"constructed":1,"valid":0,"unresolved":0,"not_applicable":0}}}


def embedded(html):
    return json.loads(re.search(r'<script id="graph-data" type="application/json">(.*?)</script>',html,re.S).group(1))


def execute(tmp_path,graph,expression):
    node=shutil.which("node")
    if not node:pytest.skip("Node unavailable")
    code=re.search(r'<script>\s*(.*?)</script>',render_graded_ui(graph),re.S).group(1)
    setup=r'''
class Element {
 constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.value='';this.textContent='';this.attrs={};this.handlers={};this.classes=new Set();this.classList={toggle:(c,on)=>{if(on===undefined)on=!this.classes.has(c);if(on)this.classes.add(c);else this.classes.delete(c);return on;},add:c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c)};}
 append(...x){this.children.push(...x);}replaceChildren(...x){this.children=[...x];this.textContent='';}addEventListener(n,f){this.handlers[n]=f;}setAttribute(k,v){this.attrs[k]=v;}
}
const elements=new Map(),document={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id);},createElement:t=>new Element(t),createElementNS:(ns,t)=>new Element(t),querySelectorAll:()=>[]};
function textOf(e){return String(e.textContent||'')+e.children.map(textOf).join('');}
'''
    setup+="\ndocument.getElementById('graph-data').textContent="+json.dumps(json.dumps(graph),ensure_ascii=True)+";\n"
    path=tmp_path/"graded-ui.js";path.write_text(setup+code+"\nconsole.log(JSON.stringify((()=>{"+expression+"})()));\n",encoding="utf-8")
    r=subprocess.run([node,str(path)],capture_output=True,text=True,encoding="utf-8")
    assert r.returncode==0,r.stderr
    return json.loads(r.stdout)


def test_roundtrip_retains_source_and_ledger_without_mutation():
    g=example_graph();before=deepcopy(g);html=render_graded_ui(g)
    assert embedded(html)==g==before
    assert 'lang="en"' in html and 'All docs → document → paragraph → sentence' in html
    assert "Unmatched pairs are not proven unrelated" in html
    assert "Source graph" in html and "Query ledger" in html and "Coverage" in html


def test_data_cannot_break_script_or_create_markup():
    g=example_graph();malicious='</script><img src=x onerror="alert(1)"><script>alert(2)</script>&\u2028'
    g["sentences"][0]["text"]=malicious;g["metadata"]["title"]=malicious
    html=render_graded_ui(g)
    assert malicious not in html and embedded(html)["sentences"][0]["text"]==malicious
    assert html.count("</script>")==2
    assert "innerHTML" not in html and "fetch(" not in html and "<script src=" not in html


def test_pending_query_is_not_none_or_reviewed(tmp_path):
    r=execute(tmp_path,example_graph(),"selectQuery('q2');return {detail:textOf($('query-detail')),status:relationState(byQuery.get('q2'))};")
    assert r["status"]=="pending"
    assert 'not a "none" judgment' in r["detail"]


def test_explicit_function_binding_has_distinct_label_evidence_and_coverage(tmp_path):
    g=example_graph();q=g["queries"][1]
    q.update(matching_basis="explicit_function_binding",matched_concepts=[],functional_evidence=[{
        "function_id":"f-source-bound","source_sentence_id":q["target"],"target_sentence_id":q["source"],
        "source_quote":"Clearance remains pending.","function_type":"requirement","scope_sentence_ids":[q["source"],q["target"]]}])
    g["coverage"]["paragraph"].update(keyword_candidates=1,functional_binding_additions=0)
    g["coverage"]["corpus"].update(keyword_candidates=0,functional_binding_additions=1)
    r=execute(tmp_path,g,"selectQuery('q2');renderCoverage();return {row:textOf($('query-rows').children[1]),detail:textOf($('query-detail')),coverage:$('candidate-basis-coverage').textContent};")
    assert "Explicit functional binding" in r["row"] and "Paragraph enumeration" not in r["row"]
    assert "Functional binding evidence" in r["detail"] and "f-source-bound" in r["detail"]
    assert "still requires semantic review" in r["detail"]
    assert "All-pairs paragraph rule" not in r["detail"]
    assert "Across documents: 0 base candidates (paragraph / keyword) + 1 explicit functional-binding additions" in r["coverage"]
    assert "Functional scope alone does not create a candidate" in r["coverage"]


def test_generated_hypothesis_does_not_display_numeric_effect(tmp_path):
    g=example_graph()
    r=execute(tmp_path,g,"selectCounterfactual('cf1');return {detail:textOf($('cf-detail')),state:cfState(counterfactuals[0])};")
    assert r["state"]=="generated"
    assert "not a validated effect" in r["detail"]
    assert "Support change: -1" not in r["detail"]
    assert "Yes, we accept O1." in r["detail"] and "We understand O1." in r["detail"]


def test_validated_comparison_has_explicit_effect_and_invalid_edit_does_not(tmp_path):
    g=example_graph();g["counterfactuals"][0]["status"]="validated"
    r=execute(tmp_path,g,"selectCounterfactual('cf1');return {detail:textOf($('cf-detail')),state:cfState(counterfactuals[0])};")
    assert r["state"]=="validated" and "Support change: -1" in r["detail"]
    g["counterfactuals"][0]["edit_valid"]=False
    r=execute(tmp_path,g,"selectCounterfactual('cf1');return {detail:textOf($('cf-detail')),state:cfState(counterfactuals[0])};")
    assert r["state"]=="unresolved" and "No validated numeric effect" in r["detail"]


def test_tier_status_filters_and_function_target_navigation(tmp_path):
    r=execute(tmp_path,example_graph(),"$('tier').value='corpus';$('status').value='pending';applyFilters();selectSentence('d1:p1:s2');return {queries:filteredQueries.map(q=>q.query_id),sources:filteredSentences.map(sourceId),detail:textOf($('source-detail')),scope:$('local-scope').textContent};")
    assert r["queries"]==["q2"]
    assert r["sources"]==["d1:p1:s1","d2:p1:s1"]
    assert "Target: d1:p1:s1" in r["detail"] and "prior clearance" in r["detail"]
    assert "stored local links" in r["scope"]


def test_coverage_uses_reported_denominators_and_keeps_unknowns(tmp_path):
    r=execute(tmp_path,example_graph(),"renderCoverage();return {rows:textOf($('coverage-rows')),models:textOf($('model-roles'))};")
    assert "100.0%" in r["rows"] and "0.0%" in r["rows"]
    assert "gpt-6-sol" in r["models"] and "medium" in r["models"] and "low" in r["models"]
    r=execute(tmp_path,{},"return {rows:textOf($('coverage-rows')),sources:sentences.length,detail:textOf($('source-detail'))};")
    assert "Not reported" in r["rows"] and r["sources"]==0
    assert "Select a source unit" in r["detail"]


def test_coverage_distinguishes_primary_pair_and_secondary_claim_states(tmp_path):
    g=example_graph()
    g["coverage"]["paragraph"].update(unresolved=0,unresolved_any_claim=1,unresolved_claims=2)
    html=render_graded_ui(g)
    assert "Primary unresolved" in html and "Any-claim unresolved" in html and "Unresolved claims" in html
    r=execute(tmp_path,g,"renderCoverage();return {rows:$('coverage-rows').children.map(row=>row.children.map(cell=>cell.textContent))};")
    assert r["rows"][0]==["Within paragraph","1","1","1","0","1","2","0","0","100.0%"]
    assert r["rows"][2][4:7]==["Not reported"]*3


def test_reviewed_none_stays_a_reviewed_negative_not_a_graph_edge(tmp_path):
    g=example_graph();g["relations"][0].update(relation_type="none",direction="none")
    g["functions"]=[]
    r=execute(tmp_path,g,"selectSentence('d1:p1:s2');selectQuery('q1');return {detail:textOf($('query-detail')),scope:$('local-scope').textContent};")
    assert "none · reviewed" in r["detail"]
    assert "0 stored local links" in r["scope"]


def test_nonfinite_numbers_are_rejected():
    g=example_graph();g["coverage"]["paragraph"]["reviewed"]=float("nan")
    with pytest.raises(ValueError):render_graded_ui(g)


def test_multiplex_edges_keep_pair_status_denominator_and_show_evidence(tmp_path):
    g=example_graph();g["functions"]=[]
    primary=g["relations"][0]
    g["semantic_edges"]=[dict(primary,edge_id="edge:agreement"),
        {"edge_id":"edge:condition","pair_id":"p1","source":primary["source"],"target":primary["target"],
         "relation_type":"condition","direction":"source_to_target","evidence":[{"sentence_id":primary["source"],"quote":"prior clearance"}],
         "rationale":"The accepted offer retains its prior clearance condition."}]
    r=execute(tmp_path,g,"selectSentence('d1:p1:s2');selectQuery('q1');return {pairCount:byPair.size,reviewedPairs:relations.filter(reviewed).length,edgeCount:semanticEdges.length,source:textOf($('source-detail')),graph:textOf($('local-graph')),query:textOf($('query-detail')),arrows:$('local-graph').children.filter(e=>e.tagName==='line').map(e=>e.attrs)};")
    assert r["pairCount"]==r["reviewedPairs"]==1 and r["edgeCount"]==2
    assert "Semantic edges · 2" in r["source"]
    assert "prior clearance" in r["source"] and "source_to_target" in r["source"] and "target_to_source" in r["source"]
    assert "agreement" in r["graph"] and "condition" in r["graph"]
    assert any("marker-start" in a for a in r["arrows"]) and any("marker-end" in a for a in r["arrows"])
    assert "edge:condition" in r["query"]


def test_source_secondary_edge_buttons_open_its_query_and_counterfactual_worlds(tmp_path):
    g=example_graph();primary=g["relations"][0]
    g["semantic_edges"]=[dict(primary,edge_id="p1:0"),dict(primary,edge_id="p1:1",relation_type="condition")]
    g["queries"].reverse()
    g["counterfactuals"][0]["status"]="validated"
    g["counterfactuals"].insert(0,{"cf_id":"unrelated-cf","pair_id":"p2","source":g["queries"][0]["source"],"target":g["queries"][0]["target"],"status":"not_applicable","original_text":"Unrelated world."})
    r=execute(tmp_path,g,"""
        function buttons(e){return [...(e.tagName==='button'?[e]:[]),...e.children.flatMap(buttons)];}
        function edgeCard(){return $('source-detail').children.find(e=>e.dataset.kind==='semantic-edges').children[1];}
        selectSentence('d1:p1:s2');
        const labels=buttons(edgeCard()).map(b=>b.textContent);
        buttons(edgeCard()).find(b=>b.textContent==='Inspect query').handlers.click();
        const query={id:selectedQuery,detail:textOf($('query-detail')),active:$('tab-queries').classList.contains('active')};
        setTab('source');selectSentence('d1:p1:s2');
        buttons(edgeCard()).find(b=>b.textContent==='Counterfactual · validated').handlers.click();
        return {labels,query,cf:{id:selectedCf,detail:textOf($('cf-detail')),active:$('tab-counterfactuals').classList.contains('active')},counts:[relations.length,queries.length,counterfactuals.length]};
    """)
    assert "Inspect query" in r["labels"] and "Counterfactual · validated" in r["labels"]
    assert r["query"]["id"]=="q1" and r["query"]["active"]
    assert "q1 · p1" in r["query"]["detail"] and "Does the reply accept this conditional offer?" in r["query"]["detail"]
    assert r["cf"]["id"]=="cf1" and r["cf"]["active"]
    assert "Yes, we accept O1." in r["cf"]["detail"] and "We understand O1." in r["cf"]["detail"]
    assert "Unrelated world." not in r["cf"]["detail"] and r["counts"]==[1,2,2]


def test_relation_without_counterfactual_has_no_dead_comparison_button(tmp_path):
    g=example_graph();g["counterfactuals"]=[]
    r=execute(tmp_path,g,"selectSentence('d1:p1:s2');return textOf($('source-detail').children.find(e=>e.dataset.kind==='semantic-edges'));")
    assert "Inspect query" in r and "No counterfactual record yet" in r
    assert "Counterfactual ·" not in r


def test_many_counterfactuals_use_indexes_and_preserve_pair_record_order(tmp_path):
    g=example_graph();source=g["sentences"][0]["id"];target=g["sentences"][2]["id"]
    for i in range(3000):
        g["queries"].append({"query_id":f"q:{i}","pair_id":f"pair:{i}","source":source,"target":target,
            "tier":"corpus","matched_concepts":["clearance"],"status":"pending"})
        g["counterfactuals"].append({"cf_id":f"cf:{i}","pair_id":f"pair:{i}","source":source,"target":target,
            "status":"not_applicable","original_text":f"Original evidence {i}.","edited_text":""})
    g["counterfactuals"].append(dict(g["counterfactuals"][-1],cf_id="cf:2999:second",original_text="Second retained world for the last pair."))
    r=execute(tmp_path,g,"""
        queries.find=()=>{throw new Error('Query array scan must use the pair index');};
        counterfactuals.find=()=>{throw new Error('Counterfactual array scan must use the ID index');};
        $('tier').value='corpus';applyFilters();
        selectQuery('q:2999');const queryDetail=textOf($('query-detail'));
        selectCounterfactual('cf:2999:second');
        return {selectedCf,selectedQuery,queryDetail,world:textOf($('cf-detail')),filtered:filteredCfs.length,
            order:cfByPair.get('pair:2999').map(c=>c.cf_id),identity:cfById.get('cf:2999:second')===counterfactuals[counterfactuals.length-1],
            stored:[queries.length,counterfactuals.length],lastPair:queryByPair.get('pair:2999').query_id};
    """)
    assert r["selectedQuery"]==r["lastPair"]=="q:2999" and r["selectedCf"]=="cf:2999:second"
    assert r["order"]==["cf:2999","cf:2999:second"] and r["identity"]
    assert "Counterfactual records · 2" in r["queryDetail"]
    assert "Second retained world for the last pair." in r["world"]
    assert r["filtered"]==3001 and r["stored"]==[3002,3002]


def test_semantic_edge_array_is_authoritative_and_all_secondary_edges_render(tmp_path):
    g=example_graph();g["functions"]=[]
    g["semantic_edges"]=[]
    r=execute(tmp_path,g,"selectSentence('d1:p1:s2');return {edges:semanticEdges.length,scope:$('local-scope').textContent,pairs:relations.length};")
    assert r["edges"]==0 and r["pairs"]==1 and "0 stored local links" in r["scope"]
    g["semantic_edges"]=[dict(g["relations"][0],edge_id="edge:"+str(i),relation_type="elaboration_"+str(i)) for i in range(15)]
    r=execute(tmp_path,g,"selectSentence('d1:p1:s2');return {graph:textOf($('local-graph')),scope:$('local-scope').textContent,lineCount:$('local-graph').children.filter(e=>e.tagName==='line').length};")
    assert r["lineCount"]==15 and "all 15 shown" in r["scope"]
    assert "elaboration_14" in r["graph"]


def test_relationship_selector_changes_source_view_without_filtering_ledger(tmp_path):
    g=example_graph();primary=g["relations"][0]
    g["semantic_edges"]=[dict(primary,edge_id="logical:1"),
        dict(primary,edge_id="topic:1",relation_type="topic_association"),
        dict(primary,edge_id="context:1",relation_type="contextual_link")]
    r=execute(tmp_path,g,"""
        selectSentence('d1:p1:s2');
        function snapshot(){return {graph:textOf($('local-graph')),edges:textOf($('source-detail').children.find(e=>e.dataset.kind==='semantic-edges')),scope:$('local-scope').textContent,queries:filteredQueries.map(q=>q.query_id),stored:[semanticEdges.length,relations.length,queries.length],metrics:textOf($('metrics'))};}
        const initial=snapshot(),mode=$('relationship-view').value;
        $('relationship-view').value='context';$('relationship-view').handlers.change();const context=snapshot();
        $('relationship-view').value='all';$('relationship-view').handlers.change();const all=snapshot();
        selectQuery('q1');
        return {mode,initial,context,all,ledger:textOf($('query-detail'))};
    """)
    assert r["mode"]=="logical"
    for key in ("graph","edges"):
        assert "agreement" in r["initial"][key]
        assert "topic_association" not in r["initial"][key] and "contextual_link" not in r["initial"][key]
        assert "agreement" not in r["context"][key]
        assert "topic_association" in r["context"][key] and "contextual_link" in r["context"][key]
        assert all(t in r["all"][key] for t in ("agreement","topic_association","contextual_link"))
    assert all("acceptance" in r[v]["graph"] for v in ("initial","context","all"))
    assert "3 shown" in r["context"]["scope"] and "all 4 shown" in r["all"]["scope"]
    assert all(r[v]["queries"]==["q1","q2"] and r[v]["stored"]==[3,1,2] for v in ("initial","context","all"))
    assert r["initial"]["metrics"]==r["context"]["metrics"]==r["all"]["metrics"]
    assert "topic_association" in r["ledger"] and "contextual_link" in r["ledger"]


def test_pending_candidates_remain_dashed_in_each_relationship_view(tmp_path):
    r=execute(tmp_path,example_graph(),"""
        selectSentence('d2:p1:s1');const views=[];
        for(const mode of ['logical','context','all']){$('relationship-view').value=mode;$('relationship-view').handlers.change();views.push({mode,graph:textOf($('local-graph')),lines:$('local-graph').children.filter(e=>e.tagName==='line').map(e=>e.attrs)});}
        return views;
    """)
    for view in r:
        assert "candidate · Across documents" in view["graph"]
        assert len(view["lines"])==1 and view["lines"][0]["stroke-dasharray"]=="4 5"


@pytest.mark.parametrize("axis",["condition_scope","functional_force"])
def test_initial_source_prefers_edited_endpoint_of_validated_functional_comparison(tmp_path,axis):
    g=example_graph();cf=g["counterfactuals"][0]
    cf.update(status="validated",edit_axis=axis,edits=[{"sentence_id":"d1:p1:s2"}])
    g["counterfactuals"].insert(0,dict(cf,cf_id="earlier-generated",status="generated",edits=[{"sentence_id":"d2:p1:s1"}]))
    r=execute(tmp_path,g,"return {selected:selectedSentence,detail:textOf($('source-detail'))};")
    assert r["selected"]=="d1:p1:s2" and "Yes, we accept O1." in r["detail"]


def test_initial_source_functional_fallback_then_first_sentence(tmp_path):
    g=example_graph();g["functions"][0]["function_type"]="conditional_commitment"
    r=execute(tmp_path,g,"return selectedSentence;")
    assert r=="d1:p1:s2"
    g["functions"]=[]
    r=execute(tmp_path,g,"return selectedSentence;")
    assert r=="d1:p1:s1"


def test_per_tier_counterfactual_states_have_separate_denominators(tmp_path):
    g=example_graph()
    g["coverage"]["paragraph"]["counterfactual"]={"planned":8,"screened":7,"constructed":5,"validated":3,"not_applicable":2,"unresolved":2,"pending":1}
    g["coverage"]["corpus"]["counterfactual"]={"planned":10,"screened":6,"constructed":3,"validated":1,"not_applicable":3,"unresolved":2,"pending":4}
    r=execute(tmp_path,g,"renderCoverage();return {rows:$('tier-cf-rows').children.map(row=>row.children.map(cell=>cell.textContent))};")
    assert r["rows"][0]==["Within paragraph","8","7","5","3","2","2","1"]
    assert r["rows"][2]==["Across documents","10","6","3","1","3","2","4"]
    assert r["rows"][1][1:]==["Not reported"]*7


def test_refutation_only_change_is_not_displayed_as_zero_effect(tmp_path):
    g=example_graph();g["counterfactuals"][0].update(status="validated",original_support=0,edited_support=0,original_refutation=0,edited_refutation=1)
    r=execute(tmp_path,g,"selectCounterfactual('cf1');return {detail:textOf($('cf-detail'))};")
    assert "Original support: 0 · Original refutation: 0" in r["detail"]
    assert "Edited support: 0 · Edited refutation: 1" in r["detail"]
    assert "Support change: 0" in r["detail"] and "Refutation change: +1" in r["detail"]
    g["counterfactuals"][0].update(status="unresolved",edited_refutation=None)
    r=execute(tmp_path,g,"selectCounterfactual('cf1');return {detail:textOf($('cf-detail'))};")
    assert "Edited refutation: —" in r["detail"]
    assert "Support change: — · Refutation change: —" in r["detail"]
