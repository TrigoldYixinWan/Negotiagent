# Shared implementation contracts (v1)
All owners implement these wire contracts; adding fields requires coordination. All maintained prompts/instructions/examples are English.

## Python modules and owners
- contracts.py + config.py: contracts/config owner.
- providers.py + prompts/*.md: backend owner.
- synthetic.py + synthetic tests: dataset owner.
- pipeline.py, experiments.py, artifacts.py, cli.py: root.
- tuning.py + docs: root first, reviewer later.

## Data contracts (Pydantic; extra fields forbidden)
Document: doc_id:str, text:str, source_path:str|None=None.
Segment: source_id:str, text:str, start:int, end:int.
Unit: unit_id:str, kind:fact|rule|metadata|unresolved, source_id:str, quote:str, text:str,
      atom:str|None=None, requires:list[str]=[], concludes:str|None=None,
      edit_group:str|None=None, editable:bool=False, unresolved:list[str]=[].
Probe: probe_id:str, target:str, opposing_target:str, fixed_units:list[str],
       editable_units:list[str], withhold_units:list[str]=[], unresolved:list[str]=[].
Candidate: candidate_id:str, probe_id:str, members:list[str], reason:str.
Patch: unit_id:str, old_text:str, new_text:str.
Control: control_id:str, patches:list[Patch], preserves:list[str]=[], changes:list[str]=[], mismatches:list[str]=[].
EvidencePath: unit_ids:list[str], target:str.
Response: support:0|1|None, refutation:0|1|None,
          support_paths:list[EvidencePath]=[], refutation_paths:list[EvidencePath]=[],
          scope_checked:bool=True, unresolved:list[str]=[],
          coverage_status:complete_for_contract|partial|unresolved.
AuditIssue: severity:info|warning|error, reason:str, unit_ids:list[str]=[].

Stage responses:
extract -> {units:list[Unit], unparsed:list[dict]=[]}
normalize -> {units:list[Unit], notes:list[str]=[]}
probes -> {probes:list[Probe], notes:list[str]=[]}
candidates -> {candidates:list[Candidate]}
controls -> {controls:list[Control]}
edit_review -> {valid:bool, violations:list[str]=[], unresolved:list[str]=[]}
judge -> Response
audit -> {issues:list[AuditIssue]=[], unmeasured_candidates:list[Candidate]=[]}
Export STAGE_MODELS mapping, Document, Segment, Unit, Probe, Candidate, Patch, Control, Response.

## Config (YAML; nested extra forbid; config paths relative to config file)
PipelineConfig:
schema_version:"1"; prompts_dir:str="../prompts"; seed:int=42;
models: {primary:ModelConfig, reviewer:ModelConfig, escalation:ModelConfig|None}
ModelConfig: kind:fixture|openai_compatible, model:str="synthetic-rule-v1",
            base_url:str|None=None, api_key_env:str="LLM_API_KEY", timeout_seconds:float=60,
            max_retries:int=1, temperature:float|None=0, max_tokens:int=2500,
            json_mode:bool=True.
stages: {enabled:list[str] = all eight task names}
sampling: {max_order:int=3, contexts:list[empty|full]=[empty,full],
           max_real_worlds_per_probe:int=64, max_candidates_per_probe:int=32}
background: {control_count:int=2, required:bool=True}
review: {blind_judgment:bool=True, escalation:whole_family|abstain="whole_family",
         max_structure_retries:int=1}
quality: {min_source_coverage:float=1, fail_on_audit_error:bool=True,
          require_complete_evidence:bool=True, min_valid_world_fraction:float=1}
execution: {max_backend_calls:int=10000, max_input_chars:int=50000,
            use_cache:bool=True}
Export load_config(path, overrides:list[str]|None=None)->PipelineConfig;
resolve_prompts_dir(config_path,config)->Path.
No API secrets ever in config; named env lookup only. Optional interpolation of base_url/model from env supported explicitly if documented, never keys.
Registry must cover every adjustable leaf, point to stages needing rerun, and track changed prompts.

## Provider interface
class Provider:
 identity: dict (kind,model,revision if present; no secrets)
 synthetic: bool
 complete(task:str, payload:dict, system_prompt:str)->dict

make_provider(model_config, env:dict|None=None)->Provider
No provider silently switches from live to fixture.
OpenAI-compatible uses /chat/completions if base_url ends in /v1 or host root;
if already ends in /chat/completions keep it. Read LLM_API_URL/LLM_MODEL via env overrides when requested; never infer from a Codex login.
Tasks' payload uses typed records serialized to plain dict:
extract: {document:{doc_id,text},segments:[Segment]}
normalize: {document,units:[Unit],segments}
probes: {document,units:[Unit]}
candidates: {units:[Unit],probes:[Probe],cooccurrence:[...]}
controls: {document,units:[Unit],probes:[Probe],control_count}
edit_review: {world_id,operation,before_text,after_text,edits:[dict],evidence:[{unit_id,text}]}
judge: {world_id,probe:{target,opposing_target},evidence:[{unit_id,text}],text,contract:{...}}
audit: {document,units:[Unit],probes:[Probe],candidates:[Candidate],coverage:dict}
judge payload MUST NOT include real/control labels, expected truth, full unedited original, sibling worlds, or another judge answer.

## Synthetic module interface
generate_dataset(output_dir:Path, seed:int=42, variants:int=1)->dict
writes documents.jsonl and gold.json with independent expected responses/effects.
parse_document(document:dict,segments:list[dict])->list[dict Unit]
normalize_units(units:list[dict])->list[dict]
make_probes(units:list[dict])->list[dict Probe]
make_candidates(units:list[dict],probes:list[dict])->list[dict Candidate]
make_controls(units:list[dict],probes:list[dict],count:int)->list[dict Control]
review_edit(payload:dict)->dict valid/violations/unresolved
judge(payload:dict)->dict Response, deriving exclusively from current evidence text.
audit_document(payload:dict)->dict audit result
Raise explicit errors on unsupported grammar; never silently guess natural-document meaning.
Expected outputs in gold.json must not be loaded by provider/pipeline. Separate evaluation imports gold afterward.

## Full CLI target
python run.py smoke --output DIR (already runs)
python run.py generate --output DIR [--seed 42]
python run.py run --input documents.jsonl --config configs/default.yaml --output NEW_DIR [--set key=value] [--env-file PATH]
python run.py demo --output NEW_DIR
python run.py evaluate --run RUN_DIR --gold GOLD_FILE
python run.py designs [--json]
python run.py plan-change --baseline RUN_DIR --config CFG [--set key=value]
python run.py validate-prompts [--config CFG]
Outputs immutable NEW_DIR except cache file inside run; rerun to new directory can reuse explicit cache through configuration later only if actually implemented.

