"""Query, live review and change-impact helpers; no implicit model fallback."""
import json
from pathlib import Path
from .artifacts import read_jsonl, write_jsonl
from .topic_index import retrieve, expand_relations
from .config import load_config
from .providers import make_provider
from .hierarchical_config import load_hierarchical_config


def query_graph(run: Path, query: str, max_hops: int | None = None, limit: int | None = None,include_annotations:bool=False) -> dict:
    from .hierarchical_config import HierarchicalConfig
    cfg=HierarchicalConfig.model_validate(json.loads((run/"config.json").read_text(encoding="utf-8")))
    max_hops=cfg.expansion.max_hops if max_hops is None else max_hops
    limit=cfg.expansion.max_results if limit is None else limit
    if max_hops<0 or limit<1: raise ValueError("Invalid traversal limit")
    h = json.loads((run / "hierarchy.json").read_text(encoding="utf-8"))
    topics = json.loads((run / "topics.json").read_text(encoding="utf-8"))
    pure=json.loads((run/"purification.json").read_text(encoding="utf-8")) if (run/"purification.json").exists() else None
    relations = json.loads((run / "relations.json").read_text(encoding="utf-8")) if (run / "relations.json").exists() else []
    direct = retrieve(h, topics, query, limit)
    active={s["id"] for s in topics["sentences"] if s.get("structural_role","active")=="active"}
    relations=[r for r in relations if r["source"] in active and r["target"] in active]
    expanded = expand_relations([d["sentence_id"] for d in direct], relations, max_hops, limit)
    ids = {r["sentence_id"] for r in direct + expanded}
    annotations=[]
    if pure:
        from .purification import get_annotations
        mandatory=[a for a in get_annotations(pure,anchor_ids=list(ids),limit=10000) if a["mandatory_context"]] if ids else []
        if include_annotations:
            lookup={n["id"]:n for n in h["nodes"]}
            if query in lookup and lookup[query]["type"]=="sentence":
                called=get_annotations(pure,anchor_ids=[query],limit=limit)
            elif query in lookup:
                scoped=retrieve(h,topics,query,limit,annotations_only=True)
                called=get_annotations(pure,anchor_ids=[r["sentence_id"] for r in scoped],limit=limit) if scoped else []
            else:
                # A corpus keyword request must not inherit the docs of top active hits.
                keyword_rows=get_annotations(pure,keywords=[query],limit=limit)
                hidden=retrieve(h,topics,query,limit,annotations_only=True)
                literal_rows=get_annotations(pure,anchor_ids=[r["sentence_id"] for r in hidden],limit=limit) if hidden else []
                merged={a["id"]:a for a in [*keyword_rows,*literal_rows]}
                selected=[a for a in merged.values() if not a["mandatory_context"]][:limit]
                qualifications=[a for a in merged.values() if a["mandatory_context"]]
                called=[*qualifications,*selected]
            annotations=list({a["id"]:a for a in [*mandatory,*called]}.values())
        else:annotations=mandatory
    functional=[]
    if (run/"functional.json").exists():
        from .functional import linked_functions
        layer=json.loads((run/"functional.json").read_text(encoding="utf-8"))
        functional=linked_functions(layer,ids|({query} if query in {s["id"] for s in topics["sentences"]} else set()))
    return {"query": query, "matches": direct, "expanded": expanded,
            "functional_records":functional,
            "sentences": [s for s in topics["sentences"] if s["id"] in ids],
            "background_annotations":annotations,"annotations_explicitly_requested":include_annotations,
            "annotation_matches":[a for a in annotations if not a["mandatory_context"]],
            "mandatory_annotation_context":[a for a in annotations if a["mandatory_context"]],
            "annotation_contract":"background metadata never enters structural paths or logical premises",
            "inference_status": "retrieved_evidence_not_automatically_derived_truth"}


def semantic_payload(world: dict) -> dict:
    """Omit structured masks/patches/answers; text retains treatment markers."""
    return {"world_id": world["world_id"], "text": world["text"],
            "probe": {k: world["probe"][k] for k in ("probe_id", "question", "support_rule", "refutation_rule", "limits")}}


def review_external(tasks_path: Path, output_path: Path, prompt_path: Path, model_config: Path,
                    env: dict, kind: str, max_calls: int = 12,validity_path:Path|None=None) -> dict:
    if output_path.exists():
        raise FileExistsError("Use a new review artifact")
    tasks = read_jsonl(tasks_path)
    if len(tasks) > max_calls:
        raise ValueError("Review queue exceeds explicit call budget; split the queue")
    provider = make_provider(load_config(model_config).models.primary, env)
    if provider.synthetic:
        raise ValueError("External review requires a real model provider, not a fixture")
    prompt = prompt_path.read_text(encoding="utf-8")
    validity={}
    if kind=="measurement":
        if validity_path is None: raise ValueError("Semantic-only API measurement requires separately reviewed edit validity")
        for r in read_jsonl(validity_path):
            if r["world_id"] in validity: raise ValueError("Duplicate validity review")
            validity[r["world_id"]]=r
    results = []
    for task in tasks:
        payload = semantic_payload(task) if kind == "measurement" else task
        # Measurement validity requires a separate original/control edit review.
        stage={"measurement":"judge","edit":"edit_review","relations":"candidates"}[kind]
        answer = provider.complete(stage, payload, prompt)
        answer["reviewer"]=provider.identity["model"]
        answer["independence"]="single_model_external_not_ground_truth"
        if kind=="measurement":
            v=validity.get(task["world_id"])
            if not v: raise ValueError("Missing separate edit validity for current task")
            answer.update(edit_valid=v["edit_valid"],background_valid=v["background_valid"],validity_reviewer=v["reviewer"],validity_rationale=v["rationale"])
        results.append(answer)
    write_jsonl(output_path, results)
    return {"reviews": len(results), "execution_mode": "external_api", "model": provider.identity["model"],
            "note": "Import validators still required; no fixture fallback"}


def change_plan(baseline: Path, config_path: Path) -> dict:
    old = json.loads((baseline / "config.json").read_text(encoding="utf-8"))
    new = load_hierarchical_config(config_path).model_dump()
    downstream = {"parsing": ["hierarchy", "topics", "exploration", "reviews", "effects", "UI"],
                  "functional":["functional review/bindings", "protected routes", "scoped annotation attachments", "probe/edit contracts", "effects", "UI"],
                  "purification":["routing","active topics","active indices","new frontier","archive hidden-endpoint relations","UI"],
                  "topics": ["topics", "indices", "exploration", "UI"],
                  "exploration": ["future exploration; retain valid existing text reviews", "UI"],
                  "semantics": ["semantic review contracts", "effects", "UI"],
                  "expansion": ["query traversal", "UI"], "ui": ["UI"],
                  "seed": ["topics", "exploration", "UI"], "schema_version": ["all stages"]}
    changed = [{"section": key, "before": old.get(key), "after": value, "recompute": downstream[key]}
               for key, value in new.items() if old.get(key) != value]
    if new["purification"]["enabled"]:
        from .hierarchical_pipeline import purification_inputs
        cfg=load_hierarchical_config(config_path);profile,review=purification_inputs(cfg,config_path)
        old_profile=json.loads((baseline/"purification_profile.json").read_text(encoding="utf-8")) if (baseline/"purification_profile.json").exists() else None
        old_review=json.loads((baseline/"purification_review.json").read_text(encoding="utf-8")) if (baseline/"purification_review.json").exists() else None
        if profile!=old_profile or review!=old_review:
            changed.append({"section":"purification.referenced_file_content","profile_changed":profile!=old_profile,
                            "routing_review_changed":review!=old_review,"recompute":downstream["purification"]})
    if new["functional"]["enabled"]:
        fc=new["functional"]
        path=fc["reviewed_functions_path"]
        current=json.loads((config_path.parent/path).resolve().read_text(encoding="utf-8")) if path else None
        cached=json.loads((baseline/"functional_review_import.json").read_text(encoding="utf-8")) if (baseline/"functional_review_import.json").exists() else None
        prompt=(config_path.parent/new["semantics"]["prompt_dir"]/fc["prompt_path"]).resolve().read_text(encoding="utf-8")
        old_prompt=(baseline/"functional_prompt.txt").read_text(encoding="utf-8") if (baseline/"functional_prompt.txt").exists() else None
        if current!=cached or prompt!=old_prompt:
            changed.append({"section":"functional.referenced_file_content","review_changed":current!=cached,
                            "prompt_changed":prompt!=old_prompt,"recompute":downstream["functional"]})
    return {"changes": changed, "baseline_modified": False,
            "rules": "Fork run; do not reuse reviews after text/probe changes; topic-only changes don't invalidate source claims."}
