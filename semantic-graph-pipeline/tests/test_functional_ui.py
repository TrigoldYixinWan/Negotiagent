from test_hierarchical_ui import example_graph, execute_ui_state, embedded_data
from semgraph.hierarchical_ui import render_hierarchical_ui


def graph_fixture():
    g=example_graph(); ss=g["sentences"]
    ss[0]["text"]="Do you accept conditional offer O1?"
    ss[1]["text"]="Yes."
    ss[2].update(text="Yeah.",structural_role="annotation")
    common={"speaker":"Participant B","condition_spans":[],"temporal_spans":[],"modality_spans":[],
            "rationale":"Explicit synthetic UI record.","scope_sentence_ids":[s["id"] for s in ss],"binding_candidates":[]}
    resolved={**common,"function_id":"f:accept","function_type":"acceptance","status":"resolved","source":{"sentence_id":ss[1]["id"],"quote":"Yes."},
              "target_bindings":[{"sentence_id":ss[0]["id"],"quote":ss[0]["text"],"relation":"accepts"}],"display_role":"active","protection_eligible":True}
    unresolved={**common,"function_id":"f:feedback","function_type":"feedback","status":"unresolved","source":{"sentence_id":ss[2]["id"],"quote":"Yeah."},
                "target_bindings":[],"binding_candidates":[{"sentence_id":ss[0]["id"],"quote":ss[0]["text"],"relation":"possible_feedback"}],
                "display_role":"annotation","protection_eligible":False}
    g["functional"]={"records":[resolved,unresolved],"edges":[],"summary":{"unresolved":1}}
    g["functional_comparison"]={"critical_current_annotation":0,"same_source_texts":True}
    g["functional_measurements"]={"summary":{"edit_valid":1}}
    return g


def test_additive_roundtrip_and_function_navigation(tmp_path):
    g=graph_fixture()
    assert embedded_data(render_hierarchical_ui(g))==g
    r=execute_ui_state(tmp_path,g,"$('function-status').value='critical';setTab('functions');return {selected,hidden:$('functions-view').classList.contains('hidden'),count:$('function-count').textContent,list:textOf($('functional-list'))};")
    assert r["selected"]==g["sentences"][1]["id"]
    assert not r["hidden"]
    assert "accepts" in r["list"] and "conditional offer O1" in r["list"]


def test_folded_unresolved_functions_keep_candidates_but_no_confirmed_edge(tmp_path):
    g=graph_fixture(); sid=g["sentences"][2]["id"]
    r=execute_ui_state(tmp_path,g,"$('show-functions').checked=true;$('function-status').value='unresolved';renderFunctionList();selectSentence('"+sid+"');return {list:textOf($('functional-list')),detail:textOf($('detail')),scope:$('graph-scope').textContent,dashed:$('local-graph').children.some(e=>e.attrs['stroke-dasharray'])};")
    assert "unresolved" in r["list"] and "possible_feedback" in r["detail"]
    assert "unresolved candidates" in r["scope"] and r["dashed"]


def test_resolved_binding_renders_separately_from_legacy_relation_types(tmp_path):
    r=execute_ui_state(tmp_path,graph_fixture(),"$('show-functions').checked=true;selectSentence('d01:p001:s002');return {graph:textOf($('local-graph')),scope:$('graph-scope').textContent,detail:textOf($('detail'))};")
    assert "Acceptance" in r["graph"]
    assert "Functional bindings" in r["scope"] and "real-world causation" in r["scope"]
    assert "Scope" in r["detail"]


def test_world_shows_actual_edits_and_invalid_status(tmp_path):
    g=graph_fixture()
    g["worlds"][0].update(cohort="functional_text_counterfactual",variant_id="invalid_scope_loss",
        edits=[{"sentence_id":"s","old_text":"If food arrives, I will help.","new_text":"I will help."}],
        review={"support":None,"refutation":None,"edit_valid":False,"semantic_review":{"evidence":[],"rationale":"No valid estimate."},"validity_review":{"rationale":"Condition was removed contrary to contract."}})
    r=execute_ui_state(tmp_path,g,"renderWorld(worlds[0]);return {edits:textOf($('world-edits')),review:$('world-review').textContent};")
    assert "If food arrives" in r["edits"] and "false" in r["edits"]
    assert '"support": null' in r["review"]


def test_local_source_qualification_stays_with_its_bound_target(tmp_path):
    g=graph_fixture()
    g["purification"]={"annotations":[{"id":"a","sentence_id":g["sentences"][2]["id"],"mandatory_context":True,
      "scope":{"doc_id":"d01","application":"functional_scope","sentence_ids":[g["sentences"][0]["id"]]},
      "anchor_sentence_ids":[g["sentences"][0]["id"]],"anchor_keyword_ids":[]}],"keyword_anchors":[]}
    r=execute_ui_state(tmp_path,g,"return {bound:relatedAnnotations(bySentence.get('d01:p001:s001')).length,other:relatedAnnotations(bySentence.get('d01:p001:s002')).length};")
    assert r=={"bound":1,"other":0}


def test_keyword_lookup_does_not_append_unrelated_scoped_qualification(tmp_path):
    g=graph_fixture(); a,b,c=[s["id"] for s in g["sentences"]]
    g["purification"]={"annotations":[
      {"id":"header","sentence_id":a,"mandatory_context":False,"scope":{"doc_id":"d01"},"anchor_sentence_ids":[],"anchor_keyword_ids":["keyword:fwb"]},
      {"id":"call","sentence_id":c,"mandatory_context":True,"scope":{"doc_id":"d01","application":"functional_scope","sentence_ids":[b,c]},"anchor_sentence_ids":[b],"anchor_keyword_ids":[]}],
      "keyword_anchors":[{"id":"keyword:fwb","keyword":"FWB","annotation_ids":["header"],"active_sentence_ids":[]}]}
    r=execute_ui_state(tmp_path,g,"renderKeywordAnnotations('keyword:fwb');return {detail:textOf($('detail'))};")
    assert "Yeah." not in r["detail"]


def test_edited_world_labels_and_conditional_effect_rows_are_explicit(tmp_path):
    g=graph_fixture()
    g["worlds"][0].update(cohort="functional_text_counterfactual",variant_id="10",kind="functional_counterfactual",edits=[{"sentence_id":"s","old_text":"Yes","new_text":"I understand"}])
    g["effects"]=[dict(g["effects"][0],cohort="functional_text_counterfactual",fixed_factor_states={"refinement":"on"}),
                  dict(g["effects"][0],cohort="functional_text_counterfactual",fixed_factor_states={"refinement":"off"})]
    r=execute_ui_state(tmp_path,g,"$('probe').value='p1';renderProbe();return {buttons:textOf($('world-buttons')),rows:textOf($('effect-rows'))};")
    assert "edit / 10" in r["buttons"] and "Original" not in r["buttons"]
    assert "refinement=on" in r["rows"] and "refinement=off" in r["rows"]
