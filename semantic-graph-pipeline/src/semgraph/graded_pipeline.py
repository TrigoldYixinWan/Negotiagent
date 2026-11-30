"""Agent A: complete tier ledgers, explicit real-model jobs and graph revisions."""
from __future__ import annotations

from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from copy import deepcopy
from itertools import combinations
import json
from pathlib import Path
import shutil
import sqlite3
import time
import zipfile

import yaml

from .artifacts import fingerprint, read_jsonl, write_json, write_jsonl
from .docx_ingest import ingest_zip, read_docx_bytes
from .hierarchy import build_hierarchy
from .graded_argument_instances import project_argument_instances
from .graded_backend import CodexCliBackend, execution_summary
from .graded_extraction import (build_extraction_tasks, validate_extraction,
                                build_relation_tasks, validate_relations,
                                EXTRACTION_SCHEMA, RELATION_SCHEMA,
                                build_function_speaker_tasks, validate_function_speakers, FUNCTION_SPEAKER_SCHEMA)
from .graded_matching import build_matching_tasks, validate_lexicon, missing_lexicon_terms, enumerate_candidates, merge_lexicon_parts, extend_function_candidates, LEXICON_SCHEMA, _key
from .graded_matching import _pair_id
from .graded_counterfactual import (construction_task, validate_constructions, review_task, apply_reviews,
                                     CONSTRUCTION_SCHEMA, REVIEW_SCHEMA, _render)
from .graded_ui import render_graded_ui

TIERS={"within_paragraph":"paragraph","same_doc_cross_paragraph":"document","cross_document":"corpus"}


class GradedManager:
    def __init__(self,config_path:Path):
        self.config_path=config_path.resolve();self.cfg=yaml.safe_load(config_path.read_text(encoding="utf-8"))
        self.run=(config_path.parent/self.cfg["run_dir"]).resolve()
        self.prompts=(config_path.parent/self.cfg["prompt_dir"]).resolve()
        self.run.mkdir(parents=True,exist_ok=True)
        self.last_publish=0.

    def backend(self,role):
        model=self.cfg["models"][role]
        return CodexCliBackend(self.run/"model_calls",role,model["effort"],model["model"],self.cfg["execution"]["timeout_seconds"])

    def event(self,kind,**data):
        with (self.run/"a_events.jsonl").open("a",encoding="utf-8") as f:
            f.write(json.dumps({"event":kind,"time_unix":time.time(),**data},ensure_ascii=False)+"\n")

    def prepare(self):
        if self.cfg.get("schema_version")!="graded-1":raise ValueError("Unknown graded schema")
        m=self.cfg["matching"]
        if m["minimum_shared_concepts"]!=1 or m["top_k"] is not None or m["include_all_within_paragraph"] is not True:
            raise ValueError("This run must retain all paragraph pairs and every shared-concept match without top-k")
        approved={"B":{"model":"gpt-6-sol","effort":"medium"},"C":{"model":"gpt-6-sol","effort":"medium"},"D":{"model":"gpt-6-sol","effort":"low"}}
        if self.cfg["models"]!=approved:raise ValueError("Model routes differ from this run's explicitly approved B/C/D policy")
        if not (self.run/"hierarchy.json").exists():
            ingest_zip(Path(self.cfg["archive"]),self.run/"sources",preserve_whitespace=True,include_empty=True)
            docs=json.loads((self.run/"sources/sources.json").read_text(encoding="utf-8"))
            write_json(self.run/"hierarchy.json",build_hierarchy(docs,"en"))
        self.h=json.loads((self.run/"hierarchy.json").read_text(encoding="utf-8"))
        recorded=json.loads((self.run/"sources/sources.json").read_text(encoding="utf-8"))
        with zipfile.ZipFile(self.cfg['archive']) as archive:
            members=[i for i in archive.infolist() if i.filename.lower().endswith('.docx') and not i.is_dir()]
            if [i.filename for i in members]!=[d['archive_path'] for d in recorded]:
                raise ValueError('Archive document inventory changed; use a fresh run')
            for member,doc in zip(members,recorded):
                parsed=read_docx_bytes(archive.read(member),preserve_whitespace=True,include_empty=True)
                if any(parsed[k]!=doc[k] for k in parsed):raise ValueError('Archive source content changed; use a fresh run')
        if build_hierarchy(recorded,'en')!=self.h:raise ValueError('Hierarchy differs from recorded sources')
        self.check_review_protocol(allow_create=False)
        write_json(self.run/"config.json",self.cfg)
        shutil.copytree(self.prompts,self.run/"prompts",dirs_exist_ok=True)
        self.event("source_ready",coverage=self.h["coverage"])
        return self.h["coverage"]

    def check_review_protocol(self,allow_create=False):
        snapshot={"context_protocol":"functional-actor-evidence-v2","archive":self.cfg["archive"],"hierarchy":self.h,"models":self.cfg["models"],"matching":self.cfg["matching"],
                  "relation_batch_size":self.cfg["execution"]["relation_batch_size"],
                  "prompts":{p.name:p.read_text(encoding="utf-8") for p in sorted(self.prompts.glob('*.md'))},
                  "relation_schema":RELATION_SCHEMA,"construction_schema":CONSTRUCTION_SCHEMA,"review_schema":REVIEW_SCHEMA}
        path=self.run/"review_protocol.json"
        if path.exists() and json.loads(path.read_text(encoding="utf-8"))!=snapshot:
            raise ValueError("Source, prompt, schema, matching or model protocol changed; fork a fresh run before reusing reviewed ledgers")
        if allow_create and not path.exists():write_json(path,snapshot)

    def verify_live_artifact(self,role,result,stage_prompt,expected_sentences):
        def contexts(value):
            if isinstance(value,dict):
                for name in ("sentences","source_sentences","document_context"):
                    if isinstance(value.get(name),list):
                        rows=value[name]
                        if rows and all(isinstance(r,dict) and 'sentence_id' in r and 'text' in r for r in rows):
                            yield {r["sentence_id"]:r["text"] for r in rows}
                for item in value.values():yield from contexts(item)
            elif isinstance(value,list):
                for item in value:yield from contexts(item)
        prompt=(self.prompts/stage_prompt).read_text(encoding="utf-8")
        for path in (self.run/"model_calls"/role).glob('*/result.json'):
            if json.loads(path.read_text(encoding="utf-8"))!=result:continue
            request=json.loads((path.parent/'request.json').read_text(encoding="utf-8"))
            if request['model']!=self.cfg['models'][role]['model'] or request['reasoning_effort']!=self.cfg['models'][role]['effort'] or request['prompt']!=prompt:continue
            if any(c==expected_sentences for c in contexts(request['input'])):return
        raise ValueError("Stage checkpoint has no matching live result under the current source/prompt/model protocol")

    def load_extraction(self):
        extraction=json.loads((self.run/"extraction.json").read_text(encoding="utf-8"))
        checked=validate_extraction(self.h,extraction['documents'])
        raw_documents=[]
        for doc in extraction['documents']:
            raw=json.loads((self.run/'b_extraction_raw'/(doc['doc_id']+'.json')).read_text(encoding='utf-8'))
            raw_documents.append(raw)
            expected={n['id']:n['text'] for n in self.h['nodes'] if n['type']=='sentence' and n['doc_id']==doc['doc_id']}
            self.verify_live_artifact('B',raw,'agent_b_extract.md',expected)
        if validate_extraction(self.h,raw_documents)!=checked:
            raise ValueError("Normalized extraction differs from its authenticated raw model results")
        return checked

    def load_matching(self,extraction):
        raw=json.loads((self.run/'c_lexicon_raw.json').read_text(encoding='utf-8'))
        validate_lexicon(extraction,raw)
        expected={n['id']:n['text'] for n in self.h['nodes'] if n['type']=='sentence'}
        manifest_path=self.run/'c_lexicon_provenance.json'
        if manifest_path.exists():
            manifest=json.loads(manifest_path.read_text(encoding='utf-8'))
            base=json.loads((self.run/manifest['base_result']).read_text(encoding='utf-8'))
            self.verify_live_artifact('C',base,'agent_c_match.md',expected)
            parts=[]
            for item in manifest['parts']:
                result=json.loads((self.run/item['result_path']).read_text(encoding='utf-8'))
                self.verify_live_artifact('C',result,'agent_c_match.md',expected)
                parts.append({'requested_terms':item['requested_terms'],'response':result})
            if merge_lexicon_parts(extraction,base,parts)!=raw:raise ValueError('Merged C lexicon differs from verified live parts')
        else:self.verify_live_artifact('C',raw,'agent_c_match.md',expected)
        cached=json.loads((self.run/'matching.json').read_text(encoding='utf-8'))
        if cached!=self.derive_matches(extraction,raw):raise ValueError("Matching checkpoint differs from the current source and verified C lexicon")
        return cached

    def function_speakers(self,extraction):
        tasks=build_function_speaker_tasks(self.h,extraction,batch_size=10000)
        rawdir=self.run/'b_function_speakers_raw';rawdir.mkdir(exist_ok=True)
        write_jsonl(self.run/'b_function_speaker_tasks.jsonl',tasks)
        def one(task):
            did=task['doc_id'];path=rawdir/(did+'.json')
            mini={'nodes':[n for n in self.h['nodes'] if n.get('doc_id')==did or n.get('id')==did]}
            subset={'sentences':[s for s in extraction['sentences'] if s['sentence_id'].startswith(did+':')]}
            if path.exists():raw=json.loads(path.read_text(encoding='utf-8'))
            else:
                def check(value):validate_function_speakers(mini,subset,value);return value
                raw=self.invoke('B','function_speakers',task,'agent_b_function_speakers.md',FUNCTION_SPEAKER_SCHEMA,check)
                write_json(path,raw)
            validate_function_speakers(mini,subset,raw)
            self.verify_live_artifact('B',raw,'agent_b_function_speakers.md',{r['sentence_id']:r['text'] for r in task['document_context']})
            return raw
        with ThreadPoolExecutor(max_workers=self.cfg['execution']['extraction_workers']) as pool:
            raws=list(pool.map(one,tasks))
        checked=validate_function_speakers(self.h,extraction,raws)
        write_json(self.run/'function_speakers.json',checked)
        return checked

    def enrich_function_actors(self,extraction,speakers):
        enriched=deepcopy(extraction);lookup={r['function_id']:r for r in speakers['speakers']}
        for sentence in enriched['sentences']:
            for index,function in enumerate(sentence['functions']):
                fid='fn:'+sentence['sentence_id']+':'+str(index);actor=lookup[fid]
                function.update(function_id=fid,speaker=actor['speaker'],speaker_resolution=actor['status'],speaker_evidence=actor['evidence'])
        return enriched

    def derive_matches(self,extraction,lexicon):
        matches=enumerate_candidates(self.h,extraction,lexicon)
        for p in matches["pairs"]:
            p["matching_tier"]=p["tier"];p["tier"]=TIERS[p["tier"]]
            if p['tier']=='paragraph':p['question_template']='Assess every semantic relationship in this mandatory paragraph pair using complete paragraph/document context; no lexical match prerequisite.'
        for q in matches["queries"]:
            q["matching_tier"]=q["tier"];q["tier"]=TIERS[q["tier"]]
            if q['tier']=='paragraph':q['question_template']='Assess every semantic relationship in this mandatory paragraph pair using complete paragraph/document context; no lexical match prerequisite.'
        rank={"paragraph":0,"document":1,"corpus":2}
        matches["pairs"].sort(key=lambda p:(rank[p["tier"]],p["source"],p["target"]))
        matches["queries"].sort(key=lambda q:(rank[q["tier"]],q["source"],q["target"]))
        if self.cfg.get('matching',{}).get('include_function_binding_pairs',False):
            matches=extend_function_candidates(self.h,extraction,matches)
        return matches

    def invoke(self,role,task,payload,prompt_name,schema,validator):
        prompt=(self.prompts/prompt_name).read_text(encoding="utf-8")
        current=payload;error=None
        for attempt in range(self.cfg["execution"]["retries"]):
            try:
                result=self.backend(role).complete(task,current,prompt,schema)
                return validator(result)
            except Exception as exc:
                error=exc
                if isinstance(exc,ValueError) and 'result' in locals():
                    current={"original_task":payload,"previous_response":result,"validation_error":str(exc),
                             "repair_instruction":"Return the complete corrected response for every original item. Keep source wording and IDs exact."}
                time.sleep(min(1+attempt,3))
        raise RuntimeError(f"{role}/{task} failed after bounded retries: {type(error).__name__}: {error}") from error

    def extract(self):
        tasks=build_extraction_tasks(self.h);write_jsonl(self.run/"b_extraction_tasks.jsonl",tasks)
        rawdir=self.run/"b_extraction_raw";rawdir.mkdir(exist_ok=True)
        def one(task):
            path=rawdir/(task["doc_id"]+".json")
            mini={"nodes":[n for n in self.h["nodes"] if n.get("doc_id")==task["doc_id"] or n.get("id")==task["doc_id"] or n["type"]=="corpus"]}
            if path.exists():
                result=json.loads(path.read_text(encoding="utf-8"));validate_extraction(mini,[result])
                expected={n['id']:n['text'] for n in mini['nodes'] if n['type']=='sentence'}
                self.verify_live_artifact('B',result,'agent_b_extract.md',expected)
                return result
            def check(value):validate_extraction(mini,[value]);return value
            result=self.invoke("B","extract",task,"agent_b_extract.md",EXTRACTION_SCHEMA,check)
            write_json(path,result);return result
        results=[]
        with ThreadPoolExecutor(max_workers=self.cfg["execution"]["extraction_workers"]) as pool:
            futures={pool.submit(one,t):t for t in tasks}
            for future in as_completed(futures):
                r=future.result();results.append(r);self.event("B_document_parsed",doc_id=r["doc_id"],completed=len(results),total=len(tasks))
                print(f"B extraction {len(results)}/{len(tasks)}",flush=True)
        order={t["doc_id"]:i for i,t in enumerate(tasks)}
        extraction=validate_extraction(self.h,sorted(results,key=lambda r:order[r["doc_id"]]))
        write_json(self.run/"extraction.json",extraction);return extraction

    def matching(self,extraction):
        tasks=build_matching_tasks(extraction,batch_size=10000)
        tasks["source_sentences"]=[{"sentence_id":n["id"],"doc_id":n["doc_id"],"paragraph_id":n["parent_id"],"text":n["text"]} for n in self.h["nodes"] if n["type"]=="sentence"]
        tasks["source_documents"]=[{"doc_id":n["id"],"filename":n.get("filename",n["id"])} for n in self.h["nodes"] if n["type"]=="document"]
        write_json(self.run/"c_matching_tasks.json",tasks)
        if tasks["global_merge_required"]:raise ValueError("Vocabulary exceeds one global lexicon task; explicit global merge required")
        manifest=None
        lexicon=None
        if not tasks["batches"]:
            lexicon={"concepts":[],"unresolved_terms":[]}
        else:
            payload={"terms":tasks["batches"][0]["terms"],"source_sentences":tasks["source_sentences"],"source_documents":tasks["source_documents"],
                     "contract":"Cover every B term in one global semantic retrieval lexicon. Use actual sentence context for aliases and process neighbors; no term or candidate sampling."}
            prompt=(self.prompts/"agent_c_match.md").read_text(encoding="utf-8")
            model=self.cfg["models"]["C"]
            backend=self.backend("C")
            def live_path(task,input_payload,value):
                request={"task":task,"input":input_payload,"prompt":prompt,"schema":LEXICON_SCHEMA,
                         "model":model["model"],"reasoning_effort":model["effort"],"role":"C"}
                path=self.run/"model_calls"/"C"/fingerprint(request)[:24]/"result.json"
                request_path=path.parent/"request.json"
                if (not path.is_file() or not request_path.is_file()
                    or json.loads(request_path.read_text(encoding="utf-8"))!=request
                    or json.loads(path.read_text(encoding="utf-8"))!=value):
                    raise ValueError("C response lacks its exact authenticated result checkpoint")
                return path.relative_to(self.run).as_posix()
            current=payload;last=None;last_path=None;recoverable=None;errors=[]
            for attempt in range(self.cfg["execution"]["retries"]):
                result_path=None
                try:
                    result=backend.complete("global_keyword_matching",current,prompt,LEXICON_SCHEMA)
                    path=live_path("global_keyword_matching",current,result)
                    result_path=path
                    last,last_path=result,path
                    try:
                        omitted=missing_lexicon_terms(extraction,result)
                        if omitted:recoverable=(result,path,omitted)
                    except ValueError:pass
                    validate_lexicon(extraction,result)
                    lexicon=result
                    break
                except Exception as exc:
                    errors.append({"attempt":attempt+1,"result_path":result_path,"error":str(exc)})
                    if attempt+1==self.cfg["execution"]["retries"]:break
                    if isinstance(exc,ValueError) and last is not None:
                        current={"original_task":payload,"previous_response":last,"validation_error":str(exc),
                                 "repair_instruction":"Return the complete corrected response for every original item. Keep source wording and IDs exact."}
                    time.sleep(min(1+attempt,3))
            else:raise AssertionError("Unreachable C retry state")
            if lexicon is not None and errors:
                write_json(self.run/"c_matching_recovery.json",{"full_attempts":errors,
                           "recovery":"full_response_repair","accepted_result_path":last_path})
            if lexicon is None:
                if last is None:raise RuntimeError("C global keyword matching produced no model result")
                if recoverable is None:
                    write_json(self.run/"c_matching_recovery.json",{"full_attempts":errors,"recovery":"ineligible",
                               "reason":"No structurally valid partial C response was produced"})
                    raise RuntimeError("C global keyword matching failed without a structurally valid partial response")
                base,base_path,missing=recoverable
                parts=[];part_manifest=[]
                term_lookup={item["term"]:item for item in tasks["batches"][0]["terms"]}
                for offset in range(0,len(missing),100):
                    requested=missing[offset:offset+100]
                    correction={"terms":[term_lookup[t] for t in requested],
                        "source_sentences":tasks["source_sentences"],"source_documents":tasks["source_documents"],
                        "existing_concepts":base["concepts"],"existing_unresolved_terms":base["unresolved_terms"],
                        "previous_incremental_decisions":parts,
                        "contract":"Incremental C correction: decide ONLY the listed missing B terms. Existing inventory is context, not output to repeat. Reuse an existing concept ID when grounded, create a new grounded concept, or mark a term unresolved with a reason. Return both required arrays and no other terms."}
                    subset={"sentences":[{**row,"keywords":[k for k in row["keywords"] if _key(k["term"]) in requested]}
                                         for row in extraction["sentences"]]}
                    part=None;part_path=None;part_input=correction;part_error=None
                    for repair_attempt in range(self.cfg["execution"]["retries"]):
                        value=None
                        try:
                            value=backend.complete("global_keyword_matching_incremental",part_input,prompt,LEXICON_SCHEMA)
                            path=live_path("global_keyword_matching_incremental",part_input,value)
                            validate_lexicon(subset,value)
                            part,part_path=value,path
                            break
                        except Exception as exc:
                            part_error=exc
                            if repair_attempt+1==self.cfg["execution"]["retries"]:break
                            if isinstance(exc,ValueError) and value is not None:
                                part_input={"original_task":correction,"previous_response":value,
                                            "validation_error":str(exc),
                                            "repair_instruction":"Return only the complete corrected decision for every requested missing term. Keep exact B spellings and IDs."}
                            time.sleep(min(1+repair_attempt,3))
                    if part is None:
                        raise RuntimeError(f"C incremental correction failed after bounded retries: {part_error}") from part_error
                    parts.append({"requested_terms":requested,"response":part})
                    part_manifest.append({"result_path":part_path,"requested_terms":requested})
                lexicon=merge_lexicon_parts(extraction,base,parts)
                manifest={"schema_version":"c-incremental-provenance-1",
                          "merge_helper":"semgraph.graded_matching.merge_lexicon_parts",
                          "base_result":base_path,"parts":part_manifest,"merged_raw":"c_lexicon_raw.json",
                          "model":model["model"],"reasoning_effort":model["effort"],
                          "validation":validate_lexicon(extraction,lexicon)["coverage"]}
                write_json(self.run/"c_matching_recovery.json",{"full_attempts":errors,"recovery":"incremental",
                           "missing_terms":missing,"parts":part_manifest})
        write_json(self.run/"c_lexicon_raw.json",lexicon)
        if manifest is not None:write_json(self.run/"c_lexicon_provenance.json",manifest)
        else:(self.run/"c_lexicon_provenance.json").unlink(missing_ok=True)
        validated=validate_lexicon(extraction,lexicon);write_json(self.run/"lexicon.json",validated)
        matches=self.derive_matches(extraction,lexicon)
        write_json(self.run/"matching.json",matches);return matches

    def register(self,matches):
        db=sqlite3.connect(self.run/"a_query_ledger.sqlite3")
        db.execute("CREATE TABLE IF NOT EXISTS queries (pair_id TEXT PRIMARY KEY, sequence INTEGER, tier TEXT, query_json TEXT, relation_json TEXT, cf_json TEXT, status TEXT)")
        for i,q in enumerate(matches["queries"],1):
            if q['tier']=='paragraph':q={**q,'question_template':'Assess every semantic relationship in this mandatory paragraph pair using complete paragraph/document context; no lexical match prerequisite.'}
            q={**q,"a_plan_sequence":i,"status":"awaiting_relation"}
            old=db.execute("SELECT query_json FROM queries WHERE pair_id=?",(q["pair_id"],)).fetchone()
            if old and json.loads(old[0])!=q:raise ValueError("Existing query differs from current matching protocol; use a fresh run")
            db.execute("INSERT OR IGNORE INTO queries VALUES (?,?,?,?,NULL,NULL,'pending')",(q["pair_id"],i,q["tier"],json.dumps(q,ensure_ascii=False)))
        db.commit();self.normalize_validation_ids(db)
        self.event("A_queries_registered",queries=len(matches["queries"]));return db

    def normalize_validation_ids(self,db):
        changed=0
        for pid,raw in db.execute('SELECT pair_id,cf_json FROM queries WHERE cf_json IS NOT NULL').fetchall():
            cf=json.loads(raw);validation=cf.get('validation')
            if validation and validation['pair_id']!=pid:
                validation['batch_pair_id']=validation['pair_id'];validation['pair_id']=pid
                db.execute('UPDATE queries SET cf_json=? WHERE pair_id=?',(json.dumps(cf,ensure_ascii=False),pid));changed+=1
        if changed:
            db.commit();self.event('A_validation_ids_normalized',comparisons=changed)
        return changed

    def restore_comparison_contexts(self,db):
        """Restore rendered originals discarded by the initial unresolved-row bug."""
        lookup={n['id']:n for n in self.h['nodes'] if n['type']=='sentence'}
        docs={n['id']:n.get('filename',n['id']) for n in self.h['nodes'] if n['type']=='document'}
        count=0
        for pid,raw in db.execute('SELECT pair_id,cf_json FROM queries WHERE cf_json IS NOT NULL').fetchall():
            cf=json.loads(raw)
            if cf.get('edits') and not cf.get('original_text'):
                original=[{**lookup[s['sentence_id']],'text':s['text']} for s in cf['original_sentences']]
                if any(s['text']!=lookup[s['id']]['text'] for s in original):raise ValueError('Original comparison source changed')
                cf['original_text']=_render(original,docs)
                db.execute('UPDATE queries SET cf_json=? WHERE pair_id=?',(json.dumps(cf,ensure_ascii=False),pid));count+=1
        if count:
            db.commit();self.event('A_original_worlds_restored',count=count,reason='Deterministic re-render from retained original sentence records')
        return count

    def process_task(self,task,extraction):
        original_pairs=task["original_pairs"];aliases={f"P{i:04d}":p["pair_id"] for i,p in enumerate(original_pairs,1)}
        reverse={v:k for k,v in aliases.items()};alias_pairs=[{**p,"pair_id":reverse[p["pair_id"]]} for p in original_pairs]
        payload={k:v for k,v in task.items() if k!="original_pairs"}
        payload["pairs"]=[{**p,"pair_id":reverse[p["pair_id"]]} for p in payload["pairs"]]
        def relation_check(value):return validate_relations(self.h,alias_pairs,[value])["relations"]
        rr=self.invoke("B","relations",payload,"agent_b_relations.md",RELATION_SCHEMA,relation_check)
        dpayload=construction_task(self.h,alias_pairs,rr,extraction)
        def construction_check(value):return validate_constructions(self.h,alias_pairs,rr,extraction,value)
        cc=self.invoke("D","counterfactual_construct",dpayload,"agent_d_counterfactual.md",CONSTRUCTION_SCHEMA,construction_check)
        if any(c["status"]=="generated" for c in cc):
            def review_check(value):return apply_reviews(cc,value)
            cc=self.invoke("B","counterfactual_validate",review_task(cc),"agent_b_counterfactual_review.md",REVIEW_SCHEMA,review_check)
        pairs_by_alias={p["pair_id"]:p for p in alias_pairs}
        for r in rr:
            p=pairs_by_alias[r["pair_id"]];r.update(pair_id=aliases[r["pair_id"]],source=p["source"],target=p["target"],tier=p["tier"],
                resolution_status=r["status"],status="reviewed" if r["status"]=="resolved" else "unresolved",model="gpt-6-sol",reasoning_effort="medium")
            for secondary in r.get('additional_relations',[]):
                secondary.update(resolution_status=secondary['status'],status='reviewed' if secondary['status']=='resolved' else 'unresolved')
        for c in cc:
            actual=aliases[c["pair_id"]];c.update(pair_id=actual,cf_id="cf:"+actual)
            if 'validation' in c:
                c['validation']['batch_pair_id']=c['validation']['pair_id'];c['validation']['pair_id']=actual
            if not c['edits']:c["original_text"]=""  # Source text is retained once in hierarchy when no hypothetical world exists.
        return rr,cc

    def prime_paragraph_relations(self):
        groups={}
        for n in self.h["nodes"]:
            if n["type"]=="sentence":groups.setdefault(n["parent_id"],[]).append(n)
        pairs=[{"pair_id":_pair_id(a["id"],b["id"]),"source":a["id"],"target":b["id"],"tier":"paragraph"}
               for group in groups.values() for a,b in combinations(group,2)]
        pairs.sort(key=lambda p:(p["source"],p["target"]))
        tasks=build_relation_tasks(self.h,pairs,self.cfg["execution"]["relation_batch_size"])
        byid={p["pair_id"]:p for p in pairs}
        def one(task):
            originals=[byid[p["pair_id"]] for p in task["pairs"]]
            aliases={f"P{i:04d}":p["pair_id"] for i,p in enumerate(originals,1)};rev={v:k for k,v in aliases.items()}
            ap=[{**p,"pair_id":rev[p["pair_id"]]} for p in originals]
            payload={**task,"pairs":[{**p,"pair_id":rev[p["pair_id"]]} for p in task["pairs"]]}
            def check(value):return validate_relations(self.h,ap,[value])["relations"]
            rows=self.invoke("B","relations",payload,"agent_b_relations.md",RELATION_SCHEMA,check)
            return [{**r,"pair_id":aliases[r["pair_id"]]} for r in rows]
        results=[]
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures=[pool.submit(one,t) for t in tasks]
            for future in as_completed(futures):
                results.extend(future.result());write_jsonl(self.run/"b_paragraph_primed.jsonl",results)
                print(f"B exhaustive paragraph review {len(results)}/{len(pairs)}",flush=True)
        self.event("B_paragraph_relations_primed",pairs=len(results),universe=len(pairs))
        return {"reviewed":len(results),"universe":len(pairs),"note":"Mandatory paragraph initial pass. Only identical prompt/schema/input calls can be reused in later stages."}

    def review(self,extraction,matches):
        self.check_review_protocol(allow_create=True)
        db=self.register(matches);self.publish(db,matches,extraction,"reviewing")
        lookup={p["pair_id"]:p for p in matches["pairs"]}
        for tier in ("paragraph","document","corpus"):
            completed={r[0] for r in db.execute("SELECT pair_id FROM queries WHERE relation_json IS NOT NULL AND cf_json IS NOT NULL")}
            pending=[p for p in matches["pairs"] if p["tier"]==tier and p["pair_id"] not in completed]
            tasks=build_relation_tasks(self.h,pending,self.cfg["execution"]["relation_batch_size"])
            for t in tasks:t["original_pairs"]=[lookup[p["pair_id"]] for p in t["pairs"]]
            write_jsonl(self.run/("b_"+tier+"_tasks.jsonl"),tasks)
            with ThreadPoolExecutor(max_workers=self.cfg["execution"]["review_workers"]) as pool:
                futures={pool.submit(self.process_task,t,extraction):t for t in tasks}
                for future in as_completed(futures):
                    t=futures[future]
                    try:
                        rr,cc=future.result();cmap={c["pair_id"]:c for c in cc}
                        for r in rr:
                            db.execute("UPDATE queries SET relation_json=?,cf_json=?,status=? WHERE pair_id=?",(json.dumps(r,ensure_ascii=False),json.dumps(cmap[r["pair_id"]],ensure_ascii=False),"reviewed",r["pair_id"]))
                        db.commit();self.event("A_batch_imported",tier=tier,pairs=len(rr),task_id=t["task_id"])
                    except Exception as exc:
                        self.event("A_batch_pending",tier=tier,task_id=t["task_id"],error=str(exc))
                        print("PENDING "+t["task_id"]+": "+str(exc),flush=True)
                    counts=db.execute("SELECT COUNT(*) FROM queries WHERE tier=? AND relation_json IS NOT NULL AND cf_json IS NOT NULL",(tier,)).fetchone()[0]
                    print(f"A {tier}: {counts}/{sum(p['tier']==tier for p in matches['pairs'])}",flush=True)
                    if time.time()-self.last_publish>=self.cfg["execution"]["graph_refresh_seconds"]:self.publish(db,matches,extraction,"reviewing")
            self.publish(db,matches,extraction,"reviewing")
        pending=db.execute("SELECT COUNT(*) FROM queries WHERE relation_json IS NULL OR cf_json IS NULL").fetchone()[0]
        self.publish(db,matches,extraction,"complete_declared_candidate_set" if not pending else "pending_model_results")
        return {"pending":pending,"queries":len(matches["queries"])}

    def publish(self,db,matches,extraction,state):
        self.restore_comparison_contexts(db)
        rows=db.execute("SELECT sequence,tier,query_json,relation_json,cf_json FROM queries ORDER BY sequence").fetchall()
        queries=[];relations=[];cfs=[]
        for seq,tier,q,r,c in rows:
            query=json.loads(q);query["status"]="reviewed" if r is not None else "pending"
            queries.append(query)
            if r:relations.append(json.loads(r))
            if c:cfs.append(json.loads(c))
        for cf in cfs:
            if cf.get('validation') and cf['validation']['pair_id']!=cf['pair_id']:
                cf['validation']['batch_pair_id']=cf['validation']['pair_id'];cf['validation']['pair_id']=cf['pair_id']
        functions=[];analyses={s["sentence_id"]:s for s in extraction["sentences"]}
        speaker_rows=json.loads((self.run/'function_speakers.json').read_text(encoding='utf-8')) if (self.run/'function_speakers.json').exists() else {}
        speaker_map={r['function_id']:r for r in speaker_rows.get('speakers',[])}
        sentences=[]
        for node in (n for n in self.h["nodes"] if n["type"]=="sentence"):
            a=analyses[node["id"]];sentences.append({**node,"keywords":a["keywords"],"propositions":a["propositions"]})
            for i,f in enumerate(a["functions"]):
                fid="fn:"+node["id"]+":"+str(i);sp=speaker_map.get(fid,{})
                functions.append({**f,"function_id":fid,"source_sentence_id":node["id"],
                                  "speaker":sp.get('speaker','unknown'),"speaker_resolution":sp.get('status','unresolved'),"speaker_evidence":sp.get('evidence',[])})
        coverage={"source":{"documents":self.h["coverage"]["documents"],"paragraphs":self.h["coverage"]["paragraphs"],"sentences":len(sentences)}}
        for original,tier in TIERS.items():
            src=matches["coverage"]["tiers"][original];reviewed=sum(r["tier"]==tier for r in relations)
            coverage[tier]={"universe":src["eligible_universe"],"matched":src["matched_candidates"],"planned":src["matched_candidates"],
                            "reviewed":reviewed,"pending":src["matched_candidates"]-reviewed,"unmatched":src["unmatched_space"],
                            "unresolved":sum(r["tier"]==tier and r["status"]=="unresolved" for r in relations)}
            coverage[tier]['keyword_candidates']=src.get('keyword_candidates',src['matched_candidates'])
            coverage[tier]['functional_binding_additions']=src.get('functional_binding_additions',0)
            local_relations=[r for r in relations if r['tier']==tier]
            coverage[tier]['unresolved_any_claim']=sum(any(e['status']=='unresolved' for e in [r,*r.get('additional_relations',[])]) for r in local_relations)
            coverage[tier]['unresolved_claims']=sum(e['status']=='unresolved' for r in local_relations for e in [r,*r.get('additional_relations',[])])
            local_cfs=[c for c in cfs if c['tier']==tier]
            coverage[tier]['counterfactual']={"planned":src['matched_candidates'],"screened":len(local_cfs),
                "constructed":sum(bool(c['edits']) for c in local_cfs),"validated":sum(c['status']=='validated' for c in local_cfs),
                "not_applicable":sum(c['status']=='not_applicable' for c in local_cfs),"unresolved":sum(c['status'] in {'unresolved','invalid'} for c in local_cfs),
                "pending":src['matched_candidates']-len(local_cfs)}
        coverage["counterfactual"]={"planned":len(queries),"screened":len(cfs),"constructed":sum(bool(c["edits"]) for c in cfs),
            "valid":sum(c.get("edit_valid") is True and c["status"]=="validated" for c in cfs),
            "unresolved":sum(c["status"] in {"unresolved","invalid"} for c in cfs),"not_applicable":sum(c["status"]=="not_applicable" for c in cfs),"pending":len(queries)-len(cfs)}
        bound_pairs={frozenset((f['source_sentence_id'],target)) for f in functions for target in f['target_sentence_ids'] if target!=f['source_sentence_id']}
        query_pairs={frozenset((q['source'],q['target'])):q['pair_id'] for q in queries}
        screened_ids={c['pair_id'] for c in cfs}
        bound_planned=sum(pair in query_pairs for pair in bound_pairs)
        bound_screened=sum(pair in query_pairs and query_pairs[pair] in screened_ids for pair in bound_pairs)
        coverage['functional_target_pairs']={'total':len(bound_pairs),'planned':bound_planned,'screened':bound_screened,
            'pending':bound_planned-bound_screened,'not_planned':len(bound_pairs)-bound_planned}
        concepts=matches["concepts"]["concepts"]+matches["concepts"].get("retrieval_only_exact_concepts",[])
        semantic_edges=[]
        for r in relations:
            common={k:r[k] for k in ('pair_id','source','target','tier','model','reasoning_effort')}
            for index,edge in enumerate([r,*r.get('additional_relations',[])]):
                if edge['relation_type']=='none':continue
                semantic_edges.append({**common,**{k:v for k,v in edge.items() if k!='additional_relations'},
                                       'edge_id':r['pair_id']+':'+str(index),'primary':index==0})
        graph={"schema_version":"graded-1","metadata":{"title":self.cfg["ui"]["title"],"execution_status":state,
                    "model_roles":{"A":{"model":"current main chat","purpose":"Prompt, graph and query-plan management"},**{k:{"model":v["model"],"reasoning_effort":v["effort"]} for k,v in self.cfg["models"].items()}},
                    "semantic_scope":"Actual model judgments; no independent gold, no world-causal identification, unmatched space unexamined. Counterfactual effects are conditional on the supplied context packets, not the full corpus."},
               "hierarchy":self.h,"sentences":sentences,"concepts":concepts,"relations":relations,"semantic_edges":semantic_edges,"functions":functions,
               "queries":queries,"counterfactuals":cfs,"coverage":coverage,"execution":execution_summary(self.run/"model_calls")}
        graph["argument_instances"] = project_argument_instances(graph)
        write_json(self.run/"graph.json",graph);(self.run/"index.html").write_text(render_graded_ui(graph),encoding="utf-8")
        write_json(self.run/"coverage.json",coverage);write_jsonl(self.run/"queries.jsonl",queries)
        write_jsonl(self.run/"relations.jsonl",relations);write_jsonl(self.run/"counterfactuals.jsonl",cfs)
        write_jsonl(self.run/'semantic_edges.jsonl',semantic_edges)
        write_json(self.run/"execution_summary.json",graph["execution"]);self.last_publish=time.time()


def run_graded(config_path:Path,stage="all"):
    manager=GradedManager(config_path);manager.prepare()
    if stage=="prime-paragraphs":return manager.prime_paragraph_relations()
    extraction=manager.load_extraction() if (manager.run/"extraction.json").exists() else manager.extract()
    if stage=="extract":return extraction["coverage"]
    speakers=manager.function_speakers(extraction)
    matches=manager.load_matching(extraction) if (manager.run/"matching.json").exists() else manager.matching(extraction)
    if stage=="match":
        db=manager.register(matches);manager.publish(db,matches,extraction,"awaiting_relation_review");return matches["coverage"]
    return manager.review(manager.enrich_function_actors(extraction,speakers),matches)
