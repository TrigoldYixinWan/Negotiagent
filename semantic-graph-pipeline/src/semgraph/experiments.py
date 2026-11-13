"""Text-grounded editing and complete-corner experiment planning."""
from __future__ import annotations
from itertools import combinations,product
from typing import Any
from .artifacts import fingerprint

def segment_document(text:str)->list[dict]:
    rows=[]; cursor=0
    for raw in text.splitlines(keepends=True):
        body=raw.rstrip("\r\n")
        if body.strip():
            start=cursor+len(body)-len(body.lstrip())
            clean=body.strip()
            rows.append({"source_id":f"s{len(rows)+1}","text":clean,"start":start,"end":start+len(clean)})
        cursor+=len(raw)
    if not rows and text.strip():
        rows=[{"source_id":"s1","text":text.strip(),"start":text.index(text.strip()),"end":text.index(text.strip())+len(text.strip())}]
    return rows

def ground_units(units:list[dict],segments:list[dict],document:str)->tuple[dict,list[str]]:
    lookup={s["source_id"]:s for s in segments}; spans={}; seen=set(); errors=[]
    for u in units:
        uid=u["unit_id"]
        if uid in seen:errors.append(f"Duplicate unit ID: {uid}");continue
        seen.add(uid)
        source=lookup.get(u["source_id"]); quote=u["quote"]
        if not source or not quote or source["text"].count(quote)!=1:
            errors.append(f"Unit {uid} quote is missing or ambiguous in its source");continue
        start=source["start"]+source["text"].index(quote)
        spans[uid]=(start,start+len(quote))
        if document[start:start+len(quote)]!=quote:errors.append(f"Unit {uid} quote does not match source offset")
    return spans,errors

def source_coverage(spans:dict,document:str)->float:
    meaningful={i for i,c in enumerate(document) if not c.isspace()}
    covered=set()
    for a,b in spans.values():covered.update(range(a,b))
    return len(meaningful&covered)/len(meaningful) if meaningful else 1.0

def preserve_unparsed_spans(units:list[dict],spans:dict,segments:list[dict],document:str)->list[dict]:
    """Retain source gaps as explicit unresolved nodes, never inflate coverage."""
    additions=[]
    covered=set()
    for a,b in spans.values():covered.update(range(a,b))
    for segment in segments:
        gaps=[];start=None
        for position in range(segment["start"],segment["end"]+1):
            missing=position<segment["end"] and position not in covered
            if missing and start is None:start=position
            elif not missing and start is not None:
                gaps.append((start,position));start=None
        for a,b in gaps:
            if not document[a:b].strip():continue
            uid=f"unparsed_{segment['source_id']}_{a}"
            while any(u["unit_id"]==uid for u in units):uid+="_"
            quote=document[a:b]
            unit={"unit_id":uid,"kind":"unresolved","source_id":segment["source_id"],"quote":quote,"text":quote,
                  "atom":None,"requires":[],"concludes":None,"edit_group":uid,"editable":False,
                  "unresolved":["No extracted unit covers this source span"]}
            units.append(unit);spans[uid]=(a,b);additions.append(unit)
    return additions

def complete_probe(probe:dict,units:list[dict])->dict:
    p=dict(probe); ids={u["unit_id"] for u in units}
    lookup={u["unit_id"]:u for u in units}
    supplied=set(p["fixed_units"])|set(p["editable_units"])|set(p["withhold_units"])
    if not supplied<=ids:raise ValueError(f"Probe {p['probe_id']} contains unknown unit IDs")
    if set(p["fixed_units"])&set(p["editable_units"]):raise ValueError("Fixed and editable units overlap")
    if set(p["withhold_units"])&(set(p["fixed_units"])|set(p["editable_units"])):raise ValueError("Withheld units overlap usable evidence")
    if len(set(p["editable_units"]))!=len(p["editable_units"]):raise ValueError("Duplicate editable units")
    for uid in p["editable_units"]:
        if not lookup[uid]["editable"]:raise ValueError(f"Unit {uid} was not declared independently editable")
        group=lookup[uid].get("edit_group")
        if group and sum(u.get("edit_group")==group for u in units)>1:
            raise ValueError("Multi-unit edit groups require merged intervention units; independent masking is unsupported")
    p["fixed_units"]=sorted(set(p["fixed_units"])|(ids-supplied))
    return p

def validate_control(control:dict,units:list[dict])->list[str]:
    lookup={u["unit_id"]:u for u in units}; used=set(); errors=[]
    for patch in control["patches"]:
        uid=patch["unit_id"]
        if uid in used:errors.append(f"Duplicate patch for {uid}")
        used.add(uid)
        if uid not in lookup or patch["old_text"]!=lookup[uid]["quote"]:errors.append(f"Patch {uid} old_text must match the complete source quote")
        if not patch["new_text"].strip() or patch["new_text"]==patch["old_text"]:errors.append(f"Patch {uid} must actually replace nonempty text")
    if not control["patches"]:errors.append("Control must contain at least one binding-changing patch")
    if not control["changes"]:errors.append("Control must describe changed bindings")
    return errors

def build_world(document:dict,units:list[dict],spans:dict,probe:dict,present:tuple[str,...],control:dict|None)->dict:
    lookup={u["unit_id"]:u for u in units}
    visible=set(probe["fixed_units"])|set(present)
    hidden=set(probe["editable_units"])-set(present)|set(probe["withhold_units"])
    patchmap={p["unit_id"]:p for p in control["patches"]} if control else {}
    edits=[]; evidence=[]; invalid=[]
    for uid,u in lookup.items():
        if uid not in spans:invalid.append(f"Ungrounded unit {uid}");continue
        a,b=spans[uid]
        if uid in hidden:
            edits.append({"unit_id":uid,"start":a,"end":b,"old_text":u["quote"],"new_text":"","operation":"hide"})
        elif uid in visible:
            text=patchmap.get(uid,{}).get("new_text",u["quote"])
            evidence.append({"unit_id":uid,"text":text})
            if uid in patchmap:edits.append({"unit_id":uid,"start":a,"end":b,"old_text":u["quote"],"new_text":text,"operation":"replace"})
    for i,left in enumerate(edits):
        for right in edits[i+1:]:
            if max(left["start"],right["start"])<min(left["end"],right["end"]):invalid.append("Overlapping edits require an explicit independent intervention group")
        for uid in visible:
            a,b=spans[uid]
            if uid!=left["unit_id"] and max(a,left["start"])<min(b,left["end"]):invalid.append("Edit would modify another visible unit")
    baseline=document["text"]
    for uid,patch in sorted(patchmap.items(),key=lambda item:spans[item[0]][0],reverse=True):
        a,b=spans[uid]
        baseline=baseline[:a]+patch["new_text"]+baseline[b:]
    review_edits=[{"unit_id":uid,"old_text":patchmap.get(uid,{}).get("new_text",lookup[uid]["quote"]),"new_text":"","operation":"hide"} for uid in sorted(hidden)]
    text=document["text"]
    if not invalid:
        for edit in sorted(edits,key=lambda x:x["start"],reverse=True):
            if text[edit["start"]:edit["end"]]!=edit["old_text"]:raise ValueError("Source changed before edit application")
            text=text[:edit["start"]]+edit["new_text"]+text[edit["end"]:]
    wid="w_"+fingerprint({"text":text,"evidence":evidence})[:20]
    return {"world_id":wid,"doc_id":document["doc_id"],"probe_id":probe["probe_id"],"present_units":list(present),
            "control_id":control["control_id"] if control else None,"text":text,"evidence":evidence,
            "edits":edits,"baseline_text":baseline,"review_edits":review_edits,"valid":not invalid,"violations":invalid}

def plan_families(probe:dict,candidates:list[dict],sampling:Any)->tuple[list[dict],list[tuple[str,...]],list[dict]]:
    editable=sorted(probe["editable_units"]); allset=set(editable); families=[]; queued=[]; masks=set(); seen=set()
    applicable=[c for c in candidates if c["probe_id"]==probe["probe_id"]]
    for index,c in enumerate(applicable):
        members=tuple(sorted(set(c["members"])))
        reason=None
        if index>=sampling.max_candidates_per_probe:reason="candidate_budget"
        elif not members or not set(members)<=allset:reason="not_independently_editable"
        elif len(members)>sampling.max_order:reason="order_budget"
        if reason:
            queued.append({**c,"status":"unmeasured","reason_unmeasured":reason});continue
        for context_kind in sampling.contexts:
            context=tuple(sorted(allset-set(members))) if context_kind=="full" else ()
            signature=(members,context)
            if signature in seen:continue
            seen.add(signature)
            corners=[]
            for bits in product((0,1),repeat=len(members)):
                present=tuple(sorted(set(context)|{m for m,b in zip(members,bits) if b}))
                corners.append({"present_units":present,"sign":(-1)**(len(members)-sum(bits))})
            new=set(tuple(corner["present_units"]) for corner in corners)-masks
            if len(masks)+len(new)>sampling.max_real_worlds_per_probe:
                queued.append({**c,"context_visible":list(context),"status":"unmeasured","reason_unmeasured":"world_budget"});continue
            masks.update(new)
            families.append({"family_id":"f_"+fingerprint({"probe":probe["probe_id"],"members":members,"context":context})[:16],
                             "candidate_id":c["candidate_id"],"members":list(members),"context_visible":list(context),"corners":corners})
    if sampling.complete_if_fits and len(editable)<20 and 2**len(editable)<=sampling.max_real_worlds_per_probe:
        masks={tuple(m for m,b in zip(editable,bits) if b) for bits in product((0,1),repeat=len(editable))}
    return families,sorted(masks),queued

def response_payload(world:dict,probe:dict,source_complete:bool)->dict:
    # Deliberately omit control_id, mask, original document, expected labels and sibling responses.
    return {"world_id":world["world_id"],"probe":{"target":probe["target"],"opposing_target":probe["opposing_target"]},
            "evidence":world["evidence"],"text":world["text"],
            "contract":{"evidence_policy":"Current-world evidence only; explicit directional rules; no contradiction explosion.",
                        "missing_evidence_is_false":False,"independent_support_refutation":True,
                        "source_unit_coverage_complete":source_complete,
                        "unknown_policy":"Use null when evidence coverage or semantics are unresolved."}}

def response_issues(response:dict,world:dict,probe:dict)->list[str]:
    ids={e["unit_id"] for e in world["evidence"]}; issues=[]
    for channel,target in (("support",probe["target"]),("refutation",probe["opposing_target"])):
        for path in response[channel+"_paths"]:
            if not set(path["unit_ids"])<=ids:issues.append(f"{channel} cites hidden or unknown evidence")
            if path["target"]!=target:issues.append(f"{channel} path target differs from contract")
    return issues

def response_agrees(left:dict,right:dict)->bool:
    return all(left[c]==right[c] for c in ("support","refutation")) and left["coverage_status"]==right["coverage_status"]

def combine_blind_responses(left:dict,right:dict)->dict:
    values={c:left[c] if left[c]==right[c] else None for c in ("support","refutation")}
    complete=all(values[c] is not None for c in values) and left["coverage_status"]==right["coverage_status"]=="complete_for_contract"
    if not complete:
        # A positive witness can survive an unknown opposing channel. Absence
        # requires complete evidence; do not preserve incomplete negative zeros.
        values={c:v if v==1 else None for c,v in values.items()}
    result={**values,"support_paths":left["support_paths"] if values["support"]==1 else [],
            "refutation_paths":left["refutation_paths"] if values["refutation"]==1 else [],
            "scope_checked":left["scope_checked"] and right["scope_checked"],
            "unresolved":[] if complete else ["One or more blind semantic channels are unresolved or disagree"],
            "coverage_status":"complete_for_contract" if complete else ("partial" if 1 in values.values() else "unresolved")}
    return result

def unknown_response(reason:str)->dict:
    return {"support":None,"refutation":None,"support_paths":[],"refutation_paths":[],"scope_checked":False,
            "unresolved":[reason],"coverage_status":"unresolved"}

def compute_effects(doc_id:str,probe:dict,family:dict,worlds:dict,results:dict,control_ids:list[str],protocol_id:str)->list[dict]:
    rows=[]
    for channel in ("support","refutation"):
        raw=0.; bg=0.; raw_ok=True; bg_ok=bool(control_ids); tested=[]
        for corner in family["corners"]:
            present=tuple(corner["present_units"]); sign=corner["sign"]
            key=(present,None); world=worlds.get(key)
            if world is not None:tested.append(world["world_id"])
            else:raw_ok=False
            value=results.get(key,unknown_response("Missing corner"))[channel]
            if value is None:raw_ok=False
            else:raw+=sign*value
            vals=[]
            for cid in control_ids:
                ckey=(present,cid)
                if ckey in worlds:tested.append(worlds[ckey]["world_id"])
                cv=results.get(ckey,unknown_response("Missing background corner"))[channel]
                if cv is None:bg_ok=False
                else:vals.append(cv)
            if control_ids and len(vals)==len(control_ids):bg+=sign*sum(vals)/len(vals)
        raw_value=raw if raw_ok else None; bg_value=bg if bg_ok else None
        residual=raw-bg if raw_ok and bg_ok else None
        rows.append({"doc_id":doc_id,"probe_id":probe["probe_id"],"family_id":family["family_id"],
                     "members":family["members"],"context_visible":family["context_visible"],"fixed_units":probe["fixed_units"],
                     "operation":"hide","channel":channel,"raw_effect":raw_value,"background_effect":bg_value,
                     "residual_effect":residual,"status":"measured" if residual is not None else "unidentifiable",
                     "protocol_id":protocol_id,"tested_world_ids":list(dict.fromkeys(tested)),
                     "background_ids":control_ids})
    return rows

