"""Independent configuration boundary for hierarchical corpus indexing."""
from pathlib import Path
from typing import Literal
import yaml
from pydantic import BaseModel, ConfigDict, Field
from .functional import FunctionalConfig


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Parsing(Strict):
    language: str = "en"


class Purification(Strict):
    enabled: bool = False
    profile_path: str = "purification.yaml"
    reviewed_routes_path: str | None = None
    attach_limit: int = Field(3,ge=1,le=20)
    protected_sentence_ids: list[str] = Field(default_factory=list)


class Topics(Strict):
    count: int = Field(8, ge=2, le=64)
    iterations: int = Field(20, ge=1, le=200)
    max_features: int = Field(2000, ge=50)
    keywords_per_sentence: int = Field(8, ge=1, le=50)
    max_fit_paragraphs_per_doc: int = Field(24, ge=1)
    token_pattern: str = r"(?u)\b[a-zA-Z][a-zA-Z'-]{2,}\b"
    stop_words: Literal["english"] | None = "english"


class FeedbackRewards(Strict):
    no_relation: float = Field(0.,ge=0,le=1)
    context_or_topic: float = Field(.25,ge=0,le=1)
    typed_relation: float = Field(1.,ge=0,le=1)


class Exploration(Strict):
    budget: int = Field(48, ge=1)
    epsilon: float = Field(.25, gt=0, le=1)
    ucb_c: float = Field(1., ge=0)
    review_batch_size: int = Field(12, ge=1)
    lexical_weight: float = Field(.45, ge=0)
    topic_weight: float = Field(.45, ge=0)
    scope_weight: float = Field(.10, ge=0)
    anchor_balance: Literal["document", "sentence"] = "document"
    max_pending_per_scope: int | None = Field(4, ge=1)
    rewards: FeedbackRewards = Field(default_factory=FeedbackRewards)


class Semantics(Strict):
    prompt_dir: str = "../prompts/hierarchy"
    max_order: int = Field(3, ge=1, le=5)
    execution_mode: Literal["assistant_review_import", "external_api"] = "assistant_review_import"
    require_evidence: Literal[True] = True
    contexts: Literal["empty_full", "all_local"] = "all_local"


class Expansion(Strict):
    max_hops: int = Field(2, ge=0, le=5)
    max_results: int = Field(40, ge=1, le=500)


class UI(Strict):
    title: str = "Sentence & Counterfactual Topic Graph"
    initial_sentence_limit: int = Field(40, ge=1, le=500)


class HierarchicalConfig(Strict):
    schema_version: Literal["hierarchical-1"] = "hierarchical-1"
    seed: int = 42
    parsing: Parsing = Field(default_factory=Parsing)
    purification: Purification = Field(default_factory=Purification)
    functional: FunctionalConfig = Field(default_factory=FunctionalConfig)
    topics: Topics = Field(default_factory=Topics)
    exploration: Exploration = Field(default_factory=Exploration)
    semantics: Semantics = Field(default_factory=Semantics)
    expansion: Expansion = Field(default_factory=Expansion)
    ui: UI = Field(default_factory=UI)


def load_hierarchical_config(path: Path) -> HierarchicalConfig:
    return HierarchicalConfig.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
