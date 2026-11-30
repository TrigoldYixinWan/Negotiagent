import json
from pathlib import Path
from collections import Counter
root=Path("semantic-graph-pipeline")
graph_path=root/"runs/fwb_graph_release/raw_logical_graph.json"
g=json.loads(graph_path.read_text(encoding="utf-8"))
cited={(c["doc_id"],c["paragraph_id"]) for x in g["nodes"]+g["edges"] for c in x["citations"]}
other=[d for d in g["documents"] if d["doc_id"]!="d12"]
stats={
 "documents":len(g["documents"]),"retained_paragraphs":sum(len(d["paragraphs"]) for d in g["documents"]),
 "cited_paragraphs":len(cited),"nonlog_paragraphs":sum(len(d["paragraphs"]) for d in other),
 "nonlog_cited":sum((d["doc_id"],p["paragraph_id"]) in cited for d in other for p in d["paragraphs"]),
 "nodes_by_epistemic":dict(Counter(n["epistemic"] for n in g["nodes"])),
 "edges_by_basis":dict(Counter(e["basis"] for e in g["edges"])),
 "edges_by_kind":dict(Counter(e["kind"] for e in g["edges"])),
 "experiments":len(g["experiments"]),
 "positive_and_opposing_rule_counts":[{"id":e["id"],"support_terms":len(e["support_terms"]),"refutation_terms":len(e["refutation_terms"])} for e in g["experiments"]],
 "world_states":sum(len(e["worlds"]) for e in g["experiments"]),
 "effect_channels":dict(Counter(e["channel"] for x in g["experiments"] for e in x["effects"]))
}
findings=[
 {"id":"FWA-001","area":"information_coverage","status":"open","observation":"All source text retained, but citation coverage is not proposition recall.","examples":["79/296 paragraphs cited; excluding security log,64/95 cited"],"action":"Create independently reviewed proposition coverage ledger; classify uncited paragraphs rather than infer missing-information rate."},
 {"id":"FWA-002","area":"omitted_interests","status":"open","observation":"Commander order/stability goal, prior relationship problem, and guards' discussed job alternatives are not individually represented.","source_refs":["d02:p010","d06:p001","d16:p007","d16:p008"],"action":"Add attributed goal, relationship and claimed outside-option nodes; retain unverified status."},
 {"id":"FWA-003","area":"attribution_in_labels","status":"open","observation":"Some short labels omit assertor, speech act or modality although details retain them.","node_ids":["a007","a012","a018","a019","a031"],"action":"Render speaker + speech act + scoped proposition; separate source route and verification status."},
 {"id":"FWA-004","area":"normalization_drift","status":"open","observation":"a052 compresses guard hostility toward refugees and refugee resentment of HfA friendliness toward guards into bilateral distrust.","node_ids":["a052"],"source_refs":["d14:p004"],"action":"Split into attributed directional claims; preserve partial quantifiers and third-party target."},
 {"id":"FWA-005","area":"edge_semantics","status":"open","observation":"Some conditions/context edges have targets or explicitness broader than connecting source phrase.","edge_ids":["e003","e022","e043"],"action":"Use scoped actions as targets, distinguish source-stated reason/condition from analyst mapping, require relation-specific citation."},
 {"id":"FWA-006","area":"scope_of_scoring","status":"open","observation":"Values come from declared DNF and disabled_variables, not language interpretation of rendered world text.","code":"src/semgraph/reviewed_corpus.py:_score","action":"Retain symbolic model as baseline; independently score actual worlds with fixed ICL and no formula/expected-label leakage."},
 {"id":"FWA-007","area":"opposing_paths","status":"open","observation":"All four refutation_terms lists are empty;32 opposing-channel effect rows are structurally zero.","action":"Define explicit opposing evidence per probe, include both/neither calibration cases; avoid treating requirement incompatibility as fact contradiction."},
 {"id":"FWA-008","area":"query_frame","status":"open","observation":"Current probes prioritize FWB constraints and protection concerns.","action":"Separate descriptive raw graph from party-scoped probe sets; include commander, guard, host, refugee, donor and other-NGO frames where supported."},
 {"id":"FWA-009","area":"background_correction","status":"open","observation":"Target binding controls exist; no Encoder background subtraction or empirical general-language null was run for this corpus.","action":"Validate control preservation and binding break independently; measure raw/control text responses before residual inference."},
 {"id":"FWA-010","area":"verification_scope","status":"open","observation":"Exact citation checks and code tests do not establish semantic recall, edge correctness or neutrality.","action":"Audit missing claims, source dependence, source-specific inferential direction and observer judgments independently."}
]
out=root/"runs/fwb_audit_20261113"
out.mkdir(parents=True,exist_ok=False)
(out/"audit.json").write_text(json.dumps({"date":"2026-11-13","baseline":str(graph_path),"scope":"Full structural statistics, all short labels inspected, selected source/edge semantic checks; not gold-standard exhaustive neutrality scoring.","stats":stats,"findings":findings,"existing_graph_modified":False},ensure_ascii=False,indent=2),encoding="utf-8")
print(json.dumps({"saved":str(out/"audit.json"),"findings":len(findings),"stats":stats},ensure_ascii=True,indent=2))

