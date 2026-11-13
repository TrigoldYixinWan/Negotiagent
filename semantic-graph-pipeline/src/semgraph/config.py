"""Typed adjustment surface for the ICL pipeline.

Load configuration before execution. Model/base_url environment placeholders
are deliberately preserved until provider construction, so an explicit env file
can be applied without copying secrets into configuration snapshots.
"""
from __future__ import annotations

import copy
import re
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .contracts import STAGE_MODELS

TASKS = tuple(STAGE_MODELS)
MANDATORY_TASKS = frozenset(TASKS) - {"audit"}
ENV_REFERENCE = re.compile(r"^\$\{[A-Za-z_][A-Za-z0-9_]*\}$")


class ConfigModel(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True, strict=True)


class ModelConfig(ConfigModel):
    kind: Literal["fixture", "openai_compatible"] = "fixture"
    model: str = Field(default="synthetic-rule-v1", min_length=1)
    base_url: str | None = None
    api_key_env: str = Field(default="LLM_API_KEY", pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")
    timeout_seconds: float = Field(default=60.0, gt=0)
    max_retries: int = Field(default=1, ge=0, strict=True)
    temperature: float | None = Field(default=0.0, ge=0, le=2)
    max_tokens: int = Field(default=2500, gt=0, strict=True)
    json_mode: bool = True

    @field_validator("model", "base_url")
    @classmethod
    def nonempty_trimmed(cls, value: str | None) -> str | None:
        if value is not None and (not value.strip() or value != value.strip()):
            raise ValueError("Model IDs and endpoints must be nonempty and have no surrounding whitespace")
        return value

    @field_validator("base_url")
    @classmethod
    def safe_endpoint_shape(cls, value: str | None) -> str | None:
        if value is None or ENV_REFERENCE.fullmatch(value):
            return value
        parsed = urlsplit(value)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("base_url must be an HTTP(S) endpoint or a full ${ENV_NAME} reference")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("base_url must not embed credentials, query parameters, or fragments")
        return value

    @field_validator("timeout_seconds", "temperature", mode="before")
    @classmethod
    def not_boolean_numbers(cls, value: Any) -> Any:
        if isinstance(value, bool):
            raise ValueError("A boolean is not a numeric model setting")
        return value

    @model_validator(mode="after")
    def endpoint_required_for_live(self) -> "ModelConfig":
        if self.kind == "openai_compatible" and self.base_url is None:
            raise ValueError("openai_compatible requires base_url")
        return self


class ModelsConfig(ConfigModel):
    primary: ModelConfig = Field(default_factory=ModelConfig)
    reviewer: ModelConfig = Field(default_factory=ModelConfig)
    escalation: ModelConfig | None = None


class StagesConfig(ConfigModel):
    enabled: list[Literal["extract", "normalize", "probes", "candidates", "controls", "edit_review", "judge", "audit"]] = Field(
        default_factory=lambda: list(TASKS)
    )

    @field_validator("enabled")
    @classmethod
    def mandatory_unique_stages(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("enabled stages must not contain duplicates")
        missing = MANDATORY_TASKS - set(values)
        if missing:
            raise ValueError("Mandatory stages cannot be disabled: " + ", ".join(sorted(missing)))
        return values


class CooccurrenceConfig(ConfigModel):
    min_token_length: int = Field(default=2, ge=1, strict=True)
    lowercase: bool = True
    window: Literal["segment"] = "segment"


class SamplingConfig(ConfigModel):
    max_order: int = Field(default=3, ge=1, le=8, strict=True)
    contexts: list[Literal["empty", "full"]] = Field(default_factory=lambda: ["empty", "full"], min_length=1)
    max_real_worlds_per_probe: int = Field(default=64, ge=1, strict=True)
    max_candidates_per_probe: int = Field(default=32, ge=1, strict=True)
    complete_if_fits: bool = True

    @field_validator("contexts")
    @classmethod
    def unique_contexts(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("sampling.contexts must not contain duplicates")
        return values


class BackgroundConfig(ConfigModel):
    control_count: int = Field(default=2, ge=0, strict=True)
    required: bool = True

    @model_validator(mode="after")
    def required_controls(self) -> "BackgroundConfig":
        if self.required and self.control_count == 0:
            raise ValueError("A required background needs at least one control")
        return self


class ReviewConfig(ConfigModel):
    blind_judgment: bool = True
    escalation: Literal["whole_family", "abstain"] = "whole_family"
    max_structure_retries: int = Field(default=1, ge=0, strict=True)


class QualityConfig(ConfigModel):
    min_source_coverage: float = Field(default=1.0, ge=0, le=1)
    fail_on_audit_error: bool = True
    require_complete_evidence: bool = True
    min_valid_world_fraction: float = Field(default=1.0, ge=0, le=1)

    @field_validator("min_source_coverage", "min_valid_world_fraction", mode="before")
    @classmethod
    def not_boolean_fractions(cls, value: Any) -> Any:
        if isinstance(value, bool):
            raise ValueError("A boolean is not a coverage fraction")
        return value


class ExecutionConfig(ConfigModel):
    max_backend_calls: int = Field(default=10000, ge=1, strict=True)
    max_input_chars: int = Field(default=50000, ge=1, strict=True)
    use_cache: bool = True


class PipelineConfig(ConfigModel):
    schema_version: Literal["1"] = "1"
    prompts_dir: str = Field(default="../prompts", min_length=1)
    seed: int = Field(default=42, ge=0, strict=True)
    models: ModelsConfig = Field(default_factory=ModelsConfig)
    stages: StagesConfig = Field(default_factory=StagesConfig)
    cooccurrence: CooccurrenceConfig = Field(default_factory=CooccurrenceConfig)
    sampling: SamplingConfig = Field(default_factory=SamplingConfig)
    background: BackgroundConfig = Field(default_factory=BackgroundConfig)
    review: ReviewConfig = Field(default_factory=ReviewConfig)
    quality: QualityConfig = Field(default_factory=QualityConfig)
    execution: ExecutionConfig = Field(default_factory=ExecutionConfig)


class _UniqueKeyLoader(yaml.SafeLoader):
    """Reject duplicate YAML keys instead of silently accepting the last one."""


def _unique_mapping(loader: _UniqueKeyLoader, node: yaml.nodes.MappingNode, deep: bool = False) -> dict:
    mapping: dict = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            duplicate = key in mapping
        except TypeError as exc:
            raise ValueError("YAML mapping keys must be scalar") from exc
        if duplicate:
            raise ValueError(f"Duplicate YAML key: {key}")
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


_UniqueKeyLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _unique_mapping)


def _merge_defaults(defaults: dict[str, Any], values: dict[str, Any]) -> dict[str, Any]:
    merged = copy.deepcopy(defaults)
    for key, value in values.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _merge_defaults(merged[key], value)
        else:
            merged[key] = copy.deepcopy(value)
    return merged


def _apply_override(data: dict[str, Any], override: str, seen: set[str]) -> None:
    if "=" not in override:
        raise ValueError("Overrides must have the form section.setting=value")
    key, raw = override.split("=", 1)
    parts = key.split(".")
    if any(not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", part) for part in parts):
        raise ValueError(f"Invalid override path: {key}")
    if key in seen:
        raise ValueError(f"Duplicate override path: {key}")
    seen.add(key)
    value = yaml.load(raw, Loader=_UniqueKeyLoader)
    if isinstance(value, (dict, list)):
        raise ValueError("Dotted overrides accept YAML scalars only; edit the YAML file for lists/objects")
    current: dict[str, Any] = data
    for index, part in enumerate(parts[:-1]):
        if part not in current:
            raise ValueError(f"Unknown override path: {key}")
        if current[part] is None and parts[: index + 1] == ["models", "escalation"]:
            current[part] = ModelConfig().model_dump(mode="json")
        if not isinstance(current[part], dict):
            raise ValueError(f"Override path is not a section: {key}")
        current = current[part]
    if parts[-1] not in current:
        raise ValueError(f"Unknown override path: {key}")
    current[parts[-1]] = value


def load_config(path: str | Path, overrides: list[str] | None = None) -> PipelineConfig:
    """Load strict YAML and apply explicitly known scalar overrides.

    Environment references are kept literal until make_provider resolves them.
    No secret values are accepted as model configuration fields.
    """
    path = Path(path)
    raw = yaml.load(path.read_text(encoding="utf-8-sig"), Loader=_UniqueKeyLoader)
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValueError("Pipeline configuration must be a YAML mapping")
    data = _merge_defaults(PipelineConfig().model_dump(mode="json"), raw)
    seen: set[str] = set()
    for override in overrides or []:
        _apply_override(data, override, seen)
    return PipelineConfig.model_validate(data)


def resolve_prompts_dir(config_path: str | Path, config: PipelineConfig) -> Path:
    """Resolve prompt assets relative to the YAML file, never process CWD."""
    path = Path(config.prompts_dir)
    if not path.is_absolute():
        path = Path(config_path).resolve().parent / path
    return path.resolve()

