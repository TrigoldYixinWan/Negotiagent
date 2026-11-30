"""Per-candidate counterfactual screening, literal edits and semantic review.

Construction and validation have separate prompts/results. Unknowns and
not-applicable outcomes remain explicit ledger entries, never zero effects.
"""
from __future__ import annotations

from collections import OrderedDict


def obj(properties):
    return {"type":"object","additionalProperties":False,"required":list(properties),"properties":properties}


S={"type":"string"};NULL_BOOL={"type":["boolean","null"]};SCORE={"type":["integer","null"],"enum":[0,1,None]}
CONSTRUCTION_SCHEMA=obj({"counterfactuals":{"type":"array","items":obj({
    "pair_id":S,"status":{"type":"string","enum":["constructed","not_applicable","unresolved"]},
    "probe":S,"opposing_target":S,"edit_axis":{"type":"string","enum":["content","functional_force","binding","condition_scope","modality","polarity","timing","none"]},
    "edit_sentence_id":S,"old_text":S,"new_text":S,
    "preserved_conditions":{"type":"array","items":S},"target_binding_note":S,"rationale":S})}})
REVIEW_SCHEMA=obj({"reviews":{"type":"array","items":obj({
    "pair_id":S,"edit_valid":NULL_BOOL,"binding_ok":NULL_BOOL,"scope_ok":NULL_BOOL,
    "original_support":SCORE,"original_refutation":SCORE,"edited_support":SCORE,"edited_refutation":SCORE,
    "evidence":{"type":"array","items":obj({"world":{"type":"string","enum":["original","edited"]},"sentence_id":S,"quote":S,"channel":{"type":"string","enum":["support","refutation"]}})},
    "rationale":S})}})


def context_for_pair(hierarchy:dict,pair:dict,relation:dict,extraction:dict)->list[dict]:
    lookup={n["id"]:n for n in hierarchy["nodes"] if n["type"]=="sentence"}
    by_extract={r["sentence_id"]:r for r in extraction["sentences"]}
    ids={pair["source"],pair["target"],*relation.get("scope_sentence_ids",[])}
    for claim in [relation,*relation.get('additional_relations',[])]:
        ids.update(claim.get('scope_sentence_ids',[]))
        ids.update(e['sentence_id'] for e in claim.get('evidence',[]))
    for sid in (pair["source"],pair["target"]):
        for f in by_extract[sid].get("functions",[]):
            ids.update(f["scope_sentence_ids"])
            ids.update(e['sentence_id'] for e in f.get('speaker_evidence',[]))
        for prop in by_extract[sid].get("propositions",[]):
            ids.update(c["sentence_id"] for c in prop.get("conditions",[]))
            ids.update(e["sentence_id"] for e in prop.get("evidence",[]))
    parents={lookup[s]["parent_id"] for s in ids if s in lookup}
    return [n for n in lookup.values() if n["parent_id"] in parents]


def construction_task(hierarchy:dict,pairs:list[dict],relations:list[dict],extraction:dict)->dict:
    rmap={r["pair_id"]:r for r in relations};emap={r["sentence_id"]:r for r in extraction["sentences"]}
    contexts=OrderedDict();items=[]
    for p in pairs:
        r=rmap[p["pair_id"]];ctx=context_for_pair(hierarchy,p,r,extraction)
        for s in ctx:contexts[s["id"]]={"sentence_id":s["id"],"doc_id":s["doc_id"],"text":s["text"]}
        items.append({"pair_id":p["pair_id"],"source":p["source"],"target":p["target"],
                      "context_sentence_ids":[s["id"] for s in ctx],"relation":r,
                      "endpoint_analyses":[emap[p["source"]],emap[p["target"]]]})
    docs=[{"doc_id":n["id"],"filename":n.get("filename",n["id"])} for n in hierarchy["nodes"] if n["type"]=="document" and any(s["doc_id"]==n["id"] for s in contexts.values())]
    return {"pairs":items,"sentences":list(contexts.values()),"source_documents":docs,
            "contract":"Screen every pair. Construct only a meaningful fixed-target text intervention; not_applicable is allowed with a reason."}


def _render(sentences:list[dict],documents:dict)->str:
    docs=list(dict.fromkeys(s["doc_id"] for s in sentences))
    headers=["[document:"+d+" | archive provenance] "+documents.get(d,d) for d in docs]
    return "\n".join([*headers,*["["+s["id"]+" | reported evidence] "+s["text"] for s in sentences]])


def validate_constructions(hierarchy:dict,pairs:list[dict],relations:list[dict],extraction:dict,output:dict)->list[dict]:
    lookup={n["id"]:n for n in hierarchy["nodes"] if n["type"]=="sentence"}
    docs={n["id"]:n.get("filename",n["id"]) for n in hierarchy["nodes"] if n["type"]=="document"}
    expected={p["pair_id"]:p for p in pairs};rmap={r["pair_id"]:r for r in relations};seen=set();rows=[]
    if not isinstance(output.get("counterfactuals"),list):raise ValueError("Missing counterfactual screening records")
    for raw in output["counterfactuals"]:
        pid=raw.get("pair_id")
        if pid not in expected or pid in seen:raise ValueError("Unknown or duplicate counterfactual pair")
        seen.add(pid);p=expected[pid]
        if raw.get("status") not in {"constructed","not_applicable","unresolved"} or not raw.get("rationale","").strip():
            raise ValueError("Every candidate requires a reasoned screening status")
        ctx=context_for_pair(hierarchy,p,rmap[pid],extraction);original=_render(ctx,docs)
        row={**raw,"cf_id":"cf:"+pid,"source":p["source"],"target":p["target"],"tier":p["tier"],
             "original_text":original,"edited_text":"","edits":[],"edit_valid":None,
             "original_support":None,"original_refutation":None,"edited_support":None,"edited_refutation":None,
             "source_sentence_ids":[s["id"] for s in ctx],"construction_model":"gpt-6-sol","construction_effort":"low"}
        if raw["status"]=="constructed":
            sid=raw.get("edit_sentence_id");old,new=raw.get("old_text"),raw.get("new_text")
            if sid not in {p["source"],p["target"]}:raise ValueError("Counterfactual must edit one of its current endpoints")
            if not isinstance(old,str) or not old or lookup[sid]["text"].count(old)!=1 or not isinstance(new,str) or new==old:
                raise ValueError("Counterfactual edit is absent, ambiguous, or unchanged")
            if not raw.get("probe","").strip() or not raw.get("opposing_target","").strip() or raw["edit_axis"]=="none":
                raise ValueError("Constructed counterfactual needs a fixed probe and a declared edit axis")
            modified=[{**s,"text":s["text"].replace(old,new,1)} if s["id"]==sid else s for s in ctx]
            edited=_render([s for s in modified if s["text"].strip()],docs)
            for condition in raw["preserved_conditions"]:
                if not condition or condition not in original or condition not in edited:
                    raise ValueError("Declared preserved condition is missing in original or edited text")
            row.update(edited_text=edited,status="generated",current_sentences=[{"sentence_id":s["id"],"text":s["text"]} for s in modified if s["text"].strip()],
                       original_sentences=[{"sentence_id":s["id"],"text":s["text"]} for s in ctx],
                       edits=[{"sentence_id":sid,"old_text":old,"new_text":new,"start":lookup[sid]["text"].index(old),"operation":"replace"}])
        rows.append(row)
    if seen!=set(expected):raise ValueError("Counterfactual screening omitted candidate pair IDs")
    return rows


def review_task(rows:list[dict])->dict:
    return {"counterfactuals":[{k:r[k] for k in ("pair_id","probe","opposing_target","edit_axis","original_text","edited_text","edits","preserved_conditions","target_binding_note")} for r in rows if r["status"]=="generated"],
            "contract":"Evaluate current texts independently of construction expectations. Report support and refutation separately; unknown is null."}


def apply_reviews(rows:list[dict],output:dict)->list[dict]:
    expected={r["pair_id"]:r for r in rows if r["status"]=="generated"};seen=set();result={}
    for review in output.get("reviews",[]):
        pid=review.get("pair_id")
        if pid not in expected or pid in seen:raise ValueError("Unknown or duplicate counterfactual review")
        seen.add(pid);r=expected[pid]
        for key in ("edit_valid","binding_ok","scope_ok"):
            if key not in review or review[key] is not None and type(review[key]) is not bool:raise ValueError("Validity must be explicit true/false/null")
        for key in ("original_support","original_refutation","edited_support","edited_refutation"):
            v=review.get(key)
            if key not in review or v is not None and (type(v) is not int or v not in (0,1)):raise ValueError("Semantic channels must be independent 0/1/null")
        channels=set()
        originals={s["sentence_id"]:s["text"] for s in r["original_sentences"]};edited={s["sentence_id"]:s["text"] for s in r["current_sentences"]}
        for e in review.get("evidence",[]):
            if e.get("world") not in {"original","edited"} or e.get("channel") not in {"support","refutation"}:raise ValueError("Unknown evidence channel")
            text=(originals if e["world"]=="original" else edited).get(e.get("sentence_id"),"")
            if not e.get("quote") or e["quote"] not in text:raise ValueError("Review must cite an exact current-world quote")
            channels.add(e["world"]+"_"+e["channel"])
        if any(review[k]==1 and k not in channels for k in ("original_support","original_refutation","edited_support","edited_refutation")):
            raise ValueError("Positive semantic channel lacks current evidence")
        valid=review["edit_valid"] is True and review["binding_ok"] is True and review["scope_ok"] is True
        scores={k:review[k] if valid else None for k in ("original_support","original_refutation","edited_support","edited_refutation")}
        status="validated" if valid and all(v is not None for v in scores.values()) else "invalid" if review["edit_valid"] is False else "unresolved"
        result[pid]={**r,**scores,"status":status,"edit_valid":review["edit_valid"],"binding_ok":review["binding_ok"],"scope_ok":review["scope_ok"],
                     "validation":review,"validation_model":"gpt-6-sol","validation_effort":"medium",
                     "raw_support_change":scores["edited_support"]-scores["original_support"] if status=="validated" else None,
                     "raw_refutation_change":scores["edited_refutation"]-scores["original_refutation"] if status=="validated" else None,
                     "effect_scope":"fixed textual probe and declared intervention; no matched background or real-world causal identification"}
    if seen!=set(expected):raise ValueError("Missing counterfactual validation records")
    return [result.get(r["pair_id"],r) for r in rows]
