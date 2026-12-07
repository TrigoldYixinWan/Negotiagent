"""Source-grounded reviewed-corpus graph and explicit counterfactual rule models.

This is not an API replay pretending to be model inference. Assistant-prepared
annotations and declared probe formulas are inputs; only citations, text edits
and finite differences are mechanically verified/executed here.
"""
from __future__ import annotations
from copy import deepcopy
from itertools import combinations,product
import json
from pathlib import Path
from .artifacts import fingerprint,write_json,write_jsonl
from .config import SamplingConfig
from .contracts import Response
from .experiments import plan_families,compute_effects
from .negotiation_ui import render_negotiation_ui

def validate_annotations(documents:list[dict],nodes:list[dict],edges:list[dict])->dict:
    source={(d["doc_id"],p["paragraph_id"]):p["text"] for d in documents for p in d["paragraphs"]}
    ids=[n["id"] for n in nodes]
    if len(ids)!=len(set(ids)):raise ValueError("Duplicate semantic node ID")
    covered=set();count=0
    for item in [*nodes,*edges]:
        citations=item.get("citations",[])
        if not citations:raise ValueError("Every claim/relation needs source citations")
        for cite in citations:
            key=(cite["doc_id"],cite["paragraph_id"])
            if key not in source or not cite["quote"] or cite["quote"] not in source[key]:
                raise ValueError(f"Citation does not match original paragraph: {key}")
            covered.add(key);count+=1
    for edge in edges:
        if edge["source"] not in ids or edge["target"] not in ids:raise ValueError("Unknown relation endpoint")
        if edge["basis"] not in ("explicit","analyst_inference"):raise ValueError("Unknown relation epistemic basis")
    return {"citation_checks":count,"citation_errors":0,"paragraphs_retained":len(source),
            "paragraphs_cited_in_annotations":len(covered),"documents_cited":len({d for d,p in covered}),
            "scope":"All source paragraphs retained; semantic annotation and interaction coverage are selected, not exhaustive."}

def evaluate_dnf(terms:list[list[str]],active:set[str])->int:
    return int(any(all(member in active for member in term) for term in terms))

def _score(experiment:dict,active:set[str],disabled:set[str])->dict:
    active=active-disabled
    response={}
    for channel in ("support","refutation"):
        terms=experiment.get(channel+"_terms",[])
        witnesses=[term for term in terms if all(member in active for member in term)]
        response[channel]=int(bool(witnesses))
        response[channel+"_paths"]=[{"unit_ids":list(term),"target":experiment["id"]+":"+channel} for term in witnesses]
    response.update(scope_checked=True,unresolved=[],coverage_status="complete_for_contract")
    return Response.model_validate(response).model_dump(mode="json")

def compile_experiment(spec:dict,node_lookup:dict)->tuple[dict,list[dict]]:
    experiment=deepcopy(spec)
    if experiment["intervention_mode"] not in ("hide","replace"):raise ValueError("Unknown intervention operation")
    variables=experiment["variable_nodes"]
    if not variables or len(set(variables))!=len(variables):raise ValueError("Distinct counterfactual variables required")
    if any(v not in node_lookup for v in variables):raise ValueError("Unknown counterfactual variable")
    for channel in ("support","refutation"):
        if any(not term or not set(term)<=set(variables) for term in experiment.get(channel+"_terms",[])):
            raise ValueError("DNF terms must use nonempty known variable sets")
    for nid,text in experiment["evidence_texts"].items():
        if nid not in node_lookup:raise ValueError("Unknown evidence card")
        node=node_lookup[nid]
        if node["epistemic"]!="analyst_hypothesis" and not any(text in c["quote"] for c in node["citations"]):
            raise ValueError("Evidence card text must be an exact source excerpt")
    base_cards=deepcopy(experiment["evidence_texts"])
    controls=experiment["controls"]
    if len({c["id"] for c in controls})!=len(controls):raise ValueError("Duplicate matched background")
    control_cards={}
    for control in controls:
        if not control["patches"]:raise ValueError("A matched background needs an actual text patch")
        changed=deepcopy(base_cards)
        if not set(control["disabled_variables"])<=set(variables):raise ValueError("Unknown control binding")
        for patch in control["patches"]:
            nid=patch["node_id"]
            if experiment["intervention_mode"]=="replace" and nid in variables:
                raise ValueError("Background edits to replacement-state variables need an explicit state-text mapping")
            if nid not in changed or changed[nid].count(patch["original"])!=1 or patch["original"]==patch["replacement"]:
                raise ValueError("Control patch must uniquely change a known card excerpt")
            changed[nid]=changed[nid].replace(patch["original"],patch["replacement"],1)
        control_cards[control["id"]]=changed
    full_texts=[];world_map={};results={};world_rows=[]
    fixed=experiment.get("fixed_nodes",[])
    def render(cards,active,control_id=None):
        lines=["Evidence scope: selected reviewed cards for "+experiment["id"]+"; not the complete source corpus.",
               "Execution: declared rule-model sensitivity, not a live LLM judgment."]
        if control_id:lines.insert(0,"HYPOTHETICAL MATCHED BACKGROUND: "+control_id+". Modified cards below are not original source statements.")
        def status(nid):
            original=node_lookup[nid]["epistemic"]
            return "counterfactual_modified; original_epistemic="+original if cards[nid]!=base_cards[nid] else original
        for nid in fixed:
            lines.append("["+nid+" | "+node_lookup[nid]["actor"]+" | "+status(nid)+"] "+cards[nid])
        for nid in variables:
            if experiment["intervention_mode"]=="replace":
                text=experiment["variable_texts"][nid]["on" if nid in active else "off"]
                lines.append("["+nid+" | hypothetical scenario] "+text)
            elif nid in active:
                lines.append("["+nid+" | "+node_lookup[nid]["actor"]+" | "+status(nid)+"] "+cards[nid])
        return "\n".join(lines)
    for bits in product((0,1),repeat=len(variables)):
        active={v for v,b in zip(variables,bits) if b}; present=tuple(sorted(active));mask="".join(map(str,bits))
        real_text=render(base_cards,active); response=_score(experiment,active,set())
        wid="rw_"+fingerprint({"experiment":experiment["id"],"mask":mask,"text":real_text})[:18]
        world_map[(present,None)]={"world_id":wid};results[(present,None)]=response
        backgrounds=[];bs=[];br=[]
        for control in controls:
            cid=control["id"];text=render(control_cards[cid],active,cid)
            score=_score(experiment,active,set(control["disabled_variables"]))
            cwid="cw_"+fingerprint({"experiment":experiment["id"],"mask":mask,"control":cid,"text":text})[:18]
            world_map[(present,cid)]={"world_id":cwid};results[(present,cid)]=score
            backgrounds.append({"control_id":cid,"world_id":cwid,"text":text,"support":score["support"],"refutation":score["refutation"]})
            bs.append(score["support"]);br.append(score["refutation"])
            full_texts.append({"experiment_id":experiment["id"],"mask":mask,"kind":"matched_background","control_id":cid,"world_id":cwid,"text":text,"response":score})
        bg_s=sum(bs)/len(bs) if bs else None; bg_r=sum(br)/len(br) if br else None
        edits=[]
        for nid,b in zip(variables,bits):
            if not b:
                before=experiment.get("variable_texts",{}).get(nid,{}).get("on",base_cards.get(nid,""))
                after=experiment.get("variable_texts",{}).get(nid,{}).get("off","") if experiment["intervention_mode"]=="replace" else ""
                edits.append({"node_id":nid,"operation":experiment["intervention_mode"],"before":before,"after":after})
        row={"mask":mask,"world_id":wid,"present_nodes":sorted(active),"support":response["support"],"refutation":response["refutation"],
             "background_support":bg_s,"background_refutation":bg_r,
             "residual_support":response["support"]-bg_s if bg_s is not None else None,
             "residual_refutation":response["refutation"]-bg_r if bg_r is not None else None,
             "world_text":real_text,"control_texts":backgrounds,"edits":edits,
             "notes_zh":experiment.get("world_notes",{}).get(mask,experiment["description_zh"])}
        world_rows.append(row)
        full_texts.append({"experiment_id":experiment["id"],"mask":mask,"kind":"raw","world_id":wid,"text":real_text,"response":response})
    probe={"probe_id":experiment["id"],"target":experiment["id"]+":support","opposing_target":experiment["id"]+":refutation",
           "editable_units":variables,"fixed_units":fixed,"withhold_units":[]}
    candidates=[{"candidate_id":experiment["id"]+"_"+"_".join(group),"probe_id":experiment["id"],"members":list(group),"reason":"Declared reviewed-corpus interaction group"} for k in range(1,min(3,len(variables))+1) for group in combinations(variables,k)]
    families,_,queued=plan_families(probe,candidates,SamplingConfig(max_order=3,contexts=["empty","full"],max_real_worlds_per_probe=64,max_candidates_per_probe=64))
    if queued:raise ValueError("Reviewed example unexpectedly exceeded declared complete-family budget")
    effects=[];protocol=fingerprint({"model":spec,"origin":"assistant_reviewed_rule_model_v1"})
    for family in families:
        for effect in compute_effects("FWB",probe,family,world_map,results,[c["id"] for c in controls],protocol):
            effect.update(operation=experiment["intervention_mode"],context=effect["context_visible"],scoring_origin="declared_rule_model_not_live_llm")
            effects.append(effect)
    experiment["worlds"]=world_rows;experiment["effects"]=effects;experiment["protocol_id"]=protocol
    experiment["scoring_origin"]="declared_rule_model_not_live_llm"
    return experiment,full_texts

def build_reviewed_graph(sources_path:Path,annotation_paths:list[Path],spec_path:Path,output:Path)->dict:
    if output.exists():raise FileExistsError("Choose a new immutable corpus-run directory")
    documents=json.loads(sources_path.read_text(encoding="utf-8"))
    annotations=[json.loads(p.read_text(encoding="utf-8")) for p in annotation_paths]
    specs=json.loads(spec_path.read_text(encoding="utf-8"))
    nodes=[n for a in annotations for n in a["nodes"]]+specs.get("additional_nodes",[])
    edges=[e for a in annotations for e in a["edges"]]+specs.get("additional_edges",[])
    for i,edge in enumerate(edges,1):edge["id"]=f"e{i:03d}"
    coverage=validate_annotations(documents,nodes,edges)
    lookup={n["id"]:n for n in nodes}
    experiments=[];text_rows=[]
    for spec in specs["experiments"]:
        experiment,texts=compile_experiment(spec,lookup);experiments.append(experiment);text_rows.extend(texts)
    metadata={"title":"FWB Negotiation Corpus Logical Graph","documents_count":len(documents),
              "annotation_mode":specs.get("annotation_origin","reviewed_annotations"),"scoring_mode":"explicit_source_grounded_rule_sensitivity_not_live_LLM",
              "api_status":specs.get("api_status","not_attempted"),"raw_claims":len(nodes),"raw_relations":len(edges),
              "limitations":[("External API authentication returned 401; semantic structuring came from the current assistant rather than a blind external model judgment." if specs.get("api_status")==401 else "This run uses reviewed annotations and a declared rule model rather than a blind external LLM judgment."),
                             "Numbers reflect text sensitivity under the declared rule model, not real-world causal effects, risk probabilities, or negotiation success rates.",
                             "Full source text is preserved; raw argument edges and hypothetical models remain separate, and undeclared edges do not auto-execute.",
                             "Matched background context interrupts only the specified bindings and should not be interpreted as subtracting all general linguistic priors.",
                             "A zero score means the current model did not trigger that channel, not that the opposite conclusion holds."]}
    source_nodes=[{"id":d["doc_id"]+":"+p["paragraph_id"],"kind":"source_paragraph","doc_id":d["doc_id"],"filename":d["filename"],**p} for d in documents for p in d["paragraphs"]]
    source_links=[{"source":n["id"],"target":c["doc_id"]+":"+c["paragraph_id"],"kind":"cites"} for n in nodes for c in n["citations"]]
    graph={"schema_version":"FWB-reviewed-1","metadata":metadata,"documents":documents,"nodes":nodes,"edges":edges,
           "source_nodes":source_nodes,"source_links":source_links,"experiments":experiments,"coverage":coverage}
    output.mkdir(parents=True)
    write_json(output/"raw_logical_graph.json",graph)
    write_json(output/"counterfactual_spec.json",specs)
    write_json(output/"source_annotations.json",annotations)
    write_json(output/"pipeline_trace.json",{"steps":[
        {"step":"DOCX ingestion","mode":"OOXML text extraction","documents":len(documents)},
        {"step":"ICL source annotation","mode":metadata["annotation_mode"],"external_api_completion":False},
        {"step":"Source grounding","mode":"exact original-paragraph substring checks",**coverage},
        {"step":"Counterfactual text construction","mode":"declared hide/replacement cards and fixed controls","rendered_texts":len(text_rows)},
        {"step":"Response measurement","mode":"declared rule model, not live LLM"},
        {"step":"Finite differences","mode":"semgraph.experiments.plan_families + compute_effects"},
        {"step":"Raw graph and minimal UI","mode":"source/claim/argument/experiment provenance retained"}]})
    write_json(output/"coverage.json",coverage)
    write_jsonl(output/"counterfactual_worlds.jsonl",text_rows)
    write_jsonl(output/"effects.jsonl",[e for experiment in experiments for e in experiment["effects"]])
    render_negotiation_ui(output/"index.html",graph)
    summary={"status":"complete_reviewed_rule_sensitivity","documents":len(documents),"source_paragraphs":len(source_nodes),
             "claim_nodes":len(nodes),"argument_edges":len(edges),"experiments":len(experiments),
             "rendered_counterfactual_texts":len(text_rows),"effect_records":sum(len(e["effects"]) for e in experiments),
             "execution_mode":metadata["scoring_mode"],"external_llm_completion":False,
             "source_grounding":coverage,"prompts_language":"English",
             "input_fingerprints":{"sources":fingerprint(documents),"annotations":fingerprint(annotations),"spec":fingerprint(specs)}}
    write_json(output/"manifest.json",summary)
    return summary

