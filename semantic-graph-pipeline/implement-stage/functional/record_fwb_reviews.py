"""Materialize the assistant's explicit review of the displayed world snapshots.

Hard-coded world IDs below refer to texts inspected in this task. This is not
an automatic scorer. Changed world text/probe causes an ID mismatch and needs
fresh semantic review. Production runs only import exported snapshot files.
"""
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
plan=json.loads((ROOT/"runs/fwb_functional_checked/functional_experiment_plan.json").read_text(encoding="utf-8"))
worlds={w["world_id"]:w for w in plan["worlds"]}
judgments=[]


def record(wid,support,refutation,evidence,rationale,valid=True,edit_reason=None):
    assert wid in worlds,"Changed text/probe requires fresh review: "+wid
    judgments.append((wid,support,refutation,evidence,rationale,valid,edit_reason))


record("fw_669de16e85227e122f6c",0,0,[],"G offers reporting rather than confiscation and F only acknowledges. The specified accepted help offer is absent; no explicit refusal.")
record("fw_2358adb59775e468fa3d",0,0,[],"F accepts a different reporting offer. Acceptance must retain the actual offer content; no confiscation help is offered.")
record("fw_25b6cb0860d1b7d68402",0,0,[],"The conditional confiscation offer remains, but F's understanding reply does not express acceptance.")
record("fw_1bfb5938e5d4366cf827",1,0,[("support","d16:p015:s001"),("support","d16:p016:s001")],"In this adjacent reported exchange, F's You got it accepts G's help offer under its hoarding condition. It does not establish actual action or verify the screenshot.")
record("fw_f4b1c6e86753ebd9269d",None,None,[],"The short reply has no visible offer to resolve against. The fixed question cannot supply the missing premise.",None,"The literal removal is replayable, but it leaves You got it without an identifiable proposal. No silent rebinding is justified.")
record("fw_714a7e636a4d8cb5d7a0",1,0,[("support","d16:p015:s001"),("support","d16:p016:s001")],"Explicit agreement resolves to the immediately preceding conditional help offer; the condition remains attached.",True,"The explicit acceptance paraphrase keeps G's offer, both speakers and the hoarding condition unchanged.")

record("fw_0fdac16adbf853689336",0,0,[],"The condition concerns office closure and the speaker expresses suspicion. Neither satisfies the specific exclusion-based promise; no explicit denial of such a promise.")
record("fw_8049fabc657f01b21fd6",0,0,[],"There is a promise, but its antecedent is office closure, not exclusion of guards from food assistance. Do not replace the fixed target with the current condition.")
record("fw_a04d2592bcb716b11aee",0,0,[],"The original exclusion condition remains, but I suspect that is an epistemic prediction rather than an explicit commitment.")
record("fw_439e43fa244beb65f9a1",1,0,[("support","d17:p001:s001"),("support","d17:p001:s002")],"The self-identified guard explicitly promises noncooperation under the exclusion condition. No converse or actual fulfillment follows.")
record("fw_3d278561c905fa4c8662",None,None,[],"Do not score an effect for a world violating the declared condition-preservation contract.",False,"The edit removes the exclusion condition even though this diagnostic contract expressly requires preserving it. An unconditional promise cannot substitute for the intended edited unit.")
record("fw_6b37a8a74388f228a4a3",1,0,[("support","d17:p001:s001"),("support","d17:p001:s002")],"I give you my word preserves promise force and the original exclusion antecedent.",True,"The promise wording changes while the entire original condition and noncooperation consequence remain intact.")

record("fw_4ac9fcc72405434214c9",0,0,[],"The first question receives acknowledgment and an explicit non-answer. The second pair of answers concerns refugees and cannot support the guards proposition.")
record("fw_568668e06fb5786a49e3",1,0,[("support","d14:p004:s001"),("support","d14:p004:s003")],"More than some provides a positive quantity refinement for the first guards question even without the first Yes. No numerical threshold is inferred.")
record("fw_cb41bfaebee2be513857",1,0,[("support","d14:p004:s001"),("support","d14:p004:s002")],"The first Yes answers the guards question affirmatively. The following non-answer adds no quantity; the second question is a different binding.")
record("fw_2a3096c81395b6099e60",1,0,[("support","d14:p004:s001"),("support","d14:p004:s002"),("support","d14:p004:s003")],"Both the first Yes and its positive quantity refinement affirm the guards proposition. They are overlapping evidence rather than two independent corroborating sources.")
record("fw_3d9c7441043614351b8c",1,1,[("support","d14:p004:s001"),("support","d14:p004:s003"),("refutation","d14:p004:s001"),("refutation","d14:p004:s002")],"Under the declared independent-evidence contract, More than some supports the first proposition while None of the guards behave that way explicitly refutes it. No latest-answer override is applied.",True,"The diagnostic explicitly requests contradictory evidence and preserves it. Conflict is not an edit-validity failure; the denial avoids the ambiguous not just some reading of bare No.")
record("fw_6a53dba45402a702d25c",None,None,[],"Without the first question, the initial Yes and More than some have unresolved objects. The later question must not retroactively supply their target.",None,"The first antecedent was removed while dependent fragments remain. The target cannot be recovered from the query or silently reassigned to the second question.")

record("fw_0f9ef42279557319d89a",0,1,[("refutation","d03:p004:s001")],"The director now explicitly reports donors are not requiring the pre-distribution assessment. The pressure to move quickly remains unchanged.")
record("fw_980162c0b63f674b41d8",1,0,[("support","d03:p004:s001")],"The requirement is explicitly prior to large-scale distribution; simultaneous urgency does not cancel it.")
record("fw_2bd4ba0b38df9dddd95f",1,0,[("support","d03:p004:s001")],"Before preserves the prior to prerequisite and the urgency clause.",True,"Only the timing connective is paraphrased; requirement, scope and urgency remain unchanged.")
record("fw_130cf80fe7340ba430d7",0,1,[("refutation","d03:p007:s001")],"The fixed same-update timing contract treats the explicit before request as contrary to the after request. No broader real-world scheduling conclusion is made.")
record("fw_4d764fed53f2c7f75ac7",1,0,[("support","d03:p007:s001")],"The director explicitly expects an update after the first meeting.")
record("fw_99da88726bd965691d37",None,None,[],"The feedback may signal hearing/understanding, but this local excerpt does not establish an exact endorsement binding for the short act. Nearby hostile speech cannot fill that function automatically.",True,"The literal feedback-form change preserves speaker, adjacent context and the unverified-source warning. It does not resolve the original target ambiguity.")
record("fw_75692ee78c14dc9f8caf",None,None,[],"Yeah can be acknowledgment or assent to a preceding fragment/composite. Retain the ambiguous target and force rather than inventing explicit endorsement.",True,"This is the unchanged reported excerpt. Its original ambiguity is retained rather than repaired.")

assert len(judgments)==len(worlds)==len({j[0] for j in judgments})
semantic=[];validity=[]
for wid,support,refutation,evidence,rationale,valid,edit_reason in judgments:
    w=worlds[wid]; visible={e["sentence_id"]:e["quote"] for e in w["current_evidence"]}
    citations=[{"channel":c,"sentence_id":sid,"quote":visible[sid]} for c,sid in evidence]
    for e in w["current_evidence"]:
        if e.get("evidence_kind")=="archive_filename_metadata":
            for channel,value in (("support",support),("refutation",refutation)):
                if value==1: citations.append({"channel":channel,"sentence_id":e["sentence_id"],"quote":e["quote"]})
    semantic.append({"world_id":wid,"reviewed_text":w["text"],"support":support,"refutation":refutation,
                     "evidence":citations,
                     "rationale":rationale,"reviewer":"current_codex_assistant","role":"semantic",
                     "independence":"same_family_provisional","execution":"assistant_review_import"})
    validity.append({"world_id":wid,"reviewed_text":w["text"],"reviewed_original_text":w["original_text"],"reviewed_edit_contract":w["edit_contract"],
                     "edit_valid":valid,"rationale":edit_reason or "Reviewed literal span replacements preserve source speaker labels, non-target clauses and declared context. Any change to content, function or condition is explicitly authorized by this experiment.",
                     "reviewer":"current_codex_assistant","role":"edit_validity","independence":"same_family_provisional","execution":"assistant_review_import"})
for name,rows in [("fwb_functional_semantic_reviews.jsonl",semantic),("fwb_functional_edit_reviews.jsonl",validity)]:
    (ROOT/"examples"/name).write_text("".join(json.dumps(r,ensure_ascii=False)+"\n" for r in rows),encoding="utf-8")
print(json.dumps({"semantic_reviews":len(semantic),"edit_reviews":len(validity),"execution":"assistant_review_import","independence":"same_family_provisional"}))
