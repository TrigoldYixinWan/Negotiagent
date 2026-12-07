import copy
import json
import re
import shutil
import subprocess

import pytest

from semgraph.hierarchical_ui import render_hierarchical_ui


def example_graph(count=3):
    sentences = [{"id": f"d01:p001:s{i+1:03d}", "type": "sentence", "parent_id": "d01:p001",
                  "doc_id": "d01", "text": f"Original sentence {i+1}.", "start": i*20,
                  "end": i*20+19, "keywords": ["original"], "topic_weights": [.8, .2]}
                 for i in range(count)]
    nodes = [{"id": "corpus", "type": "corpus", "parent_id": None},
             {"id": "d01", "type": "document", "parent_id": "corpus", "doc_id": "d01", "filename": "Source.docx"},
             {"id": "d01:p001", "type": "paragraph", "parent_id": "d01", "doc_id": "d01", "paragraph_id": "p001", "text": "Whole source paragraph."}] + sentences
    return {"metadata": {"title": "Sentence graph"}, "hierarchy": {"nodes": nodes, "edges": [], "coverage": {}},
            "sentences": sentences, "topics": [{"id": "topic:0", "label": "aid / guards", "memberships": [{"sentence_id": s["id"], "weight": .8} for s in sentences]}],
            "relations": [{"pair_id": "r1", "source": sentences[0]["id"], "target": sentences[-1]["id"],
                           "relation_type": "asserted_reason", "direction": "source_to_target", "assertor": "speaker",
                           "status": "reviewed", "evidence": ["Original sentence 1."], "rationale": "Attributed claim."}],
            "probes": [{"probe_id": "p1", "question": "Does the text support the target?"}],
            "worlds": [{"world_id": "w1", "probe_id": "p1", "mask": "11", "control_id": None,
                        "text": "Actual counterfactual evidence.", "review": {"support": 1, "refutation": None, "rationale": "Unresolved opposing channel."}}],
            "effects": [{"probe_id": "p1", "members": [sentences[0]["id"]], "channel": "support", "raw_effect": 1,
                         "background_effect": 0, "residual_effect": 1, "status": "measured", "tested_world_ids": ["w1"]}],
            "exploration": {"total_pairs": count*(count-1)//2, "selected_pairs": 1, "observed_reviews": 1, "unmeasured_pairs": max(0,count*(count-1)//2-1)}}


def embedded_data(html):
    text = re.search(r'<script id="graph-data" type="application/json">(.*?)</script>', html, re.S).group(1)
    return json.loads(text)


def test_data_roundtrip_preserves_every_sentence_and_input_is_not_mutated():
    graph = example_graph(419)
    before = copy.deepcopy(graph)
    html = render_hierarchical_ui(graph)
    assert graph == before
    restored = embedded_data(html)
    assert len(restored["sentences"]) == 419
    assert restored == graph
    assert "All docs -> doc -> paragraph -> sentences" in html
    assert 'id="tree"' in html and 'id="local-graph"' in html
    assert 'id="counterfactual-view"' in html


def test_source_cannot_break_json_script_or_create_executable_markup():
    graph = example_graph()
    malicious = '</script><img src=x onerror="alert(1)"><script>alert(2)</script>&\u2028'
    graph["sentences"][0]["text"] = malicious
    graph["metadata"]["title"] = malicious
    html = render_hierarchical_ui(graph)
    assert malicious not in html
    assert embedded_data(html)["sentences"][0]["text"] == malicious
    assert html.count("</script>") == 2
    assert "innerHTML" not in html
    assert "textContent" in html
    assert "fetch(" not in html
    assert '<script src=' not in html


def test_semantic_limits_and_unknown_status_are_visible():
    html = render_hierarchical_ui(example_graph())
    assert "real-world causation" in html
    assert "Topic similarity does not imply logical relation" in html
    assert "never treated as zero" in html
    assert "Unreviewed pairs" in html
    assert "retrieved_context_not_logical_proof" not in embedded_data(html)
    assert "r.status==='reviewed'" in html


def test_generated_javascript_syntax_is_valid_without_running_browser(tmp_path):
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is unavailable for JavaScript syntax validation")
    html = render_hierarchical_ui(example_graph())
    code = re.search(r'<script>\s*(.*?)</script>', html, re.S).group(1)
    path = tmp_path / "ui.js"
    path.write_text(code, encoding="utf-8")
    result = subprocess.run([node, "--check", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def test_empty_graph_still_produces_a_standalone_page():
    html = render_hierarchical_ui({})
    assert embedded_data(html) == {}
    assert "No counterfactual probe yet." in html
    assert "Select a sentence." in html


def test_nonfinite_data_is_rejected_instead_of_invalid_json():
    graph = example_graph()
    graph["effects"][0]["raw_effect"] = float("nan")
    with pytest.raises(ValueError):
        render_hierarchical_ui(graph)


def purified_graph():
    graph=example_graph(4)
    ss=graph["sentences"]
    ss[2].update(text="Thanks for your help.",structural_role="annotation",topic_weights=[0,0],topic_informative=False)
    ss[3].update(text="Forwarded source is unverified.",structural_role="annotation",topic_weights=[0,0],topic_informative=False)
    graph["purification"]={"annotations":[
        {"id":"annotation:3","sentence_id":ss[2]["id"],"category":"social","reason":"Source-reviewed greeting.",
         "anchor_sentence_ids":[ss[0]["id"]],"anchor_keyword_ids":["keyword:context"],"mandatory_context":False,
         "scope":{"doc_id":"d01","parent_id":"d01:p001"},"link_type":"background_annotation_not_logical_relation"},
        {"id":"annotation:4","sentence_id":ss[3]["id"],"category":"source_caveat","reason":"Uncertainty accompanies the source.",
         "anchor_sentence_ids":[ss[0]["id"],ss[1]["id"]],"anchor_keyword_ids":[],"mandatory_context":True,
         "scope":{"doc_id":"d01","parent_id":"d01:p001"},"link_type":"background_annotation_not_logical_relation"}],
        "keyword_anchors":[{"id":"keyword:context","keyword":"source context","annotation_ids":["annotation:3"],
                            "active_sentence_ids":[ss[0]["id"]]}],"summary":{"active":2,"annotation":2}}
    return graph


def execute_ui_state(tmp_path,graph,expression):
    """Exercise offline state with a minimal DOM; this is not a browser test."""
    node=shutil.which("node")
    if not node: pytest.skip("Node unavailable")
    html=render_hierarchical_ui(graph)
    code=re.search(r'<script>\s*(.*?)</script>',html,re.S).group(1)
    setup=r'''
const vm=require('node:vm');
class Element {
  constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.value='';this.checked=false;this.textContent='';this.handlers={};this.attrs={};this.classes=new Set();
    this.classList={toggle:(c,on)=>{if(on===undefined)on=!this.classes.has(c);if(on)this.classes.add(c);else this.classes.delete(c);return on;},add:c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c)};}
  append(...xs){this.children.push(...xs);}
  replaceChildren(...xs){this.children=[...xs];this.textContent='';}
  addEventListener(name,fn){this.handlers[name]=fn;}
  setAttribute(name,value){this.attrs[name]=value;}
}
const elements=new Map();
const document={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id);},createElement:t=>new Element(t),createElementNS:(ns,t)=>new Element(t),querySelectorAll:()=>[]};
function textOf(e){return String(e.textContent||'')+e.children.map(textOf).join('');}
document.getElementById('threshold').value='0.2';
'''
    setup+="\ndocument.getElementById('graph-data').textContent="+json.dumps(json.dumps(graph),ensure_ascii=True)+";\n"
    script=setup+"\n"+code+"\nconsole.log(JSON.stringify((()=>{"+expression+"})()));\n"
    path=tmp_path/"state.js";path.write_text(script,encoding="utf-8")
    result=subprocess.run([node,str(path)],capture_output=True,text=True,encoding="utf-8")
    assert result.returncode==0,result.stderr
    return json.loads(result.stdout)


def test_annotation_layer_is_hidden_by_default_but_not_deleted(tmp_path):
    graph=purified_graph()
    got=execute_ui_state(tmp_path,graph,"return {ids:filtered.map(s=>s.id),all:sentences.length,active:activeSentences.length,admitted:relations.filter(reviewed).length,detail:textOf($('detail'))};")
    assert got["all"]==4 and got["active"]==2
    assert got["ids"]==[s["id"] for s in graph["sentences"][:2]]
    assert got["admitted"]==0  # Stale reviewed link to annotation must never render.
    assert "Forwarded source is unverified." in got["detail"]
    assert "Thanks for your help." not in got["detail"]
    assert embedded_data(render_hierarchical_ui(graph))==graph


def test_explicit_annotation_toggle_and_selection_do_not_make_graph_edges(tmp_path):
    got=execute_ui_state(tmp_path,purified_graph(),"$('show-annotations').checked=true;applyFilters();selectSentence('d01:p001:s003');return {count:filtered.length,graphChildren:$('local-graph').children.length,scope:$('graph-scope').textContent,detail:textOf($('detail'))};")
    assert got["count"]==4
    assert got["graphChildren"]==0
    assert "annotation" in got["scope"]
    assert "Thanks for your help." in got["detail"]
    assert "not a structural relation endpoint" in got["detail"]


def test_hidden_search_requires_opt_in_and_keyword_call_loads_mandatory_context(tmp_path):
    got=execute_ui_state(tmp_path,purified_graph(),"$('search').value='Thanks';applyFilters();const hidden=filtered.length;$('search').value='source context';applyFilters();const matches=$('keyword-matches').children.length;renderKeywordAnnotations('keyword:context');return {hidden,matches,detail:textOf($('detail')),edges:$('local-graph').children.length};")
    assert got["hidden"]==0 and got["matches"]==1
    assert "Thanks for your help." in got["detail"]
    assert "Forwarded source is unverified." in got["detail"]
    assert got["edges"]==0


def test_legacy_graph_without_roles_remains_active(tmp_path):
    got=execute_ui_state(tmp_path,example_graph(),"return {filtered:filtered.length,active:activeSentences.length,selected};")
    assert got["filtered"]==got["active"]==3
    assert got["selected"]=="d01:p001:s001"


def test_explicit_security_log_alias_calls_event_group_with_source_caveat(tmp_path):
    graph=example_graph(5);ss=graph["sentences"]
    texts=["First distinct log event.","Second distinct log event.","Source claims the log was leaked; not independently verified."]
    records=[]
    for index,text in enumerate(texts,2):
        s=ss[index];s.update(text=text,structural_role="annotation",topic_weights=[0,0],topic_informative=False)
        records.append({"id":"annotation:"+str(index),"sentence_id":s["id"],"category":"source_caveat" if index==4 else "repeated_event_context",
                        "reason":"Distinct event retained" if index<4 else "Uncertainty accompanies every event",
                        "anchor_sentence_ids":[ss[0]["id"]],"anchor_keyword_ids":["keyword:security-log"],
                        "mandatory_context":index==4,"scope":{"doc_id":"d01","parent_id":"d01:p001"}})
    graph["purification"]={"annotations":records,"keyword_anchors":[{"id":"keyword:security-log","keyword":"security log",
                           "annotation_ids":[records[0]["id"],records[1]["id"]],"active_sentence_ids":[ss[0]["id"]]}]}
    got=execute_ui_state(tmp_path,graph,"$('search').value='security log';applyFilters();const actions=$('keyword-matches').children.length;renderKeywordAnnotations('keyword:security-log');return {actions,text:textOf($('detail')),scope:$('graph-scope').textContent,edges:$('local-graph').children.length};")
    assert got["actions"]==1
    assert all(text in got["text"] for text in texts)
    assert "3" in got["scope"] and got["edges"]==0
