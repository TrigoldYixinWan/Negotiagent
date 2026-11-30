"""Sentence-preserving indexing and independently reviewable measurement queues."""
from __future__ import annotations
import json
from pathlib import Path
import shutil
import time
import yaml
from .artifacts import write_json, write_jsonl, read_jsonl
from .docx_ingest import ingest_zip
from .hierarchy import build_hierarchy
from .hierarchical_config import load_hierarchical_config
from .topic_index import fit_topic_index, retrieve
from .exploration import CandidateSpace, BudgetExplorer
from .hierarchical_config import HierarchicalConfig
from .hierarchical_measurement import validate_relation_reviews, relation_reward, validate_measurement_reviews, measured_effects


def relation_tasks(hierarchy: dict, selections: list[dict],purification:dict|None=None,functional:dict|None=None) -> list[dict]:
    lookup = {n["id"]: n for n in hierarchy["nodes"]}
    projected=None
    if purification:
        from .purification import get_annotations
        enriched={s["id"]:s for s in purification["sentences"]};lookup.update(enriched)
        projected={n["id"]:" ".join(s["text"] for s in purification["sentences"] if s["parent_id"]==n["id"] and s["structural_role"]=="active")
                   for n in hierarchy["nodes"] if n["type"]=="paragraph"}
    result = []
    for pair in selections:
        left, right = lookup[pair["source"]], lookup[pair["target"]]
        if purification and any(s["structural_role"]!="active" for s in (left,right)):
            raise ValueError("Annotation sentence cannot be a structural relation endpoint")
        annotation_context=[]
        functional_context=[]
        if functional:
            from .functional import linked_functions
            endpoints={left["id"],right["id"]}
            for original in linked_functions(functional,endpoints):
                row={k:original[k] for k in ("function_id","function_type","speaker","source","status","scope_sentence_ids","condition_spans","temporal_spans","modality_spans")}
                row["target_bindings"]=[b for b in original["target_bindings"] if b["sentence_id"] in endpoints or original["source"]["sentence_id"] in endpoints]
                row["usage"]="interpretation_and_scope_not_independent_corroboration"
                functional_context.append(row)
        if purification:
            docs={left["doc_id"],right["doc_id"]}
            for a in get_annotations(purification,anchor_ids=[left["id"],right["id"]],limit=1000):
                if a["mandatory_context"] and a["scope"]["doc_id"] in docs:
                    annotation_context.append({**a,"text":lookup[a["sentence_id"]]["text"],"usage":"attribution_and_uncertainty_metadata_only_not_structural_premise"})
        result.append({"task": "sentence_relation", "pair_id": pair["pair_id"],
                       "source": left, "target": right,
                       "contexts": {sid: projected[sid] if projected is not None else lookup[sid]["text"] for sid in {left["parent_id"], right["parent_id"]}},
                       "context_kind":"active_sentence_projection" if purification else "original_paragraph",
                       "annotation_context":annotation_context,
                       "functional_context":functional_context,
                       "documents": {did: lookup[did] for did in {left["doc_id"], right["doc_id"]}},
                       "neighbor_context": {sid: neighbor_paragraphs(hierarchy, sid,projected) for sid in {left["parent_id"], right["parent_id"]}},
                       "search_scope": pair["scope"],
                       "selection_provenance": {k:pair[k] for k in ("proposal","query","selection_mode") if k in pair},
                       "review_contract": "prompts/relations.md"})
    return result


def neighbor_paragraphs(hierarchy: dict, paragraph_id: str,projected:dict|None=None) -> list[dict]:
    paragraphs = [n for n in hierarchy["nodes"] if n["type"] == "paragraph"]
    current = next(p for p in paragraphs if p["id"] == paragraph_id)
    local = [p for p in paragraphs if p["doc_id"] == current["doc_id"]]
    position = next(i for i, p in enumerate(local) if p["id"] == paragraph_id)
    return [{"id": p["id"], "text": projected[p["id"]] if projected is not None else p["text"]} for p in local[max(0, position-1):position+2]]


def purification_inputs(config,config_path:Path)->tuple[dict,dict|None]:
    if not config.purification.enabled:return {},None
    profile_path=(config_path.parent/config.purification.profile_path).resolve()
    profile=yaml.safe_load(profile_path.read_text(encoding="utf-8"))
    review_path=config.purification.reviewed_routes_path
    reviewed=json.loads((config_path.parent/review_path).resolve().read_text(encoding="utf-8")) if review_path else None
    return profile,reviewed


def make_explorer(sentences: list[dict], config) -> BudgetExplorer:
    e = config.exploration
    space = CandidateSpace(sentences, config.seed, lexical_weight=e.lexical_weight,
                           topic_weight=e.topic_weight, scope_weight=e.scope_weight,
                           anchor_balance=e.anchor_balance)
    return BudgetExplorer(space, seed=config.seed, epsilon=e.epsilon, ucb_c=e.ucb_c,
                          max_pending_per_scope=e.max_pending_per_scope)


def prepare_hierarchical(zip_path: Path, config_path: Path, output: Path) -> dict:
    config = load_hierarchical_config(config_path)
    output.mkdir(parents=True, exist_ok=False)
    started = time.perf_counter()
    ingestion = ingest_zip(zip_path, output / "sources",preserve_whitespace=True,include_empty=True)
    documents = json.loads((output / "sources/sources.json").read_text(encoding="utf-8"))
    hierarchy = build_hierarchy(documents, config.parsing.language)
    write_json(output / "hierarchy.json", hierarchy)
    write_json(output / "config.json", config.model_dump())
    prompt_dir = (config_path.parent / config.semantics.prompt_dir).resolve()
    shutil.copytree(prompt_dir, output / "prompts")
    from .purification import purify_sentences
    profile,reviewed=purification_inputs(config,config_path)
    functional = None
    purification_config = config.purification
    if config.functional.enabled:
        from .functional import build_functional_layer, prepare_functional_tasks
        review_path = config.functional.reviewed_functions_path
        functional_review = json.loads((config_path.parent/review_path).resolve().read_text(encoding="utf-8")) if review_path else None
        functional = build_functional_layer(hierarchy, config.functional, functional_review)
        functional_prompt=(prompt_dir/config.functional.prompt_path).read_text(encoding="utf-8")
        if not functional_prompt.isascii(): raise ValueError("Functional extraction prompt must be ASCII English")
        (output/"functional_prompt.txt").write_text(functional_prompt,encoding="utf-8")
        write_jsonl(output/"functional_review_queue.jsonl", [{**t,"system_prompt_file":"functional_prompt.txt"} for t in prepare_functional_tasks(hierarchy, config.functional)])
        if functional_review: write_json(output/"functional_review_import.json", functional_review)
        purification_config = config.purification.model_copy(update={"protected_sentence_ids": sorted(set(config.purification.protected_sentence_ids) | set(functional["protected_sentence_ids"]))})
    purification=purify_sentences(hierarchy,purification_config,profile,reviewed)
    if functional is not None:
        from .functional import scope_functional_annotations
        purification = scope_functional_annotations(purification, functional, config.functional)
        write_json(output/"functional.json", functional)
    write_json(output/"purification.json",purification)
    write_json(output/"purification_profile.json",profile)
    if reviewed:write_json(output/"purification_review.json",reviewed)
    topics = fit_topic_index(hierarchy, config.topics, config.seed,purification)
    write_json(output / "topics.json", topics)
    write_json(output / "index.json", {"keywords": topics["inverted_index"],
                                       "sentence_ids":topics["active_sentence_ids"],
                                       "all_source_sentence_ids":[s["id"] for s in topics["sentences"]],
                                       "annotation_sentence_ids":purification["annotation_sentence_ids"],
                                       "annotation_keywords":topics["annotation_inverted_index"],
                                       "keyword_anchors":purification["keyword_anchors"],
                                       "paragraph_ids": [n["id"] for n in hierarchy["nodes"] if n["type"] == "paragraph"],
                                       "document_ids": [d["doc_id"] for d in documents]})
    explorer = make_explorer(topics["sentences"], config)
    selections = explorer.select(min(config.exploration.review_batch_size, config.exploration.budget))
    write_jsonl(output / "exploration.jsonl", selections)
    write_json(output / "explorer_state.json", explorer.state_dict())
    write_json(output / "exploration_summary.json", explorer.summary())
    write_jsonl(output / "review_queue.jsonl", relation_tasks(hierarchy, selections,purification,functional))
    manifest = {"schema_version": "hierarchical-1", "status": "awaiting_semantic_review",
                "documents": ingestion["documents"], "hierarchy": hierarchy["coverage"],
                "pair_universe": explorer.space.total_pairs, "initial_review_tasks": len(selections),
                "purification":purification["summary"],
                "source_preservation": "all sentence/fragment occurrences, no relevance deletion",
                "semantic_execution": "no semantic result assumed; explicit review queue",
                "elapsed_seconds": round(time.perf_counter()-started, 3)}
    write_json(output / "manifest.json", manifest)
    return manifest


def advance_hierarchical(baseline: Path, output: Path, review_paths: list[Path],
                         state_path: Path | None = None, config_path: Path | None = None,
                         next_batch: int | None = None, replan: bool = False) -> dict:
    """Fork a new run, import observed reviews, then allocate the next budget.

    Replanning explicitly reserves prior selections under new retrieval settings;
    it does not claim bit-identical continuation of an old policy protocol.
    """
    hierarchy = json.loads((baseline / "hierarchy.json").read_text(encoding="utf-8"))
    topics = json.loads((baseline / "topics.json").read_text(encoding="utf-8"))
    purification=json.loads((baseline/"purification.json").read_text(encoding="utf-8")) if (baseline/"purification.json").exists() else None
    functional=json.loads((baseline/"functional.json").read_text(encoding="utf-8")) if (baseline/"functional.json").exists() else None
    config = (load_hierarchical_config(config_path) if config_path else
              HierarchicalConfig.model_validate(json.loads((baseline / "config.json").read_text(encoding="utf-8"))))
    prior_config = HierarchicalConfig.model_validate(json.loads((baseline / "config.json").read_text(encoding="utf-8")))
    if config.parsing != prior_config.parsing or config.topics != prior_config.topics or config.seed != prior_config.seed or config.purification!=prior_config.purification or config.functional != prior_config.functional:
        raise ValueError("Parsing/topic/seed/purification changes require a fresh prepare run, not copied stale indices")
    if config_path and config.purification.enabled:
        profile,reviewed=purification_inputs(config,config_path)
        cached_profile=json.loads((baseline/"purification_profile.json").read_text(encoding="utf-8"))
        cached_review=json.loads((baseline/"purification_review.json").read_text(encoding="utf-8")) if (baseline/"purification_review.json").exists() else None
        if profile!=cached_profile or reviewed!=cached_review:raise ValueError("Purification profile/review changed; prepare a new routed index")
    if config_path and config.functional.enabled:
        path=config.functional.reviewed_functions_path
        current=json.loads((config_path.parent/path).resolve().read_text(encoding="utf-8")) if path else None
        cached=json.loads((baseline/"functional_review_import.json").read_text(encoding="utf-8")) if (baseline/"functional_review_import.json").exists() else None
        if current != cached: raise ValueError("Functional review changed; prepare a new scoped index")
        current_prompt=(config_path.parent/config.semantics.prompt_dir/config.functional.prompt_path).resolve().read_text(encoding="utf-8")
        if current_prompt != (baseline/"functional_prompt.txt").read_text(encoding="utf-8"):
            raise ValueError("Functional prompt changed; prepare a new review queue")
    tasks_by_id = {t["pair_id"]: t for path in baseline.glob("review_queue*.jsonl") for t in read_jsonl(path)}
    existing = json.loads((baseline / "relations.json").read_text(encoding="utf-8")) if (baseline / "relations.json").exists() else []
    combined = {r["pair_id"]: r for r in existing}
    for path in review_paths:
        file_ids=set()
        for r in read_jsonl(path):
            if r["pair_id"] in file_ids:
                raise ValueError("Duplicate pair review within one imported file")
            file_ids.add(r["pair_id"])
            combined[r["pair_id"]] = r
    relations = validate_relation_reviews(hierarchy, list(tasks_by_id.values()), list(combined.values()))
    if purification:
        active=set(purification["active_sentence_ids"])
        if any(r["source"] not in active or r["target"] not in active for r in relations):
            raise ValueError("Nonstructural annotation relation must be archived, not imported as an active edge")
    explorer = make_explorer(topics["sentences"], config)
    old = json.loads((state_path or baseline / "explorer_state.json").read_text(encoding="utf-8"))
    if replan:
        state = explorer.state_dict()
        state.update(selected=old["selected"], feedback=old["feedback"])
        explorer.load_state_dict(state)
    else:
        explorer.load_state_dict(old)
    # A corrected unresolved review must retract its former reward.
    state = explorer.state_dict(); state["feedback"] = {}; explorer.load_state_dict(state)
    for r in relations:
        reward = relation_reward(r,config.exploration.rewards.model_dump())
        if r["pair_id"] in explorer.selected and reward is not None:
            explorer.update(r["pair_id"], reward)
    room = max(0, config.exploration.budget - len(explorer.selected))
    rows = explorer.select(min(room, next_batch if next_batch is not None else config.exploration.review_batch_size))
    next_tasks = relation_tasks(hierarchy, rows,purification,functional)
    tasks_by_id.update({t["pair_id"]: t for t in next_tasks})
    # Validate everything before creating the immutable fork.
    if output.exists():
        raise FileExistsError("Choose a fresh run path")
    generated={"graph.json","index.html","validation.json","manifest_final.json","effects.jsonl","measurement_reviews_current.jsonl","worlds.jsonl","counterfactual_worlds.jsonl"}
    shutil.copytree(baseline, output,ignore=lambda src,names: [n for n in names if Path(src)==baseline and n in generated])
    write_json(output / "config.json", config.model_dump())
    write_json(output / "relations.json", relations)
    write_jsonl(output / "reviews.jsonl", relations)
    write_jsonl(output / "presented_review_tasks_archive.jsonl", list(tasks_by_id.values()))
    current_pairs=[{"pair_id":t["pair_id"],"source":t["source"]["id"],"target":t["target"]["id"],
                    "scope":t["search_scope"],**t.get("selection_provenance",{})} for t in tasks_by_id.values()]
    write_jsonl(output / "review_queue.jsonl", relation_tasks(hierarchy,current_pairs,purification,functional))
    # Historical batch queues remain for provenance but aren't mistaken for next tasks.
    write_jsonl(output / "next_review_tasks.jsonl", next_tasks)
    write_jsonl(output / "exploration.jsonl", list(explorer.selected.values()))
    write_json(output / "explorer_state.json", explorer.state_dict())
    summary = explorer.summary()
    summary["reviewed_relations_including_query_tasks"] = len(relations)
    write_json(output / "exploration_summary.json", summary)
    transition = {"parent_run": str(baseline.resolve()), "review_files": [str(p.resolve()) for p in review_paths],
                  "policy_replanned": replan, "next_tasks": len(next_tasks), "reviews": len(relations),
                  "status": "awaiting_semantic_review" if next_tasks else "review_import_complete"}
    write_json(output / "transition.json", transition)
    return transition


def finalize_hierarchical(run: Path, world_path: Path | None = None,
                          measurement_review_paths: list[Path] | None = None) -> dict:
    """Export a new graph from explicit review artifacts, never assumed labels."""
    from .hierarchical_ui import render_hierarchical_ui
    if (run / "graph.json").exists():
        raise FileExistsError("Final graph exists; fork the run before revising")
    config = HierarchicalConfig.model_validate(json.loads((run / "config.json").read_text(encoding="utf-8")))
    h = json.loads((run / "hierarchy.json").read_text(encoding="utf-8"))
    topics = json.loads((run / "topics.json").read_text(encoding="utf-8"))
    relations = json.loads((run / "relations.json").read_text(encoding="utf-8")) if (run / "relations.json").exists() else []
    purification=json.loads((run/"purification.json").read_text(encoding="utf-8")) if (run/"purification.json").exists() else None
    active_ids=set(purification["active_sentence_ids"]) if purification else {s["id"] for s in topics["sentences"]}
    if any(r["source"] not in active_ids or r["target"] not in active_ids for r in relations):
        raise ValueError("Annotation endpoints cannot enter the active logical graph")
    if world_path is None and (run/"measurement_inputs.jsonl").exists():
        world_path=run/"measurement_inputs.jsonl"
        if not measurement_review_paths: measurement_review_paths=[run/"measurement_review_inputs.jsonl"]
    elif world_path is None and (run/"measurement_tasks.jsonl").exists():
        raise ValueError("Measurement tasks exist; select the current reviewed cohort explicitly")
    worlds = read_jsonl(world_path) if world_path else []
    current_ids = {w["world_id"] for w in worlds}; review_map = {}
    superseded_ids = {w["supersedes_world_id"] for w in worlds if "supersedes_world_id" in w}
    skipped_superseded = []
    for path in measurement_review_paths or []:
        for r in read_jsonl(path):
            if r["world_id"] in superseded_ids:
                skipped_superseded.append(r["world_id"]); continue
            if r["world_id"] not in current_ids or r["world_id"] in review_map:
                raise ValueError("Unknown or duplicate measurement review ID; supersessions must be explicit")
            review_map[r["world_id"]] = r
    measured = validate_measurement_reviews(worlds, list(review_map.values()))
    write_jsonl(run/"measurement_inputs.jsonl",worlds)
    write_jsonl(run/"measurement_review_inputs.jsonl",list(measured.values()))
    probes = json.loads((run / "probes.json").read_text(encoding="utf-8")) if worlds else []
    for p in probes:
        referenced={sid for ids in p.get("source_sentence_links",{}).values() for sid in ids}
        if not referenced<=active_ids:raise ValueError("Existing measured source is annotation-only; reactivate explicitly or archive this measurement")
    effects = measured_effects(probes, worlds, measured, config.semantics.max_order,config.semantics.contexts)
    for w in worlds:
        w["review"] = measured.get(w["world_id"])
    write_jsonl(run / "worlds.jsonl", worlds)
    write_jsonl(run / "counterfactual_worlds.jsonl", worlds)
    write_jsonl(run / "measurement_reviews_current.jsonl", list(measured.values()))
    write_jsonl(run / "effects.jsonl", effects)
    summary = json.loads((run / "exploration_summary.json").read_text(encoding="utf-8"))
    # Non-policy query tasks are counted separately; no missing result is a negative.
    reviewed_unique = len({r["pair_id"] for r in relations if r["status"] == "reviewed"})
    summary.update(reviewed_relations_including_query_tasks=reviewed_unique,
                   unmeasured_pairs=summary["total_pairs"]-reviewed_unique)
    backend = json.loads((run / "backend_status.json").read_text(encoding="utf-8")) if (run / "backend_status.json").exists() else {}
    frames=json.loads((run/"semantic_frames.json").read_text(encoding="utf-8")) if (run/"semantic_frames.json").exists() else []
    active_frames=[];archived_frames=[]
    for original in frames:
        core=[sid for sid in original["sentence_ids"] if sid in active_ids]
        if not core:archived_frames.append(original);continue
        hidden=[sid for sid in original["sentence_ids"] if sid not in active_ids]
        active_frames.append({**original,"sentence_ids":core,"annotation_context_sentence_ids":hidden,
                              "evidence":[e for e in original["evidence"] if e["sentence_id"] in active_ids],
                              "annotation_context_evidence":[e for e in original["evidence"] if e["sentence_id"] not in active_ids],
                              "annotation_usage":"source qualification only, not a structural premise"})
    graph = {"schema_version": "hierarchical-1", "metadata": {
        "title": config.ui.title, "initial_sentence_limit": config.ui.initial_sentence_limit,
        "semantic_execution": config.semantics.execution_mode,
        "active_sentence_count":len(active_ids),"annotation_sentence_count":len(topics["sentences"])-len(active_ids),
        "causal_scope": "Source-attributed claims and semantic-response interventions; no identified real-world causality",
        "review_independence": sorted({r.get("independence","unspecified") for r in [*relations,*measured.values()]}),
        "external_api_status": backend.get("http_status", "not_checked"),
        "limitations": ["All source units retained; only selected sentence relations and local counterfactuals reviewed.",
                        "Topic weights and routing attention are not causal evidence.",
                        "Manual batch review does not enforce isolated per-world model contexts.",
                        "No corpus-wide semantic accuracy, causal accuracy or policy superiority established."]},
        "hierarchy": h, "sentences": topics["sentences"], "topics": topics["topics"],
        "purification":purification or {},
        "semantic_frames":active_frames,"archived_annotation_frames":archived_frames,
        "archived_annotation_relations":json.loads((run/"archived_annotation_relations.json").read_text(encoding="utf-8")) if (run/"archived_annotation_relations.json").exists() else [],
        "relations": relations, "effects": effects, "worlds": worlds, "probes": probes,
        "exploration": summary, "index": json.loads((run / "index.json").read_text(encoding="utf-8"))}
    if (run/"functional.json").exists():
        graph["functional"] = json.loads((run/"functional.json").read_text(encoding="utf-8"))
        if (run/"functional_comparison.json").exists():
            graph["functional_comparison"] = json.loads((run/"functional_comparison.json").read_text(encoding="utf-8"))
        if (run/"functional_measurements.json").exists():
            fm=json.loads((run/"functional_measurements.json").read_text(encoding="utf-8"))
            graph["functional_measurements"]=fm
            graph["probes"] = [*probes,*fm["probes"]]
            graph["worlds"] = [*worlds,*fm["worlds"]]
            graph["effects"] = [*effects,*fm["effects"]]
        graph["metadata"]["functional_execution"] = graph["functional"]["summary"]["execution"]
        graph["metadata"]["limitations"].append("Functional and new counterfactual pilot annotations are assistant-reviewed; no independent human gold.")
    write_json(run / "graph.json", graph)
    (run / "index.html").write_text(render_hierarchical_ui(graph), encoding="utf-8")
    report = {"hierarchy": h["coverage"], "relations_reviewed": reviewed_unique,
              "purification":purification["summary"] if purification else {"enabled":False},
              "worlds": len(worlds), "reviewed_worlds": len(measured), "effect_records": len(effects),
              "identified_effect_records": sum(e["status"] == "measured" for e in effects),
              "unidentified_effect_records": sum(e["status"] != "measured" for e in effects),
              "unknown_world_support": sum(r["support"] is None for r in measured.values()),
              "superseded_reviews_skipped": skipped_superseded,
              "review_scope": "same-family pilot; quotation/contract validation is not semantic ground truth",
              "external_model_completions": backend.get("successful_external_completions", 0),
              "llm_training_examples": 0, "llm_training_epochs": 0,
              "lda_fit_paragraphs":len(topics["fit_paragraph_ids"]),
              "judgment_blinding":"treatment-aware current text; batch context isolation not enforced"}
    if "functional" in graph:
        report["functional"] = graph["functional"]["summary"]
        report["functional_counterfactual"] = graph.get("functional_measurements",{}).get("summary",{})
    write_json(run / "validation.json", report)
    functional_summary=graph.get("functional_measurements",{}).get("summary",{})
    functional_complete=not functional_summary or functional_summary["worlds"]==functional_summary["semantic_reviews"]==functional_summary["validity_reviews"]
    write_json(run / "manifest_final.json",{"status":"pilot_complete" if worlds and len(measured)==len(worlds) and functional_complete else "indexed_partial_measurement",
                                            "validation":report,"graph":"graph.json","ui":"index.html"})
    return report


def refine_hierarchical(baseline:Path,zip_path:Path,config_path:Path,output:Path,finalize:bool=True)->dict:
    """Rebuild routed topics/frontier; retain exact-source prior judgments explicitly."""
    prepare_hierarchical(zip_path,config_path,output)
    h=json.loads((output/"hierarchy.json").read_text(encoding="utf-8"))
    previous=json.loads((baseline/"hierarchy.json").read_text(encoding="utf-8"))
    sentences=lambda data:{n["id"]:n["text"] for n in data["nodes"] if n["type"]=="sentence"}
    if sentences(h)!=sentences(previous):raise ValueError("Source sentences changed; old judgments cannot be transferred automatically")
    pure=json.loads((output/"purification.json").read_text(encoding="utf-8"));active=set(pure["active_sentence_ids"])
    functional=json.loads((output/"functional.json").read_text(encoding="utf-8")) if (output/"functional.json").exists() else None
    old=json.loads((baseline/"relations.json").read_text(encoding="utf-8")) if (baseline/"relations.json").exists() else []
    retained=[];archived=[]
    for r in old:
        record={**r,"review_transfer":{"baseline":str(baseline.resolve()),"source_sentences_unchanged":True,"not_rejudged_after_routing":True}}
        (retained if r["source"] in active and r["target"] in active else archived).append(record)
    write_json(output/"relations.json",retained);write_json(output/"archived_annotation_relations.json",archived)
    # Retained labels need current task registrations for subsequent advance.
    cfg=HierarchicalConfig.model_validate(json.loads((output/"config.json").read_text(encoding="utf-8")))
    topics=json.loads((output/"topics.json").read_text(encoding="utf-8"))
    explorer=make_explorer(topics["sentences"],cfg)
    explorer.load_state_dict(json.loads((output/"explorer_state.json").read_text(encoding="utf-8")))
    pending=read_jsonl(output/"review_queue.jsonl")
    registry={t["pair_id"]:t for t in pending};known={r["pair_id"] for r in retained}
    for r in retained:
        pair={"pair_id":r["pair_id"],"source":r["source"],"target":r["target"],
              "scope":explorer.space.scope(r["source"],r["target"]),"proposal":"retained_source_review_not_new_discovery"}
        task=relation_tasks(h,[pair],pure,functional)[0];task["review_status"]="previously_reviewed"
        registry[r["pair_id"]]=task
        reward=relation_reward(r,cfg.exploration.rewards.model_dump())
        if r["pair_id"] in explorer.selected and reward is not None:
            explorer.update(r["pair_id"],reward)
            explorer.selected[r["pair_id"]]["feedback_origin"]="transferred_source_review_not_new_measurement"
    write_jsonl(output/"review_queue.jsonl",list(registry.values()))
    write_jsonl(output/"next_review_tasks.jsonl",[t for t in pending if t["pair_id"] not in known])
    write_json(output/"explorer_state.json",explorer.state_dict())
    write_json(output/"exploration_summary.json",explorer.summary())
    write_jsonl(output/"exploration.jsonl",list(explorer.selected.values()))
    for name in ("semantic_frames.json","probes.json","measurement_inputs.jsonl","measurement_review_inputs.jsonl","backend_status.json","world_replay_validation.json"):
        if (baseline/name).exists():shutil.copyfile(baseline/name,output/name)
    if (output/"functional.json").exists():
        from .functional import functional_comparison
        layer=json.loads((output/"functional.json").read_text(encoding="utf-8"))
        previous_pure=json.loads((baseline/"purification.json").read_text(encoding="utf-8"))
        write_json(output/"functional_comparison.json",functional_comparison(previous_pure,pure,layer))
    report=finalize_hierarchical(output) if finalize else {"status":"awaiting_functional_measurement"}
    transfer={"baseline":str(baseline.resolve()),"retained_active_relations":len(retained),"archived_annotation_relations":len(archived),
              "frontier_reset":"new active-only universe; old policy state not resumed",
              "retained_review_registry":len(retained),"new_pending_review_tasks":sum(t["pair_id"] not in known for t in pending),
              "measurement_reuse":"prior fixed text cohorts copied unchanged; no new semantic scoring claimed",
              "source_sentences_unchanged":True}
    write_json(output/"purification_transfer.json",transfer)
    return {"validation":report,"transfer":transfer}
