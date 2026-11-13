"""ICL-first document-to-graph orchestration with fixed experimental protocols."""
from __future__ import annotations
import json
import sqlite3
from pathlib import Path
from typing import Any
from pydantic import ValidationError
from .artifacts import RunStore,canonical,fingerprint,now,export_graph
from .config import load_config,resolve_prompts_dir
from .contracts import Document,STAGE_MODELS
from .providers import make_provider,ProviderError,ProviderResponseError
from .cooccurrence import count_cooccurrence,residual_cooccurrence
from .experiments import (
    segment_document,ground_units,source_coverage,preserve_unparsed_spans,complete_probe,validate_control,
    build_world,plan_families,response_payload,response_issues,response_agrees,
    unknown_response,compute_effects,combine_blind_responses,
)

class StageError(RuntimeError):
    pass

class BackendBudgetExceeded(StageError):
    pass

def validate_prompts(directory:Path)->dict:
    result={}
    for task in STAGE_MODELS:
        path=directory/(task+".md")
        text=path.read_text(encoding="utf-8")
        if not text.strip() or not text.isascii():
            raise ValueError(f"Prompt {task} must be maintained as nonempty ASCII English text")
        result[task]={"sha256":fingerprint(text),"path":str(path.resolve()),"characters":len(text)}
    return result

class Pipeline:
    def __init__(self,config_path:Path,output:Path,overrides:list[str]|None=None,env:dict|None=None,providers_override:dict|None=None):
        self.config_path=config_path.resolve()
        self.config=load_config(self.config_path,overrides)
        self.prompt_dir=resolve_prompts_dir(self.config_path,self.config)
        self.prompt_manifest=validate_prompts(self.prompt_dir)
        self.prompts={task:(self.prompt_dir/(task+".md")).read_text(encoding="utf-8") for task in STAGE_MODELS}
        from .tuning import describe_designs
        designs=describe_designs()
        self.providers={}
        for slot in ("primary","reviewer","escalation"):
            if slot=="reviewer" and not self.config.review.blind_judgment:continue
            if slot=="escalation" and self.config.review.escalation!="whole_family":continue
            model=getattr(self.config.models,slot)
            if providers_override and slot in providers_override:self.providers[slot]=providers_override[slot]
            elif model is not None:self.providers[slot]=make_provider(model,env)
        self.store=RunStore(output)
        self.calls=0;self.cache_hits=0;self.tokens={};self.review_items=[];self.issues=[];self.used_slots=set()
        self.cache=sqlite3.connect(self.store.path/"cache.sqlite")
        self.cache.execute("CREATE TABLE requests (cache_key TEXT PRIMARY KEY, result TEXT NOT NULL)")
        self.store.write("config_snapshot.json",self.config.model_dump(mode="json"))
        self.store.write("prompt_manifest.json",self.prompt_manifest)
        self.store.write("adjustable_designs.json",designs)
        self.store.write("implementation_snapshot.json",{p.name:fingerprint(p.read_text(encoding="utf-8")) for p in Path(__file__).parent.glob("*.py")})
        for task,text in self.prompts.items():
            path=self.store.path/"prompts"/(task+".md");path.parent.mkdir(exist_ok=True);path.write_text(text,encoding="utf-8")
        identities={slot:provider.identity for slot,provider in self.providers.items()}
        used_slots=["primary"]+(["reviewer"] if self.config.review.blind_judgment else [])
        kinds={self.providers[s].synthetic for s in used_slots}
        mode="synthetic_rules" if kinds=={True} else ("live_llm" if kinds=={False} else "mixed")
        independence="single_judge_no_blind_review" if not self.config.review.blind_judgment else ("not_applicable_synthetic" if mode=="synthetic_rules" else ("same_model_blind_requests" if identities["primary"]==identities.get("reviewer") else "configured_distinct_models_not_ground_truth"))
        self.store.save_manifest(execution_mode=mode,providers=identities,review_independence=independence,
                                 config_path=str(self.config_path),config_fingerprint=fingerprint(self.config.model_dump(mode="json")),
                                 prompt_manifest=self.prompt_manifest,
                                 budget_scope="max_backend_calls bounds complete() invocations; configured HTTP retries are counted separately.",
                                 quality_claim="No natural-corpus quality or noninferiority established.")
        self.base_protocol=self.protocol(("primary","reviewer") if self.config.review.blind_judgment else ("primary",))

    def protocol(self,slots:tuple[str,...])->str:
        return fingerprint({"slots":[(s,self.providers[s].identity) for s in slots],"judge_prompt":self.prompt_manifest["judge"],
                            "model_settings":[(s,getattr(self.config.models,s).model_dump(mode="json") if getattr(self.config.models,s) else None) for s in slots],
                            "response_schema":STAGE_MODELS["judge"].model_json_schema(),
                            "review":self.config.review.model_dump(mode="json"),"quality":self.config.quality.model_dump(mode="json"),
                            "restricted_rule_checker":"explicit_target_pairs_v1"})

    def call(self,task:str,payload:dict,slot:str="primary")->dict:
        model=STAGE_MODELS[task]
        schema=model.model_json_schema()
        prompt=self.prompts[task]+"\n\nReturn one JSON object matching this exact output schema:\n"+json.dumps(schema,ensure_ascii=True)
        if len(prompt)+len(canonical(payload))>self.config.execution.max_input_chars:
            raise StageError("Task prompt plus serialized input exceeds character budget; no truncation was applied")
        provider=self.providers[slot]
        key=fingerprint({"task":task,"slot":slot,"identity":provider.identity,"settings":getattr(self.config.models,slot).model_dump(mode="json") if getattr(self.config.models,slot) else None,
                         "prompt":prompt,"payload":payload})
        if self.config.execution.use_cache:
            cached=self.cache.execute("SELECT result FROM requests WHERE cache_key=?",(key,)).fetchone()
            if cached:
                self.cache_hits+=1
                self.store.append("request_log.jsonl",{"task":task,"slot":slot,"cache_key":key,"cache_hit":True})
                return json.loads(cached[0])
        last_error="No result"
        for attempt in range(self.config.review.max_structure_retries+1):
            if self.calls>=self.config.execution.max_backend_calls:raise BackendBudgetExceeded("Configured backend invocation budget exhausted")
            self.calls+=1
            event={"task":task,"slot":slot,"cache_key":key,"cache_hit":False,"attempt":attempt+1,"payload":payload}
            try:
                self.used_slots.add(slot)
                raw=provider.complete(task,payload,prompt)
                result=model.model_validate(raw).model_dump(mode="json")
                event.update(status="validated",response=result,usage=getattr(provider,"last_usage",{}))
                self.store.append("request_log.jsonl",event)
                for token,value in getattr(provider,"last_usage",{}).items():
                    self.tokens[token]=self.tokens.get(token,0)+value
                if self.config.execution.use_cache:
                    self.cache.execute("INSERT OR REPLACE INTO requests VALUES (?,?)",(key,canonical(result)));self.cache.commit()
                return result
            except (ValidationError,ProviderResponseError) as exc:
                last_error=type(exc).__name__
                if isinstance(exc,ValidationError):
                    event["validation_errors"]=exc.errors(include_input=False,include_context=False,include_url=False)
                event.update(status="invalid_output",error_type=last_error)
                self.store.append("request_log.jsonl",event)
            except ProviderError as exc:
                self.store.append("request_log.jsonl",{**event,"status":"provider_error","error":str(exc)})
                raise StageError(str(exc)) from None
        raise StageError(f"{task}/{slot} failed output validation after configured attempts ({last_error})")

    def stage(self,task:str,payload:dict,doc_id:str)->dict:
        result=self.call(task,payload)
        self.store.append(f"stages/{task}.jsonl",{"doc_id":doc_id,"result":result})
        return result

    def safe_judge(self,world:dict,probe:dict,source_complete:bool,slot:str)->dict:
        if not world["valid"]:return unknown_response("Invalid edit: "+"; ".join(world["violations"]))
        if probe["unresolved"]:return unknown_response("Unresolved probe contract: "+"; ".join(probe["unresolved"]))
        payload=response_payload(world,probe,source_complete)
        try:
            result=self.call("judge",payload,slot)
        except StageError as exc:
            return unknown_response(str(exc))
        issues=response_issues(result,world,probe)
        if self.config.quality.require_complete_evidence and not source_complete:
            issues.append("Source extraction/normalization coverage is unresolved")
        # For the explicitly supported synthetic grammar, verify semantic output
        # against current text, never against the independent evaluation gold file.
        supported_pairs={"allow_start(main_machine)":"forbid_start(main_machine)",
                         "allow_selftest(main_machine)":"forbid_selftest(main_machine)",
                         "allow_entry(person)":"forbid_entry(person)"}
        verification="evidence_ids_and_contract_only"
        if supported_pairs.get(probe["target"])==probe["opposing_target"]:
            from .synthetic import judge as restricted_judge
            checked=restricted_judge(payload)
            if not checked["unresolved"]:
                verification="restricted_english_rule_check"
                if any(result[c] is not None and result[c]!=checked[c] for c in ("support","refutation")):
                    issues.append("Current-text restricted rule checker disagrees with semantic response")
        self.store.append("verification_log.jsonl",{"world_id":world["world_id"],"slot":slot,"level":verification,"issues":issues})
        if issues:
            self.review_items.append({"world_id":world["world_id"],"slot":slot,"issues":issues})
            return unknown_response("; ".join(issues))
        return result

    def _document(self,document:dict)->tuple:
        doc=Document.model_validate(document).model_dump(mode="json")
        did=doc["doc_id"]
        if len(doc["text"])>self.config.execution.max_input_chars:raise StageError("Input exceeds configured character limit; no silent truncation")
        print(f"[document] {did}",flush=True)
        segments=segment_document(doc["text"]);self.store.append("documents.jsonl",doc)
        for seg in segments:self.store.append("segments.jsonl",{"doc_id":did,**seg})
        extracted=self.stage("extract",{"document":doc,"segments":segments},did)
        normalized=self.stage("normalize",{"document":doc,"segments":segments,"units":extracted["units"]},did)
        units=normalized["units"]
        if {u["unit_id"] for u in extracted["units"]}!={u["unit_id"] for u in units}:
            raise StageError("Normalization must retain all extracted unit IDs")
        spans,errors=ground_units(units,segments,doc["text"])
        if errors:raise StageError("; ".join(errors))
        coverage=source_coverage(spans,doc["text"])
        for unresolved in preserve_unparsed_spans(units,spans,segments,doc["text"]):
            self.store.append("unparsed_spans.jsonl",{"doc_id":did,**unresolved})
        complete=coverage>=1.0 and not extracted["unparsed"] and not any(u["unresolved"] or u["kind"]=="unresolved" for u in units)
        if coverage<self.config.quality.min_source_coverage:self.issues.append({"doc_id":did,"reason":"Source coverage below configured gate","coverage":coverage})
        tagged=[{"doc_id":did,**u,"source_start":spans[u["unit_id"]][0],"source_end":spans[u["unit_id"]][1]} for u in units]
        for row in tagged:self.store.append("units.jsonl",row)
        p_result=self.stage("probes",{"document":doc,"units":units},did)
        probes=[complete_probe(p,units) for p in p_result["probes"]]
        if not probes:raise StageError("No valid semantic probes were produced")
        if len({p["probe_id"] for p in probes})!=len(probes):raise StageError("Duplicate probe IDs")
        for p in probes:self.store.append("probes.jsonl",{"doc_id":did,**p})
        coocc=count_cooccurrence(segments,self.config.cooccurrence)
        self.store.rows(f"cooccurrence/{fingerprint(did)[:12]}.jsonl",coocc)
        candidates=self.stage("candidates",{"units":units,"probes":probes,"cooccurrence":coocc},did)["candidates"]
        if len({c["candidate_id"] for c in candidates})!=len(candidates):raise StageError("Duplicate candidate IDs")
        if any(c["probe_id"] not in {p["probe_id"] for p in probes} for c in candidates):raise StageError("Candidate references an unknown probe")
        for c in candidates:self.store.append("candidates.jsonl",{"doc_id":did,**c})
        if self.config.background.control_count:
            controls=self.stage("controls",{"document":doc,"units":units,"probes":probes,"control_count":self.config.background.control_count},did)["controls"]
            if len(controls)!=self.config.background.control_count:raise StageError("Control count differs from the configured frozen background")
        else:controls=[]
        if len({c["control_id"] for c in controls})!=len(controls):raise StageError("Duplicate background IDs")
        for control in controls:
            errors=validate_control(control,units)
            if errors:raise StageError("; ".join(errors))
            self.store.append("controls.jsonl",{"doc_id":did,**control})
        control_tables=[]
        full_source_probe={**probes[0],"fixed_units":[u["unit_id"] for u in units],"editable_units":[],"withhold_units":[]}
        for control in controls:
            control_world=build_world(doc,units,spans,full_source_probe,(),control)
            if not control_world["valid"]:raise StageError("Background has overlapping source edits")
            review=self.call("edit_review",{"world_id":control_world["world_id"],"operation":"replace","before_text":doc["text"],
                                             "after_text":control_world["text"],"edits":control_world["edits"],"evidence":control_world["evidence"],
                                             "contract":{"preserves":control["preserves"],"changes":control["changes"],"known_mismatches":control["mismatches"]}},
                             "reviewer" if self.config.review.blind_judgment else "primary")
            self.store.append("control_reviews.jsonl",{"doc_id":did,"control_id":control["control_id"],"review":review})
            if not review["valid"]:raise StageError("Background replacement failed semantic edit review")
            control_tables.append(count_cooccurrence(segment_document(control_world["text"]),self.config.cooccurrence))
        self.store.rows(f"cooccurrence/{fingerprint(did)[:12]}_residual.jsonl",residual_cooccurrence(coocc,control_tables))
        all_effects=[]; all_paths=[]; doccoverage=[]; tagged_probes=[]
        for probe in probes:
            pid=probe["probe_id"];print(f"[probe] {did}/{pid}",flush=True)
            families,masks,queued=plan_families(probe,candidates,self.config.sampling)
            for row in queued:self.store.append("unmeasured.jsonl",{"doc_id":did,**row})
            worlds={}; accepted={}; disputed=set(); real_count=0;valid_count=0
            for present in masks:
                for control in [None,*controls]:
                    cid=control["control_id"] if control else None
                    key=(tuple(present),cid)
                    world=build_world(doc,units,spans,probe,tuple(present),control)
                    if world["valid"]:
                        payload={"world_id":world["world_id"],"operation":"hide","before_text":world["baseline_text"],
                                 "after_text":world["text"],"edits":world["review_edits"],"evidence":world["evidence"]}
                        try:review=self.call("edit_review",payload)
                        except StageError as exc:review={"valid":False,"violations":[str(exc)],"unresolved":[]}
                        if not review["valid"]:
                            world["valid"]=False;world["violations"].extend(review["violations"]+review["unresolved"])
                    real_count+=1;valid_count+=int(world["valid"])
                    worlds[key]=world;self.store.append("worlds.jsonl",world)
                    left=self.safe_judge(world,probe,complete,"primary")
                    self.store.append("responses_A.jsonl",{"doc_id":did,"probe_id":pid,"world_id":world["world_id"],"present_units":list(present),"control_id":cid,"response":left})
                    right=left
                    if self.config.review.blind_judgment:
                        right=self.safe_judge(world,probe,complete,"reviewer")
                        self.store.append("responses_B.jsonl",{"doc_id":did,"probe_id":pid,"world_id":world["world_id"],"present_units":list(present),"control_id":cid,"response":right})
                    agree=response_agrees(left,right) and all(left[c] is not None for c in ("support","refutation"))
                    final=combine_blind_responses(left,right)
                    if not agree:disputed.add(key)
                    accepted[key]=final
                    record={"doc_id":did,"probe_id":pid,"world_id":world["world_id"],"present_units":list(present),"control_id":cid,"response":final,"protocol_id":self.base_protocol}
                    self.store.append("responses.jsonl",record)
                    for channel in ("support","refutation"):
                        for path in final[channel+"_paths"]:
                            all_paths.append({"doc_id":did,"probe_id":pid,"world_id":world["world_id"],"control_id":cid,"channel":channel,"protocol_id":self.base_protocol,"scope":"base_blind_protocol",**path})
            for family in families:
                keys=[(tuple(c["present_units"]),cid) for c in family["corners"] for cid in [None,*[c["control_id"] for c in controls]]]
                results=accepted;protocol=self.base_protocol
                if disputed.intersection(keys):
                    review={"doc_id":did,"probe_id":pid,"family_id":family["family_id"],"reason":"disputed_or_unresolved_corner","all_corner_keys":[[list(m),c] for m,c in keys]}
                    if self.config.review.escalation=="whole_family" and "escalation" in self.providers:
                        protocol=self.protocol(("escalation",));results={}
                        for key in keys:
                            results[key]=self.safe_judge(worlds[key],probe,complete,"escalation")
                            self.store.append("family_responses.jsonl",{"doc_id":did,"probe_id":pid,"family_id":family["family_id"],"world_id":worlds[key]["world_id"],
                                                                       "present_units":list(key[0]),"control_id":key[1],"response":results[key],"protocol_id":protocol})
                            for channel in ("support","refutation"):
                                for path in results[key][channel+"_paths"]:
                                    all_paths.append({"doc_id":did,"probe_id":pid,"world_id":worlds[key]["world_id"],"control_id":key[1],"channel":channel,
                                                      "protocol_id":protocol,"family_id":family["family_id"],"scope":"final_family_escalation",**path})
                        review["action"]="remeasured_entire_family"
                    else:review["action"]="unidentifiable_without_escalation"
                    review.update(protocol_id=protocol,world_ids=[worlds[k]["world_id"] for k in keys])
                    self.store.append("family_review.jsonl",review)
                all_effects.extend(compute_effects(did,probe,family,worlds,results,[c["control_id"] for c in controls],protocol))
            fraction=valid_count/real_count if real_count else 0.
            if fraction<self.config.quality.min_valid_world_fraction:self.issues.append({"doc_id":did,"probe_id":pid,"reason":"Valid-world fraction below configured gate","fraction":fraction})
            doccoverage.append({"doc_id":did,"probe_id":pid,"source_coverage":coverage,"source_complete":complete,
                                "planned_real_worlds":len(masks),"possible_real_worlds":2**len(probe["editable_units"]),
                                "valid_world_fraction":fraction,"planned_families":len(families),
                                "measured_families":len(families)-len({e["family_id"] for e in all_effects if e["probe_id"]==pid and e["status"]!="measured"}),"queued_candidates":len(queued),
                                "unresolved_worlds":len(disputed),"background_count":len(controls)})
            tagged_probes.append({"doc_id":did,**probe})
        if "audit" in self.config.stages.enabled:
            try:audit=self.stage("audit",{"document":doc,"units":units,"probes":probes,"candidates":candidates,"coverage":{"probes":doccoverage}},did)
            except StageError as exc:audit={"issues":[{"severity":"error","reason":str(exc),"unit_ids":[]}],"unmeasured_candidates":[]}
            if self.config.quality.fail_on_audit_error:
                for issue in audit["issues"]:
                    if issue["severity"]=="error":self.issues.append({"doc_id":did,**issue})
            for candidate in audit["unmeasured_candidates"]:
                self.store.append("unmeasured.jsonl",{"doc_id":did,**candidate,"status":"unmeasured","reason_unmeasured":"audit_requested_new_measurement"})
        return tagged,tagged_probes,all_effects,all_paths,doccoverage

    def run(self,documents:list[dict])->dict:
        try:
            ids=[d["doc_id"] for d in documents]
            if not documents or len(ids)!=len(set(ids)):raise StageError("Input documents must be nonempty and have distinct IDs")
            nodes=[];probes=[];effects=[];paths=[];coverage=[]
            for document in documents:
                u,p,e,w,c=self._document(document)
                nodes.extend(u);probes.extend(p);effects.extend(e);paths.extend(w);coverage.extend(c)
            self.store.rows("effects.jsonl",effects)
            self.store.rows("evidence_paths.jsonl",paths)
            self.store.rows("review_queue.jsonl",self.review_items)
            self.store.write("quality_issues.json",self.issues)
            summary={"probes":coverage,"source_nodes":len(nodes),"effect_records":len(effects),
                     "unidentifiable_effects":sum(e["status"]!="measured" for e in effects)}
            self.store.write("coverage.json",summary)
            kinds={self.providers[s].synthetic for s in self.used_slots}
            self.store.save_manifest(execution_mode="synthetic_rules" if kinds=={True} else ("live_llm" if kinds=={False} else "mixed"),
                                     used_provider_slots=sorted(self.used_slots),response_evaluation_scope="base blind protocol only; escalated effects and paths have separate family protocols")
            export_graph(self.store,nodes,probes,effects,paths,summary)
            needs_review=bool(self.issues or self.review_items or summary["unidentifiable_effects"] or any(c["unresolved_worlds"] for c in coverage))
            self.store.save_manifest(status="needs_review" if needs_review else "complete",completed_at=now(),
                                     backend_calls=self.calls,cache_hits=self.cache_hits,token_usage=self.tokens,
                                     http_attempts=sum(getattr(p,"total_http_attempts",0) for p in self.providers.values()),
                                     source_nodes=len(nodes),probes=len(probes),effect_records=len(effects),quality_issue_count=len(self.issues))
            return self.store.manifest
        except Exception as exc:
            self.store.save_manifest(status="failed",completed_at=now(),error_type=type(exc).__name__,error=str(exc),
                                     backend_calls=self.calls,cache_hits=self.cache_hits)
            raise
        finally:self.cache.close()

def run_pipeline(documents:list[dict],config_path:Path,output:Path,overrides:list[str]|None=None,env:dict|None=None,providers_override:dict|None=None)->dict:
    return Pipeline(config_path,output,overrides,env,providers_override).run(documents)

