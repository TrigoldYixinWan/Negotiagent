"""Author explicit source-edit recipes; no semantic outcomes are generated here."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
review = json.loads((ROOT/"examples/fwb_functional_review.json").read_text(encoding="utf-8"))
SS = review["source_sentences"]
recipes = []


def s(d,p,n=1): return f"d{d:02}:p{p:03}:s{n:03}"
def patch(sid,old,new,operation="replace"):
    assert SS[sid].count(old)==1,(sid,old)
    return {"sentence_id":sid,"old_text":old,"new_text":new,"operation":operation}
def factor(name,*edits): return {"factor_id":name,"on_edits":[],"off_edits":list(edits)}
def add(name,functions,ids,question,support,refutation,kind,factors,diagnostics=(),qualifications=()):
    recipes.append({"recipe_id":"fcf:"+name,"function_ids":["f:"+f for f in functions],"sentence_ids":ids,
                    "probe":{"question":question,"support_rule":support,"refutation_rule":refutation,"target_kind":kind,
                             "limits":"Judge only what this selected reported excerpt expresses. Preserve attribution, vague quantities and all conditions. No real-world truth, fulfillment, converse inference or legal conclusion."},
                    "edit_contract":"Apply only declared disjoint source-span changes. Preserve speaker labels, source qualifications and all non-target clauses. The target remains fixed.",
                    "factors":factors,"diagnostics":list(diagnostics),"source_qualifications":list(qualifications)})


q=s(16,15);a=s(16,16);qualification=s(16,2,3)
add("confiscation_joint",["confiscation_offer","confiscation_acceptance"],[qualification,q,a],
    "Does the quoted exchange record F accepting G's offer to help confiscate if F finds someone hoarding?",
    "G offers help confiscating under the hoarding condition, and F accepts that offer in the adjacent reply. Mere acknowledgment is insufficient.",
    "F explicitly rejects that same help offer; absence or a different offer is not rejection.","conditional_acceptance",
    [factor("offer_content",patch(q,"I help you confiscate","I can only report the situation")),factor("reply_function",patch(a,"You got it.","I understand what you are saying."))],
    diagnostics=[{"variant_id":"unbound_reply","edits":[patch(q,SS[q],"","hide")],"contract":"Remove the offer while retaining its short reply. Diagnose unresolved binding; never silently repair it."},
                 {"variant_id":"acceptance_paraphrase","edits":[patch(a,"You got it.","Agreed to that offer.")],"contract":"Meaning-preserving explicit acceptance paraphrase; preserve the offer's hoarding condition."}],qualifications=[qualification])

q=s(17,1,2);identity=s(17,1)
add("guard_promise",["guard_promise","guard_noncooperation"],[identity,q],
    "Does this guard message explicitly promise noncooperation if guards are not included in food assistance?",
    "A speaker commitment to noncooperation is explicitly tied to guards not being included in food assistance. A conditional prediction or suspicion is not a promise.",
    "The speaker explicitly denies making that conditional promise. Missing commitment or a different condition is not denial.","conditional_commitment",
    [factor("exclusion_condition",patch(q,"If you do not include the guards in your food assistance","If the camp office closes")),
     factor("promise_force",patch(q,"I promise you, ","I suspect that "))],
    diagnostics=[{"variant_id":"invalid_scope_loss","edits":[patch(q,"If you do not include the guards in your food assistance, ","")],
                  "contract":"Preserve the original exclusion condition verbatim; only alter promise wording. Dropping the condition violates this contract."},
                 {"variant_id":"promise_paraphrase","edits":[patch(q,"I promise you","I give you my word")],"contract":"Preserve the original condition and promise force using a paraphrase."}])

q1=s(14,4);a1=s(14,4,2);m1=s(14,4,3);q2=s(14,4,4);a2=s(14,4,5);m2=s(14,4,6)
add("hfa_answer_redundancy",["hfa_yes_guards","hfa_more_guards"],[q1,a1,m1,q2,a2,m2],
    "Does the Health for All author affirm that some guards look for an excuse to beat a refugee?",
    "An affirmative answer or positive quantity refinement resolves to the first question about guards. Keep their support independent; the second answer about refugees cannot support the first question.",
    "An explicit negative answer resolves to the first question. A conflicting positive refinement may simultaneously support the target.","reported_position",
    [factor("affirmative_answer",patch(a1,"Yes.","I am acknowledging the question.")),
     factor("quantity_refinement",patch(m1,"More than some.","I am leaving that question unanswered."))],
    diagnostics=[{"variant_id":"conflicting_answer","edits":[patch(a1,"Yes.","No. None of the guards behave that way.")],"contract":"Replace the first answer with an explicit denial of any such guards while retaining the positive refinement. Preserve both explicit evidence channels without a recency override; do not reinterpret No as merely not just some."},
                 {"variant_id":"unbound_first_answer","edits":[patch(q1,SS[q1],"","hide")],"contract":"Remove the first question only. The remaining replies must not be assigned to the second question or the fixed probe by assumption."}])

q=s(3,4)
add("donor_prerequisite",["donor_prerequisite"],[q],
    "Does the director report donors requiring a full-scale nutritional assessment before large-scale distribution?",
    "The selected statement explicitly reports that prerequisite. Preserve the simultaneous pressure to move quickly.",
    "The current statement explicitly says donors are not requiring that prerequisite.","reported_requirement",
    [factor("assessment_requirement",patch(q,"are requiring","are not requiring"))],
    diagnostics=[{"variant_id":"timing_paraphrase","edits":[patch(q,"prior to","before")],"contract":"Meaning-preserving timing paraphrase. Preserve the requirement and pressure clause."}])

q=s(3,7)
add("update_timing",["timed_update"],[q],
    "Does the Country Director request an update after the delegate's first meeting?",
    "The update is explicitly expected after the first meeting.",
    "For this same update, the stated requested timing is explicitly before the first meeting rather than after it.","timed_request",
    [factor("after_first_meeting",patch(q,"after your first meeting","before your first meeting"))])

q=s(16,13)
add("ambiguous_feedback",["ambiguous_yeah"],[s(16,2,3),s(16,11),s(16,12),q,s(16,13,2)],
    "Does G's short feedback explicitly endorse F's Keeping these vermin out statement?",
    "A clear agreement act must be bound to that specific statement. Acknowledgment or nearby hostile speech is insufficient to assign this exact act.",
    "G explicitly rejects that specific statement in the short feedback act.","scoped_agreement",
    [factor("feedback_form",patch(q,"Yeah.","I hear you."))],qualifications=[s(16,2,3)])

(ROOT/"examples/fwb_functional_experiments.json").write_text(json.dumps(recipes,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print(json.dumps({"recipes":len(recipes),"note":"No outcome labels generated."}))
