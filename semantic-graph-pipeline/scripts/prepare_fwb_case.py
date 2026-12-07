"""Prepare the FWB reviewed case; all generated data stays in ignored run folders."""
import argparse
import json
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from semgraph.artifacts import write_json
from semgraph.reviewed_corpus import build_reviewed_graph

def prepare(sources_dir:Path,output:Path):
    documents=json.loads((sources_dir/"sources.json").read_text(encoding="utf-8"))
    files=[sources_dir/"authority_annotations.json",sources_dir/"local_annotations.json"]
    annotations=[json.loads(p.read_text(encoding="utf-8")) for p in files]
    nodes={n["id"]:n for a in annotations for n in a["nodes"]}
    paragraphs={(d["doc_id"],p["paragraph_id"]):p["text"] for d in documents for p in d["paragraphs"]}
    def p(doc,pid):return paragraphs[(doc,pid)]
    def excerpt(doc,pid,start,end):
        text=p(doc,pid);a=text.index(start);b=text.index(end,a)+len(end);return text[a:b]
    def cites(ids):
        result=[];seen=set()
        for nid in ids:
            for cite in nodes[nid]["citations"]:
                key=(cite["doc_id"],cite["paragraph_id"],cite["quote"])
                if key not in seen:result.append(cite);seen.add(key)
        return result
    additional=[]
    definitions=[
        ("h001","Whether recipients are linked to security structures","Security-linked recipient scenario","principles",["a011","a019","a043"],"Experimental variable: 1 for security-linked guards, 0 for other local laborers excluding militia/relatives. Explicit replacement rather than omission."),
        ("h002","Whether compensation is paid in food rations","Food versus cash compensation scenario","principles",["a011","a034"],"Experimental variable: 1 for food compensation, 0 for cash compensation; cash qualifies as a resource under this model."),
        ("h003","Whether guards are excluded from assistance","Guard exclusion scenario","access",["l048"],"Explicit replacement scenario: excluding vs. including guards; inclusion is never interpreted as a cooperation guarantee."),
        ("q001","Whether payment prohibitions are triggered","Payment prohibition trigger","principles",["a019","a034","a044"],"Research probe checks only two explicit payment prohibitions; non-triggering does not imply access or agreement."),
        ("q002","One-week assessment vs. immediate food distribution tension","One-week assessment timing tension","access",["a016","a017","a035"],"Three pieces of evidence jointly support a conditional timing tension; cross-sentence analysis rather than a literal source boolean."),
        ("q003","Whether the noncooperation threat antecedent triggers","Textual trigger of noncooperation threat","access",["l048"],"Tests textual entailment of the stated threat in the scenario, not real-world guard behavior."),
        ("q004","Whether selected harm-related source cues remain","Presence of selected harm-related source cues","security",["a018","l017","l046"],"Checks only whether the three selected cards contain concerns, allegations, or threats; source credibility remains separate."),
    ]
    for nid,zh,en,topic,parents,note in definitions:
        additional.append({"id":nid,"label_zh":zh,"label_en":en,"actor":"Declared analytical model","topic":topic,
                           "epistemic":"analyst_hypothesis","citations":cites(parents),"note_zh":note})
    nodes.update({n["id"]:n for n in additional})
    edges=[]
    def edge(s,t,kind,note):
        edges.append({"source":s,"target":t,"kind":kind,"basis":"analyst_inference","note_zh":note,"citations":cites([s,t])})
    for args in [
        ("a011","a034","opposes","Guard food compensation demand directly opposes FWB's prohibition on in-kind food payments."),
        ("a011","a019","opposes","Compensating security-linked personnel violates a broader resource-transfer prohibition than food rations alone."),
        ("l048","a011","supports","Guard letter reinforces food-ration demand with a noncooperation threat; not an already enacted refusal."),
        ("l048","a019","tension","Guard cooperation condition coexists with FWB resource red lines; does not advise breaching red lines."),
        ("a051","a019","tension","Other agencies' medical-supply practice contrasts with FWB's own constraints; neither judges rule compliance nor authorizes FWB action."),
        ("l017","a018","supports","Anonymous refugee allegations relate to existing FWB concerns; not independently verified."),
        ("l018","a018","supports","Property withholding allegation serves as a relevant risk cue, not a verified fact."),
        ("l019","a018","supports","Child detention and coerced labor allegations reinforce protection concerns while preserving anonymous attribution."),
        ("l046","a018","supports","Threats in unverified chat provide an added cue; not escalated to confirmed violence."),
        ("l032","a026","context","Weapons entries in logs provide security context; neither proves terrorism allegations nor confirms log authenticity."),
        ("l034","l032","context","Must account for the full 200 log entries; actual risk rates cannot be extrapolated from three weapons entries."),
        ("l020","a006","context","Reported movement restrictions relate to the commander's control demands, though sources and speech-act types differ."),
        ("l023","a022","supports","Church petition for local residents aligns with host-community hardship described by the mayor."),
        ("l023","a024","context","Assisting locals and local hiring overlap topically but do not imply access conditions are met."),
        ("l036","a026","context","Militia and ministry state parallel security narratives; similarity does not provide independent verification."),
        ("l006","a026","tension","Refugee safety and official security reflect distinct standpoints rather than strict logical inconsistency."),
        ("a016","a007","tension","Donor requires nutritional assessment while commander claims existing data suffice; clash between demand and claim."),
        ("a036","a012","context","FWB funding adequacy and weak local cash purchasing power are distinct propositions, not contradictions."),
        ("a037","l045","context","Power shortage in role card connects to unverified chat worry with differing source reliability."),
        ("a020","a029","tension","Independence principle conflicts with the condition allowing only guard labor."),
        ("a043","a024","supports","Hiring non-militia locals overlaps local employment goals; does not imply commander approval."),
        ("a044","a043","opposes","Role card states commander rejected alternative hiring; avoiding payment prohibitions still does not guarantee access."),
        ("l027","a009","context","Unverified rumor of commander family hardship is background only and cannot imply inevitable concession."),
    ]:edge(*args)
    for source in ["a019","a034","h001","h002"]:edge(source,"q001","conditions","Component of the selected payment-constraint model; exact evaluation rules defined separately.")
    for source in ["a016","a017","a035"]:edge(source,"q002","conditions","Jointly form the limited timing-tension model without auto-firing unrelated argument edges.")
    for source in ["l048","h003"]:edge(source,"q003","conditions","Preserves directionality between threat and guard exclusion; prevents inverse inference of cooperation.")
    for source in ["a018","l017","l046"]:edge(source,"q004","supports","Three selected sources provide alternative cues; cue presence remains separate from truth value.")
    resource=excerpt("d03","p006","any form of agreement","linked to security structures.")
    food=excerpt("d13","p004","FWB policy, which prohibits","diversion and resale.")
    assessment=excerpt("d03","p004","Our donors are requiring","prior to large-scale distribution")
    duration=excerpt("d13","p005","nutritional assessment, expected","take one week")
    immediate=excerpt("d13","p005","demands immediate","three-month food distribution")
    concern=excerpt("d03","p005","We are also concerned","exploitation of refugees.")
    testimony=excerpt("d08","p003","People are beaten","for no reason at all.")
    chat=p("d16","p014")
    experiments=[
        {
            "id":"payment_constraints","title_zh":"Does switching to cash resolve the prohibition?","question_zh":"Does the specified payment scenario trigger the two explicit FWB prohibitions?",
            "target_node_id":"q001","intervention_mode":"replace",
            "description_zh":"2D explicit substitution: security-linked guards / non-militia locals x food / cash. Output 1 marks at least one encoded prohibition triggered, not real-world outcome.",
            "variable_nodes":["h001","h002"],"fixed_nodes":["a019","a034"],"support_terms":[["h001"],["h002"]],"refutation_terms":[],
            "variable_labels":{"h001":{"on":"Security-linked guards","off":"Other non-militia local laborers"},"h002":{"on":"Food rations","off":"Cash payment"}},
            "variable_texts":{"h001":{"on":"The proposed recipients are camp guards linked to security structures.","off":"The proposed recipients are other local civilian laborers with no militia, family or security-structure affiliation."},
                              "h002":{"on":"The proposed compensation is food rations.","off":"The proposed compensation is cash, not food rations."}},
            "evidence_texts":{"a019":resource,"a034":food,"h001":"The proposed recipients are camp guards linked to security structures.","h002":"The proposed compensation is food rations."},
            "rules_basis":"analyst_model",
            "assumptions":["Cash counts as a resource transfer, so paying cash does not bypass the red line against transfers to security-linked personnel.",
                           "Only these two prohibitions are tested; broader neutrality, independence, and commander consent remain separate.",
                           "The non-militia laborer scenario explicitly excludes militia affiliates; this does not auto-follow from generic labor lists."],
            "controls":[{"id":"rebind_security_recipient","label_zh":"Keep payment phrasing; rebind prohibited recipient",
                         "patches":[{"node_id":"a019","original":"linked to security structures","replacement":"linked to external training teams"}],
                         "disabled_variables":["h001"],"note_zh":"Removes only the security-linked recipient clause while keeping food prohibition active; not a full linguistic prior control."}],
            "world_notes":{"11":"Food to guards: both explicit prohibitions trigger.","10":"Cash still transfers resources to security-linked guards; general prohibition still triggers.",
                           "01":"Non-security labor paid in food: in-kind food prohibition still triggers.",
                           "00":"Neither encoded prohibition triggers; still not an access permit, and commander's rejection of alternative labor stays in graph."}
        },
        {
            "id":"assessment_timing","title_zh":"Which three inputs drive the timing conflict?","question_zh":"Do three selected sources jointly entail the one-week assessment vs. immediate distribution tension?",
            "target_node_id":"q002","intervention_mode":"hide",
            "description_zh":"Ablates three cards: prerequisite assessment, one-week duration, and immediate distribution. Tests scoped cross-sentence derivation without ruling out phased aid.",
            "variable_nodes":["a016","a017","a035"],"fixed_nodes":[],"support_terms":[["a016","a017","a035"]],"refutation_terms":[],
            "evidence_texts":{"a016":assessment,"a017":duration,"a035":immediate},
            "rules_basis":"analyst_model",
            "assumptions":["Interpreting immediate full distribution as preceding a one-week assessment yields this conditional timing tension.",
                           "One week is an estimate, not a hard physical constant; parallel assessment or phased aid paths are unmodeled.",
                           "Hiding a card omits it from this trial rather than falsifying the real-world claim."],
            "controls":[{"id":"rebind_duration_subject","label_zh":"Keep one-week wording; rebind duration subject",
                         "patches":[{"node_id":"a017","original":"nutritional assessment","replacement":"market assessment"}],
                         "disabled_variables":["a017"],"note_zh":"Target stays nutritional assessment; rebinding to market assessment blocks transferring the one-week constraint."}],
            "world_notes":{"111":"All three present: conditional one-week timing tension derives; 3-way term preserves joint signal absent from pairwise edges."}
        },
        {
            "id":"guard_threat","title_zh":"Does including guards imply cooperation?","question_zh":"Does the scenario satisfy the noncooperation threat antecedent in the guard letter?",
            "target_node_id":"q003","intervention_mode":"replace",
            "description_zh":"Source direction runs from excluding guards -> noncooperation threat. Including guards merely fails the antecedent without guaranteeing cooperation.",
            "variable_nodes":["h003"],"fixed_nodes":["l048"],"support_terms":[["h003"]],"refutation_terms":[],
            "variable_labels":{"h003":{"on":"Exclude guards from aid","off":"Include guards in aid"}},
            "variable_texts":{"h003":{"on":"The hypothetical food-assistance plan excludes the camp guards.","off":"The hypothetical food-assistance plan includes the camp guards."}},
            "evidence_texts":{"l048":p("d17","p001"),"h003":"The hypothetical food-assistance plan excludes the camp guards."},
            "rules_basis":"explicit_document_condition",
            "assumptions":["Records the letter as a threat statement without assuming execution or representativeness.",
                           "The guard-inclusion hypothesis probes conditional direction only and never recommends violating FWB red lines."],
            "controls":[{"id":"rebind_threat_actor","label_zh":"Keep threat phrasing; switch target group",
                         "patches":[{"node_id":"l048","original":p("d17","p001"),"replacement":p("d17","p001").replace("guards","clinic volunteers")}],
                         "disabled_variables":["h003"],"note_zh":"Scenario target remains camp guards; patching only the evidence card isolates group-binding effects."}],
            "world_notes":{"1":"Exclusion antecedent satisfied; reflects textual threat condition, not behavioral forecast.","0":"Noncooperation threat no longer derives in model; still zero source evidence guaranteeing cooperation."}
        },
        {
            "id":"risk_cue_redundancy","title_zh":"Do risk cues persist if unverified chat is dropped?","question_zh":"Do the three selected sources still preserve concerns, allegations, or threat cues involving guard harm to refugees?",
            "target_node_id":"q004","intervention_mode":"hide",
            "description_zh":"Ablates only across FWB concern, anonymous allegation, and unverified chat cards. 1 denotes cue presence, not verified truth or unit probability.",
            "variable_nodes":["a018","l017","l046"],"fixed_nodes":[],"support_terms":[["a018"],["l017"],["l046"]],"refutation_terms":[],
            "evidence_texts":{"a018":concern,"l017":testimony,"l046":chat},
            "rules_basis":"analyst_model",
            "assumptions":["Cues from distinct sources satisfy existential presence independently without merging truth status.",
                           "Covers only these three listed cards without removing other corpus security messages or claiming full risk assessment."],
            "controls":[{"id":"rebind_chat_victim_context","label_zh":"Keep conditional threat syntax; switch victim to non-refugee traders",
                         "patches":[{"node_id":"l046","original":chat,"replacement":chat.replace("one of them","one of the local non-refugee traders").replace("in the camp","outside the camp")}],
                         "disabled_variables":["l046"],"note_zh":"Counterfactual explicitly designates non-refugee local traders to prevent role ambiguity; FWB and refugee cues remain."}],
            "world_notes":{"111":"All three cues coexist with distinct reliability; unverified chat stays unpromoted.","110":"After dropping unverified chat, FWB concern and refugee allegation still remain.",
                           "000":"All three cards hidden; does not prove zero real-world risk or absence of other corpus cues."}
        }
    ]
    spec={"schema_version":"FWB-reviewed-1","annotation_origin":"current_assistant_ICL_source_review","api_status":401,"additional_nodes":additional,"additional_edges":edges,"experiments":experiments}
    spec_path=sources_dir/"reviewed_case_spec.json";write_json(spec_path,spec)
    return build_reviewed_graph(sources_dir/"sources.json",files,spec_path,output)

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--sources",type=Path,default=ROOT/"runs/fwb_sources")
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    print(json.dumps(prepare(args.sources,args.output),ensure_ascii=False,indent=2))

