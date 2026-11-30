"""Actual-text review contracts and complete-family measurement, no rule scorer."""
from __future__ import annotations
from itertools import combinations,product
import json
import re
from pathlib import Path
from .artifacts import fingerprint, read_jsonl, write_json, write_jsonl
from .config import SamplingConfig
from .experiments import compute_effects, plan_families


RELATION_TYPES = {"none", "topic_association", "contextual_link", "attributed_reason", "explicit_condition",
                  "incompatible_requirements", "corroborating_report", "reported_causal_claim", "contradicting_claims"}


def validate_relation_reviews(hierarchy: dict, tasks: list[dict], reviews: list[dict]) -> list[dict]:
    lookup = {n["id"]: n for n in hierarchy["nodes"] if n["type"] == "sentence"}
    pending = {t["pair_id"]: t for t in tasks}
    seen = set(); result = []
    for r in reviews:
        pid = r["pair_id"]
        if pid in seen or pid not in pending:
            raise ValueError("Duplicate or unknown relation review")
        seen.add(pid); task = pending[pid]
        source, target = task["source"]["id"], task["target"]["id"]
        if r.get("relation_type") not in RELATION_TYPES or r.get("status") not in {"reviewed", "unresolved"}:
            raise ValueError("Invalid relation type/status")
        if r.get("direction") not in {"source_to_target", "target_to_source", "symmetric", "none"}:
            raise ValueError("Invalid relation direction")
        if not r.get("assertor") or not r.get("scope"):
            raise ValueError("Relation reviews require explicit attribution and scope")
        if r["relation_type"] in {"reported_causal_claim","explicit_condition","attributed_reason"} and r["direction"] not in {"source_to_target","target_to_source"}:
            raise ValueError("Directional relations require a declared direction")
        witnessed = set()
        for e in r.get("evidence", []):
            sid = e["sentence_id"]
            if sid not in {source, target} or not e.get("quote") or e["quote"] not in lookup[sid]["text"]:
                raise ValueError("Relation evidence is not an exact endpoint quote")
            witnessed.add(sid)
        if r["status"] == "reviewed" and r["relation_type"] != "none" and witnessed != {source, target}:
            raise ValueError("A nonempty relation needs evidence from both sentence endpoints")
        if not r.get("rationale") or not r.get("reviewer") or not r.get("independence"):
            raise ValueError("Missing semantic-review rationale or provenance")
        result.append({**r, "source": source, "target": target,
                       "causal_status": "source_attributed_unidentified" if r["relation_type"] == "reported_causal_claim" else "no_real_world_causal_identification"})
    return result


def relation_reward(review: dict,rewards:dict|None=None) -> float | None:
    """Declared provisional review utility, not truth probability or gold reward."""
    if review["status"] != "reviewed":
        return None
    scores=rewards or {"no_relation":0.,"context_or_topic":.25,"typed_relation":1.}
    if review["relation_type"] == "none":
        return scores["no_relation"]
    if review["relation_type"] in {"topic_association", "contextual_link"}:
        return scores["context_or_topic"]
    return scores["typed_relation"]


def prepare_measurement_tasks(legacy_run: Path, output: Path, contracts_path: Path, hierarchy: dict) -> list[dict]:
    """Migrate ONLY old evidence texts to new independently reviewed contracts.

    The legacy responses/formulas/disabled-variable labels are never imported.
    This case adapter is separate from generic hierarchy and explorer modules.
    """
    graph = json.loads((legacy_run / "raw_logical_graph.json").read_text(encoding="utf-8"))
    specs = json.loads((legacy_run / "counterfactual_spec.json").read_text(encoding="utf-8"))["experiments"]
    contracts = json.loads(contracts_path.read_text(encoding="utf-8"))
    source_sentences = [n for n in hierarchy["nodes"] if n["type"] == "sentence"]
    paragraph_lookup = {(n["doc_id"], n["paragraph_id"]): n for n in hierarchy["nodes"] if n["type"] == "paragraph"}
    claim_lookup = {n["id"]: n for n in graph["nodes"]}
    probes = []
    for spec in specs:
        links = {}; scenario_basis = {}
        for card in set(spec["variable_nodes"] + spec["fixed_nodes"] + list(spec["evidence_texts"])):
            found = set()
            for c in claim_lookup[card].get("citations", []):
                p = paragraph_lookup[(c["doc_id"], c["paragraph_id"])]
                excerpt = spec["evidence_texts"].get(card, c["quote"])
                if excerpt not in p["text"]:
                    continue
                a = p["text"].index(excerpt); b = a+len(excerpt)
                found.update(s["id"] for s in source_sentences if s["parent_id"] == p["id"] and s["start"] < b and s["end"] > a)
            if claim_lookup[card]["epistemic"] == "analyst_hypothesis":
                scenario_basis[card] = sorted(found); links[card] = []
            else:
                links[card] = sorted(found)
        probes.append({"probe_id": spec["id"], **contracts[spec["id"]],
                       "variable_nodes": spec["variable_nodes"], "fixed_nodes": spec["fixed_nodes"],
                       "intervention_mode": spec["intervention_mode"], "source_sentence_links": links,
                       "scenario_basis_links": scenario_basis,
                       "evidence_scope": "selected exact source cards and explicitly hypothetical scenario values",
                       "background_protocol": [{"id": c["id"], "patches": c["patches"]} for c in spec["controls"]]})
    lookup = {p["probe_id"]: p for p in probes}; worlds = []
    for old in read_jsonl(legacy_run / "counterfactual_worlds.jsonl"):
        # Remove the legacy scorer's execution declaration: this task has no expected response.
        text = "\n".join(line for line in old["text"].splitlines() if not line.startswith("Execution:"))
        probe = lookup[old["experiment_id"]]
        wid = "hw_" + fingerprint({"text": text, "contract": probe})[:18]
        worlds.append({"world_id": wid, "probe_id": probe["probe_id"], "mask": old["mask"],
                       "control_id": old.get("control_id"), "kind": old["kind"], "text": text,
                       "probe": {k: probe[k] for k in ("probe_id", "question", "support_rule", "refutation_rule", "limits", "background_protocol")},
                       "origin": "actual_text_migrated_without_legacy_labels_or_formulas"})
    write_json(output / "probes.json", probes)
    write_jsonl(output / "measurement_tasks.jsonl", worlds)
    return worlds


def revise_measurement_tasks(probes: list[dict], worlds: list[dict], contracts: dict, revisions: dict) -> tuple[list[dict], list[dict]]:
    """Declared case revisions; changed text OR contract always creates a new task."""
    from copy import deepcopy
    pp = deepcopy(probes); revised = []
    for p in pp:
        pid = p["probe_id"]
        p.update(contracts[pid])
        change = revisions.get(pid, {})
        p["fixed_hypothetical_scaffold"] = change.get("fixed_hypothetical_scaffold")
        addition = change.get("control_text_addition", "")
        if addition:
            for c in p["background_protocol"]:
                for patch in c["patches"]:
                    if patch["node_id"] == change["control_card_id"]:
                        if not patch["original"].endswith("."):
                            patch["original"] += "."; patch["replacement"] += "."
                        patch["replacement"] += addition
        p["presentation_changes"] = change.get("control_header_replacements", [])
    lookup = {p["probe_id"]: p for p in pp}
    for old in worlds:
        pid = old["probe_id"]; p = lookup[pid]; change = revisions.get(pid, {})
        n = deepcopy(old); text = old["text"]
        if change.get("fixed_hypothetical_scaffold"):
            text += "\n" + change["fixed_hypothetical_scaffold"]
        if old["control_id"] is not None and change.get("control_text_addition"):
            lines = text.splitlines(); card = change["control_card_id"]
            positions = [i for i, line in enumerate(lines) if line.startswith("["+card+" |")]
            if len(positions) != 1:
                raise ValueError("Revision must uniquely identify a present control card")
            lines[positions[0]] += change["control_text_addition"]
            text = "\n".join(lines)
        if old["control_id"] is not None:
            for patch in change.get("control_header_replacements", []):
                if text.count(patch["old"]) != 1:
                    raise ValueError("Current-speaker revision must identify one control header")
                text = text.replace(patch["old"],patch["new"],1)
        n["text"] = text
        n["probe"] = {k:p[k] for k in ("probe_id","question","support_rule","refutation_rule","limits","background_protocol")}
        n["world_id"] = "hw_"+fingerprint({"text":text,"contract":p})[:18]
        if n["world_id"] != old["world_id"]:
            n["supersedes_world_id"] = old["world_id"]
            n["revision_reason"] = change.get("reason", "Source-span provenance corrected; fixed semantic target unchanged")
        revised.append(n)
    return pp, revised


def validate_measurement_reviews(worlds: list[dict], reviews: list[dict]) -> dict[str, dict]:
    tasks = {w["world_id"]: w for w in worlds}; result = {}
    for r in reviews:
        wid = r["world_id"]
        if wid in result or wid not in tasks:
            raise ValueError("Duplicate or unknown measurement review")
        task = tasks[wid]
        if any(key not in r for key in ("support", "refutation", "edit_valid", "background_valid", "evidence")):
            raise ValueError("Measurement reviews must explicitly provide scores, validity and evidence")
        for channel in ("support", "refutation"):
            if r.get(channel) is not None and (type(r[channel]) is not int or r[channel] not in (0, 1)):
                raise ValueError("Semantic scores must be independent 0/1/null evidence channels")
        for key in ("edit_valid", "background_valid"):
            if r.get(key) is not None and type(r[key]) is not bool:
                raise ValueError("Edit/control validity must be true/false/null")
        card_texts = {}
        for line in task["text"].splitlines():
            m = re.match(r"\[([^|\]]+)\s*\|[^\]]*\]\s*(.*)", line)
            if m:
                card_texts[m.group(1).strip()] = m.group(2)
        evidence_channels = set()
        for e in r.get("evidence", []):
            if e.get("channel") not in {"support", "refutation"} or not e.get("quote") or e["quote"] not in card_texts.get(e.get("card_id"), ""):
                raise ValueError("Measurement evidence must quote its actual current card and channel")
            evidence_channels.add(e["channel"])
        for channel in ("support", "refutation"):
            if r.get(channel) == 1 and channel not in evidence_channels:
                raise ValueError("Positive channel lacks current-text evidence")
        if not r.get("rationale") or not r.get("reviewer") or not r.get("independence"):
            raise ValueError("Missing measurement rationale or provenance")
        result[wid] = r
    return result


def measured_effects(probes: list[dict], worlds: list[dict], reviews: dict[str, dict], max_order: int = 3,
                     contexts: str = "all_local") -> list[dict]:
    effects = []
    for p in probes:
        variables = p["variable_nodes"]
        scoped = [w for w in worlds if w["probe_id"] == p["probe_id"]]
        wm = {}; responses = {}
        for w in scoped:
            contract_keys=("question","support_rule","refutation_rule","limits")
            if any(k not in p or w.get("probe",{}).get(k)!=p[k] for k in contract_keys):
                raise ValueError("Mixed semantic contracts within one measured family")
            if not isinstance(w.get("mask"), str) or len(w["mask"]) != len(variables) or set(w["mask"])-{"0","1"}:
                raise ValueError("World masks must exactly match the fixed binary variable list")
            present = tuple(sorted(v for v, bit in zip(variables, w["mask"]) if bit == "1"))
            key = (present, w["control_id"])
            if key in wm:
                raise ValueError("Duplicate world corner for fixed probe")
            wm[key] = w
            r = reviews.get(w["world_id"])
            valid = bool(r and r.get("edit_valid") is True and (w["control_id"] is None or r.get("background_valid") is True))
            responses[key] = {c: r.get(c) if valid else None for c in ("support", "refutation")}
        probe = {"probe_id": p["probe_id"], "editable_units": variables, "fixed_units": p["fixed_nodes"]}
        candidates = [{"candidate_id": "hc_" + "_".join(c), "probe_id": p["probe_id"], "members": list(c), "priority": 1.} for order in range(1, min(max_order, len(variables))+1)
                      for c in combinations(variables, order)]
        sampling = SamplingConfig(max_order=max_order, max_real_worlds_per_probe=2**len(variables),
                                  max_candidates_per_probe=len(candidates), contexts=["empty", "full"])
        families, _, unmeasured = plan_families(probe, candidates, sampling)
        if unmeasured:
            raise ValueError("Unexpected missing local family budget")
        if contexts == "all_local":
            seen={(tuple(f["members"]),tuple(f["context_visible"])) for f in families}
            for c in candidates:
                members=tuple(sorted(c["members"])); others=sorted(set(variables)-set(members))
                for bits in product((0,1),repeat=len(others)):
                    context=tuple(v for v,b in zip(others,bits) if b)
                    if (members,context) in seen: continue
                    corners=[{"present_units":tuple(sorted(set(context)|{v for v,b in zip(members,bs) if b})),
                              "sign":(-1)**(len(members)-sum(bs))} for bs in product((0,1),repeat=len(members))]
                    families.append({"family_id":"hf_"+fingerprint({"probe":p["probe_id"],"members":members,"context":context})[:16],
                                     "members":list(members),"context_visible":list(context),"corners":corners})
        elif contexts != "empty_full": raise ValueError("Unknown local context policy")
        controls = [c["id"] for c in p["background_protocol"]]
        if len(controls) != len(set(controls)):
            raise ValueError("Duplicate declared control ID")
        if any(w["control_id"] is not None and w["control_id"] not in controls for w in scoped):
            raise ValueError("Undeclared control in world family")
        reviewers=sorted({r.get("reviewer","unspecified") for w in scoped if (r:=reviews.get(w["world_id"]))})
        independence=sorted({r.get("independence","unspecified") for w in scoped if (r:=reviews.get(w["world_id"]))})
        protocol=fingerprint({"probe":p,"reviewers":reviewers,"independence":independence})
        for family in families:
            for effect in compute_effects("corpus", probe, family, wm, responses, controls, protocol):
                effect.update(operation=p["intervention_mode"], scoring_origin="actual_text_ICL_review_not_formula",reviewers=reviewers,
                              context_policy=contexts,
                              independence=independence, causal_status="semantic_response_effect_not_real_world_causation")
                effects.append(effect)
    return effects


def merge_review_roles(worlds: list[dict], semantic: list[dict], validity: list[dict]) -> list[dict]:
    def unique(rows):
        result={}
        for row in rows:
            if row["world_id"] in result: raise ValueError("Duplicate review role record")
            result[row["world_id"]]=row
        return result
    ss,vv=unique(semantic),unique(validity); expected={w["world_id"] for w in worlds}
    if set(ss)!=expected or set(vv)!=expected:
        raise ValueError("Both review roles must cover the same current-world cohort")
    result=[]
    for wid in ss:
        s,v=ss[wid],vv[wid]
        result.append({**s,"edit_valid":v["edit_valid"],"background_valid":v["background_valid"],
                       "validity_rationale":v["rationale"],"validity_reviewer":v["reviewer"],
                       "validity_independence":v["independence"],"review_roles":"separate_semantics_and_edit_validity"})
    validate_measurement_reviews(worlds,result)
    return result


def validate_semantic_frames(hierarchy: dict,frames: list[dict]) -> None:
    lookup={n["id"]:n for n in hierarchy["nodes"] if n["type"]=="sentence"}
    seen=set()
    for f in frames:
        if f["frame_id"] in seen: raise ValueError("Duplicate frame ID")
        seen.add(f["frame_id"])
        if not set(f["sentence_ids"])<=lookup.keys(): raise ValueError("Unknown frame sentence")
        for e in f["evidence"]:
            if e["sentence_id"] not in f["sentence_ids"] or not e["quote"] or e["quote"] not in lookup[e["sentence_id"]]["text"]:
                raise ValueError("Ungrounded frame evidence")
        if not f.get("allowed_inference") or not f.get("forbidden_inference"):
            raise ValueError("Frames must preserve inference scope")


def validate_case_text_replay(specs: list[dict],probes: list[dict],worlds: list[dict],hierarchy: dict) -> dict:
    """Check intended hide/replacement states, not just same-mask text equality."""
    lookup={p["probe_id"]:p for p in probes};spec_by={p["id"]:p for p in specs}
    source_texts=[n["text"] for n in hierarchy["nodes"] if n["type"]=="paragraph"]
    checked=0; grounded=set()
    for w in worlds:
        p=lookup[w["probe_id"]];s=spec_by[w["probe_id"]];cards=dict(s["evidence_texts"])
        for cid,text in cards.items():
            if cid not in s.get("variable_texts",{}) and not any(text in raw for raw in source_texts):
                raise ValueError("Source evidence card does not occur in current ZIP paragraphs")
            grounded.add(cid)
        if w["control_id"] is not None:
            control=next(c for c in p["background_protocol"] if c["id"]==w["control_id"])
            for patch in control["patches"]:
                cid=patch["node_id"]
                if cards[cid].count(patch["original"])!=1:raise ValueError("Declared source patch not unique")
                cards[cid]=cards[cid].replace(patch["original"],patch["replacement"],1)
        expected={cid:cards[cid] for cid in s["fixed_nodes"]}
        for cid,bit in zip(s["variable_nodes"],w["mask"]):
            if s["intervention_mode"]=="replace":expected[cid]=s["variable_texts"][cid]["on" if bit=="1" else "off"]
            elif bit=="1":expected[cid]=cards[cid]
        if p.get("fixed_hypothetical_scaffold"):
            line=p["fixed_hypothetical_scaffold"];expected["scenario_scope"]=line.split("] ",1)[1]
        actual={}
        for line in w["text"].splitlines():
            m=re.match(r"\[([^|\]]+)\s*\|[^\]]*\]\s*(.*)",line)
            if m:
                cid=m.group(1).strip()
                if cid in actual:raise ValueError("Duplicate current evidence card")
                actual[cid]=m.group(2)
        if actual!=expected:raise ValueError("Current cards differ from declared mask/alternative/control/scaffold plan")
        checked+=1
    return {"worlds_checked":checked,"all_intended_card_states_replayed":True,
            "source_card_ids_checked":sorted(grounded),"scope":"mechanical edit correctness; semantic binding validity separately reviewed"}
