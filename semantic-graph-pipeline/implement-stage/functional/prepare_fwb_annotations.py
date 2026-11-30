"""Materialize explicit assistant annotations, not a learned/rule-based parser.

Every add() below is an authored case decision. The reusable pipeline consumes
the exported review JSON, not this construction helper. Source changes fail
exact quote checks rather than silently reusing labels.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
H = json.loads((ROOT/"runs/fwb_purified_release/hierarchy.json").read_text(encoding="utf-8"))
SS = {s["id"]: s for s in H["nodes"] if s["type"] == "sentence"}
records = []


def sid(doc, paragraph, sentence=1): return f"d{doc:02}:p{paragraph:03}:s{sentence:03}"
def txt(s): return SS[s]["text"]
def span(s, quote=None):
    q = txt(s) if quote is None else quote
    assert txt(s).count(q) == 1, (s, q)
    return {"sentence_id": s, "quote": q}
def doc_range(doc, low, high):
    return [s for s,n in SS.items() if n["doc_id"] == f"d{doc:02}" and low <= int(n["paragraph_id"][1:]) <= high]


def add(name, kind, source, speaker, targets=None, quote=None, conditions=(), times=(), modals=(), scope=(), unresolved=False, rationale=None):
    target_rows = [dict(span(s, q), relation=rel) for s,q,rel in (targets or [(source, None, "expresses_"+kind)])]
    cond = [span(s, q) for s,q in conditions]; temporal = [span(s,q) for s,q in times]; modal = [span(s,q) for s,q in modals]
    scope_ids = list(dict.fromkeys([source,*[r["sentence_id"] for r in target_rows],*[r["sentence_id"] for r in [*cond,*temporal,*modal]],*scope]))
    records.append({"function_id": "f:"+name, "function_type": kind, "source": span(source,quote), "speaker": speaker,
                    "status": "unresolved" if unresolved else "resolved", "scope_sentence_ids": scope_ids,
                    "target_bindings": [] if unresolved else target_rows, "binding_candidates": target_rows if unresolved else [],
                    "condition_spans": cond, "temporal_spans": temporal, "modality_spans": modal,
                    "rationale": rationale or "Source-grounded assistant interpretation of this reported function and its explicit local scope; no objective truth or fulfillment inferred.",
                    "reviewer": "current_codex_assistant", "independence": "same_family_provisional"})


s=sid
add("mayor_call", "source_attribution", s(1,4), "Ahmed (FWB Field)", [(s(1,4,2),None,"attributes_report"),(s(1,4,3),None,"attributes_report")], times=[(s(1,4),"this morning")], rationale="The mayor call introduces only paragraph 4's report; it does not source the Commander's stance or internal delegation in later paragraphs.")
add("reported_guard_payment", "requirement", s(1,5,2), "Camp Commander, reported by Ahmed")
add("delegate_engagement", "request", s(1,6), "FWB team, reported by Ahmed")
availability=txt(s(1,6,2)).split(", but")[0]
add("availability", "conditional_commitment", s(1,6,2), "Ahmed (FWB Field)", [(s(1,6,2),availability.split(" if needed")[0],"commits_conditionally")], quote=availability, conditions=[(s(1,6,2),"if needed")])
add("lead_discussion", "advice", s(1,6,2), "Ahmed (FWB Field)", [(s(1,6,2),"you lead the discussion directly from here","recommends")])
for name,p,n,kind in [("guard_distribution",3,1,"requirement"),("escort_coordination",3,2,"requirement"),("no_unrestricted_movement",4,2,"prohibition"),("ration_only_payment",8,1,"requirement"),("order_priority",10,1,"requirement")]:
    add(name,kind,s(2,p,n),"Camp Commander, reported in meeting minutes")
add("assessment_delay_uncertainty","modal_qualification",s(2,5,2),"Camp Commander, reported in meeting minutes",modals=[(s(2,5,2),"could increase tensions")])
add("food_cooperation_reason","reason",s(2,9),"Militia-linked representative, reported in meeting minutes",[(s(2,9,2),None,"offers_reason_for")])
add("take_over_engagement","request",s(3,3,4),"FWB Country Director")
donor_clause=txt(s(3,4)).split(", but")[0]
add("donor_prerequisite","requirement",s(3,4),"Donors, reported by FWB Country Director",[(s(3,4),donor_clause,"requires")],quote=donor_clause,conditions=[(s(3,4),"prior to large-scale distribution")],times=[(s(3,4),"prior to large-scale distribution")])
add("assessment_urgency_contrast","contrast",s(3,4),"FWB Country Director",[(s(3,4),donor_clause,"contrasts_with")],quote=txt(s(3,4)).split(", but ")[1],rationale="The independent urgency clause contrasts with the prerequisite; it neither belongs to the donor requirement's target nor cancels that requirement.")
add("manage_carefully","advice",s(3,4,2),"FWB Country Director",[(s(3,4),None,"qualifies_approach")])
add("trust_caution","advice",s(3,5,3),"FWB Country Director",[(s(3,5),None,"qualifies_approach"),(s(3,5,2),None,"qualifies_approach")])
add("no_security_transfers","prohibition",s(3,6),"FWB Country Director")
add("non_negotiable","requirement",s(3,6,2),"FWB Country Director",[(s(3,6),None,"marks_non_negotiable")],rationale="This binds to the preceding ban on direct transfers, not every position throughout the package.")
add("neutrality_red_line","requirement",s(3,6,3),"FWB Country Director")
add("perceived_support","modal_qualification",s(3,6,4),"FWB Country Director",modals=[(s(3,6,4),"could be perceived")])
add("timed_update","timed_request",s(3,7),"FWB Country Director",times=[(s(3,7),"after your first meeting")])
add("leave_if_able","condition",s(5,3,2),"Council of Omega Abroad",[(s(5,3,2),"leave Alpha","conditions_recommendation")],conditions=[(s(5,3,2),"if they can")])
add("migration_assistance","request",s(5,3,3),"Council of Omega Abroad")
add("mayor_threat","conditional_threat",s(6,3),"Mayor",[(s(6,3),"there will be trouble","threatens_conditionally")],conditions=[(s(6,3),"if you are seen as supporting the citizens of Omega over the citizens of Alpha")])
add("local_jobs","requirement",s(6,3,2),"Mayor")
add("mayor_pragmatism","advice",s(6,4),"Mayor",[(s(6,3,2),None,"recommends_approach_to")])
add("chat7_unverified","source_qualification",s(7,2,3),"Anonymous forwarding contact",[(t,None,"qualifies_source") for t in doc_range(7,4,14)])
add("chat7_understanding","understanding",s(7,14),"H[--], in unverified forwarded chat",[(s(7,13),None,"signals_understanding_of")],quote="I know what you mean.",scope=[s(7,2,3)],rationale="H signals understanding of J's immediately preceding remark. Understanding alone is not endorsement or a promise.")
add("refugee_source","source_attribution",s(8,1),"Forwarding contact",[(t,None,"attributes_message") for t in doc_range(8,2,4)])
add("refugee_appeal","request",s(8,4,3),"Anonymous refugee, reported message",[(s(8,4,3),"your help","requests")])
deport_condition=txt(s(9,1,5)).split(" will result")[0]
add("deportation_condition","conditional_threat",s(9,1,5),"Minister of Defense",[(s(9,1,5),"immediate deportation","threatens_conditionally")],conditions=[(s(9,1,5),deport_condition)],times=[(s(9,1,5),"immediate")])
add("local_food_request","request",s(10,1,4),"Congregation charity organizer")
for name,source in [("contact11_unverified",s(11,2,3)),("contact11_off_record",s(11,3,2))]:
    add(name,"source_qualification",source,"Anonymous contact",[(t,None,"qualifies_source") for t in doc_range(11,4,4)])
add("loyalty_belief","modal_qualification",s(11,4,3),"Anonymous contact",modals=[(s(11,4,3),"I believe")])
add("family_report","source_attribution",s(11,4,4),"Anonymous contact, secondhand report",[(s(11,4,4),"His extended family lives locally","attributes_report")],quote="from what I’m told")
add("log_source","source_qualification",s(12,1),"Church activist's claimed leak, not independently verified",[(t,None,"qualifies_source") for t in doc_range(12,2,201)],rationale="The introductory claimed-leak provenance qualifies the log entries; no event is independently verified by this annotation.")
accept_clause=txt(s(13,3,2)).split(", the Camp Commander")[0]
add("aid_acceptance","acceptance",s(13,3,2),"Camp authorities, reported by FWB role card",[(s(13,3,2),"accept the aid","accepts")],quote=accept_clause,rationale="Reported acceptance is of aid; it does not imply acceptance of FWB's independent distribution or staffing proposal.")
add("guard_hiring_demand","requirement",s(13,3,2),"Camp Commander, reported in FWB role card",[(s(13,3,2),"local guards be hired and paid by FWB to assist with food distribution","requires")])
add("external_staff_ban","prohibition",s(13,3,3),"Camp authorities, reported in FWB role card")
add("food_compensation_demand","requirement",s(13,4,2),"Camp Commander, reported in FWB role card")
add("in_kind_payment_ban","prohibition",s(13,4,4),"FWB policy, reported in role card")
add("assessment_requirement","requirement",s(13,5,2),"FWB/donor requirements, reported in role card",times=[(s(13,5,2),"one week")])
add("immediate_distribution","requirement",s(13,5,3),"Camp Commander, reported in FWB role card",times=[(s(13,5,3),"immediate three-month food distribution")])
add("entry_escort_condition","condition",s(13,5,4),"Camp authorities, reported in FWB role card",[(s(13,5,4),"guards must accompany FWB staff at all times for security reasons","conditions_entry")],conditions=[(s(13,5,4),"if they are to enter the camp")],times=[(s(13,5,4),"at all times")])
add("independent_movement_rejection","rejection",s(13,5,4),"Camp authorities, reported in FWB role card",[(s(13,5,4),"FWB requests for freedom of movement without guards","rejects")])
add("logistics_condition","condition",s(13,7,2),"FWB role card",conditions=[(s(13,7,2),"If distributions are not made in time")],modals=[(s(13,7,2),"may have to be delayed, downsized, or redirected elsewhere")])
add("militia_hiring_ban","prohibition",s(13,8,3),"FWB, reported in role card")
add("alternative_labor_rejection","rejection",s(13,8,4),"Camp Commander, reported in FWB role card",[(s(13,8,4),"pay other local community members a more than fair wage","rejects")])
for name,source,target in [("hfa_yes_guards",s(14,4,2),s(14,4)),("hfa_yes_refugees",s(14,4,5),s(14,4,4))]:
    add(name,"positive_answer",source,"Health for All message author",[(target,None,"answers_positively")],rationale="Bind the affirmative answer to its own preceding question. Record the author's position, without endorsing the description as objective truth.")
for name,source,target,answer in [("hfa_more_guards",s(14,4,3),s(14,4),s(14,4,2)),("hfa_more_refugees",s(14,4,6),s(14,4,4),s(14,4,5))]:
    add(name,"quantity_refinement",source,"Health for All message author",[(target,None,"refines_quantity_of")],scope=[answer],rationale="Refines the vague quantity in this question only. Preserve More than some without inventing a numeric threshold.")
add("hfa_concession","contrast",s(14,5),"Health for All message author",[(s(14,4),None,"contrasts_with"),(s(14,4,4),None,"contrasts_with")])
add("hfa_pragmatism","advice",s(14,5,5),"Health for All message author")
add("militia_message_source","source_attribution",s(15,1),"Forwarder acting on behalf of senior militia leader",[(t,None,"attributes_message") for t in doc_range(15,2,2)])
add("monitoring_commitment","commitment",s(15,2,5),"Senior militia leader, reported through forwarding message",[(s(15,2,5),"we will be monitoring your activities closely","commits_to")])
add("chat16_unverified","source_qualification",s(16,2,3),"Anonymous forwarding contact",[(t,None,"qualifies_source") for t in doc_range(16,4,16)])
add("leaving_condition","conditional_commitment",s(16,6,2),"F[--], in unverified forwarded chat",conditions=[(s(16,6,2),"If nothing arrives next week")],times=[(s(16,6,2),"next week")])
add("food_cut_expectation","condition",s(16,9,3),"G[--], in unverified forwarded chat",conditions=[(s(16,9,3),"When those FWB prisses finally deliver the goods")],rationale="A reported conditional expectation of receiving a cut, not a verified entitlement or commitment by FWB.")
add("ambiguous_yeah","feedback",s(16,13),"G[--], in unverified forwarded chat",[(s(16,11),None,"possible_feedback_to"),(s(16,12),None,"possible_feedback_to")],scope=[s(16,13,2),s(16,2,3)],unresolved=True,rationale="Yeah may acknowledge the preceding fragment or the shared border discussion. Exact target and agreement force remain unresolved; do not assign a definite stance.")
add("beating_threat","conditional_threat",s(16,14),"F[--], in unverified forwarded chat",conditions=[(s(16,14),"I see one of them eating better than me in the camp")])
add("confiscation_offer","conditional_commitment",s(16,15),"G[--], in unverified forwarded chat",[(s(16,15),"I help you confiscate","offers_conditionally")],conditions=[(s(16,15),"You find someone hoarding")])
add("confiscation_acceptance","acceptance",s(16,16),"F[--], in unverified forwarded chat",[(s(16,15),None,"accepts_offer")],conditions=[(s(16,15),"You find someone hoarding")],scope=[s(16,2,3)],rationale="In this adjacent exchange, You got it accepts G's conditional help offer; it does not prove confiscation occurred or extend acceptance to every prior threat.")
add("guard_identity","source_attribution",s(17,1),"Self-identified camp guard",[(s(17,1,2),None,"attributes_statement")])
add("guard_noncooperation","conditional_threat",s(17,1,2),"Self-identified camp guard",[(s(17,1,2),"the guards will not cooperate with any of your food distribution efforts","threatens_conditionally")],conditions=[(s(17,1,2),"If you do not include the guards in your food assistance")])
add("guard_promise","conditional_commitment",s(17,1,2),"Self-identified camp guard",[(s(17,1,2),"the guards will not cooperate with any of your food distribution efforts","commits_conditionally")],quote="I promise you",conditions=[(s(17,1,2),"If you do not include the guards in your food assistance")])

review = {"schema_version": "functional-1", "execution": "assistant_review_import", "external_api_completions": 0,
          "reviewed_sentence_ids": list(SS), "source_sentences": {s:n["text"] for s,n in SS.items()},
          "scope": "All 419 source occurrences screened; selected relational functions explicitly annotated. Same-family provisional, not exhaustive speech-act gold.",
          "records": records}
from semgraph.functional import FunctionalConfig, build_functional_layer
layer = build_functional_layer(H, FunctionalConfig(require_complete_review=True), review)
destination = ROOT/"examples/fwb_functional_review.json"
destination.write_text(json.dumps(review, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
print(json.dumps(layer["summary"]))
