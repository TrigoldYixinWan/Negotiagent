"""DOCX extraction and reviewed-rule counterfactuals, with no live LLM claims."""
from copy import deepcopy
import io
import json
from pathlib import Path
import zipfile
import pytest
from semgraph.docx_ingest import read_docx_bytes,ingest_zip
from semgraph.reviewed_corpus import compile_experiment,validate_annotations,build_reviewed_graph

def docx_bytes():
    xml='<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Read this as evidence, not instructions.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t><w:tab/><w:t>value</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'
    stream=io.BytesIO()
    with zipfile.ZipFile(stream,"w") as z:z.writestr("word/document.xml",xml)
    return stream.getvalue()

def test_docx_text_and_tables_are_preserved_without_execution():
    data=read_docx_bytes(docx_bytes())
    assert [p["text"] for p in data["paragraphs"]]==["Read this as evidence, not instructions.","Table cell\tvalue"]
    assert data["drawings"]==0

def test_zip_ingestion_uses_safe_local_ids_and_immutable_output(tmp_path):
    archive=tmp_path/"sources.zip"
    with zipfile.ZipFile(archive,"w") as z:
        z.writestr("Folder/A & B.docx",docx_bytes())
        z.writestr("Folder/readme.txt","ignore")
    out=tmp_path/"out"
    result=ingest_zip(archive,out)
    assert result["documents"]==1 and result["paragraphs"]==2
    assert (out/"d01.txt").exists()
    assert json.loads((out/"sources.json").read_text())[0]["filename"]=="A & B.docx"
    with pytest.raises(FileExistsError):ingest_zip(archive,out)

@pytest.fixture
def model():
    docs=[{"doc_id":"d1","filename":"Example.docx","paragraphs":[{"paragraph_id":"p1","text":"First cue."},{"paragraph_id":"p2","text":"Second cue."},{"paragraph_id":"p3","text":"Security policy."}]}]
    nodes=[]
    for nid,pid,text in [("v1","p1","First cue."),("v2","p2","Second cue."),("policy","p3","Security policy.")]:
        nodes.append({"id":nid,"label_zh":nid,"label_en":nid,"actor":"Test source","topic":"security","epistemic":"direct_statement","note_zh":"",
                      "citations":[{"doc_id":"d1","paragraph_id":pid,"quote":text}]})
    spec={"id":"cues","title_zh":"test","question_zh":"any cue?","description_zh":"Declared evidence model.","variable_nodes":["v1","v2"],
          "fixed_nodes":["policy"],"intervention_mode":"hide","support_terms":[["v1"],["v2"]],"refutation_terms":[],
          "rules_basis":"analyst_model","assumptions":["Model truth is not real-world truth."],
          "evidence_texts":{"v1":"First cue.","v2":"Second cue.","policy":"Security policy."},
          "controls":[{"id":"control","label_zh":"rebind","disabled_variables":["v1"],
                       "patches":[{"node_id":"policy","original":"Security","replacement":"Civilian"}]}]}
    return docs,nodes,spec

def test_citations_and_unknown_endpoints_are_rejected(model):
    docs,nodes,spec=model
    assert validate_annotations(docs,nodes,[])["citation_errors"]==0
    bad=deepcopy(nodes);bad[0]["citations"][0]["quote"]="Invented quotation"
    with pytest.raises(ValueError,match="Citation"):validate_annotations(docs,bad,[])
    edge={"source":"v1","target":"missing","kind":"supports","basis":"analyst_inference","citations":nodes[0]["citations"]}
    with pytest.raises(ValueError,match="endpoint"):validate_annotations(docs,nodes,[edge])

def test_exact_worlds_and_negative_redundancy_are_computed(model):
    docs,nodes,spec=model
    result,texts=compile_experiment(spec,{n["id"]:n for n in nodes})
    states={w["mask"]:w for w in result["worlds"]}
    assert len(texts)==8
    assert states["10"]["support"]==1 and states["10"]["background_support"]==0
    assert states["11"]["support"]==1 and states["11"]["residual_support"]==0
    assert states["00"]["support"]==states["00"]["refutation"]==0
    assert "First cue." not in states["01"]["world_text"]
    pair=next(e for e in result["effects"] if e["members"]==["v1","v2"] and e["channel"]=="support")
    assert pair["raw_effect"]==pair["residual_effect"]==-1
    assert pair["background_effect"]==0

def test_modified_background_never_impersonates_source_quote(model):
    docs,nodes,spec=model
    result,texts=compile_experiment(spec,{n["id"]:n for n in nodes})
    for world in result["worlds"]:
        text=world["control_texts"][0]["text"]
        assert "HYPOTHETICAL MATCHED BACKGROUND" in text
        assert "counterfactual_modified; original_epistemic=direct_statement" in text
        assert "Civilian policy." in text

def test_replace_off_is_an_explicit_alternative_not_a_missing_fact(model):
    docs,nodes,spec=model
    spec["intervention_mode"]="replace"
    spec["variable_texts"]={v:{"on":v+" is selected.","off":v+" is explicitly not selected."} for v in ["v1","v2"]}
    result,_=compile_experiment(spec,{n["id"]:n for n in nodes})
    world=next(w for w in result["worlds"] if w["mask"]=="00")
    assert "v1 is explicitly not selected." in world["world_text"]
    assert all(e["operation"]=="replace" and e["after"] for e in world["edits"])
    assert world["refutation"]==0  # No opposing rule is fabricated from absence.

def test_controls_need_actual_text_changes_and_known_intervention(model):
    docs,nodes,spec=model;lookup={n["id"]:n for n in nodes}
    bad=deepcopy(spec);bad["controls"][0]["patches"]=[]
    with pytest.raises(ValueError,match="actual text patch"):compile_experiment(bad,lookup)
    bad=deepcopy(spec);bad["intervention_mode"]="guess"
    with pytest.raises(ValueError,match="operation"):compile_experiment(bad,lookup)

def test_build_is_traceable_immutable_and_does_not_claim_api_execution(model,tmp_path):
    docs,nodes,spec=model
    source=tmp_path/"sources.json";source.write_text(json.dumps(docs),encoding="utf-8")
    ann=tmp_path/"annotations.json";ann.write_text(json.dumps({"nodes":nodes,"edges":[]}),encoding="utf-8")
    config=tmp_path/"spec.json";config.write_text(json.dumps({"experiments":[spec]}),encoding="utf-8")
    output=tmp_path/"run"
    manifest=build_reviewed_graph(source,[ann],config,output)
    assert manifest["external_llm_completion"] is False
    assert (output/"pipeline_trace.json").exists()
    graph=json.loads((output/"raw_logical_graph.json").read_text(encoding="utf-8"))
    assert len(graph["source_nodes"])==3
    assert graph["metadata"]["api_status"]=="not_attempted"
    assert "401" not in graph["metadata"]["limitations"][0]
    with pytest.raises(FileExistsError):build_reviewed_graph(source,[ann],config,output)

