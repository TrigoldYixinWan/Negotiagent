"""Contract and configuration failure modes, independent of model accuracy."""
from pathlib import Path

import pytest
from pydantic import ValidationError

from semgraph.config import (
    ModelConfig,
    PipelineConfig,
    load_config,
    resolve_prompts_dir,
)
from semgraph.contracts import (
    Candidate,
    Control,
    Probe,
    Response,
    Segment,
    STAGE_MODELS,
    Unit,
)

PROJECT = Path(__file__).resolve().parents[1]


def write_config(tmp_path, text=""):
    path = tmp_path / "config.yaml"
    path.write_text(text, encoding="utf-8")
    return path


def test_default_and_live_configuration_are_loadable():
    fixture = load_config(PROJECT / "configs/default.yaml")
    live = load_config(PROJECT / "configs/live.example.yaml")
    assert fixture.models.primary.kind == "fixture"
    assert live.models.primary.kind == "openai_compatible"
    assert live.models.primary.base_url == "${LLM_API_URL}"
    assert live.models.primary.model == "${LLM_MODEL}"
    assert fixture.sampling.complete_if_fits is True
    assert fixture.schema_version == "1"


def test_empty_configuration_uses_complete_defaults(tmp_path):
    config = load_config(write_config(tmp_path))
    assert set(config.stages.enabled) == set(STAGE_MODELS)
    assert config.background.control_count == 2
    assert config.models.escalation is None


@pytest.mark.parametrize("text", [
    "unknown: 1",
    "sampling:\n  unknown: 1\n",
    "models:\n  primary:\n    api_key: secret\n",
    "execution:\n  max_backend_calls: 0\n",
    "sampling:\n  max_order: 0\n",
    "sampling:\n  max_order: 9\n",
    "cooccurrence:\n  min_token_length: 0\n",
    "cooccurrence:\n  min_token_length: true\n",
    "cooccurrence:\n  window: document\n",
    "sampling:\n  contexts: [empty, empty]\n",
    "sampling:\n  contexts: [random]\n",
    "background:\n  control_count: 0\n",
    "quality:\n  min_source_coverage: 1.1\n",
    "quality:\n  min_source_coverage: true\n",
    "execution:\n  use_cache: 'false'\n",
    "models:\n  primary:\n    timeout_seconds: true\n",
    "stages:\n  enabled: [extract, normalize, probes, candidates, controls, edit_review, judge, judge]\n",
    "stages:\n  enabled: [extract, judge]\n",
    "models:\n  primary:\n    kind: openai_compatible\n",
    "schema_version: 1",
])
def test_invalid_configuration_rejected(tmp_path, text):
    with pytest.raises((ValidationError, ValueError)):
        load_config(write_config(tmp_path, text))


def test_only_audit_can_be_disabled():
    config = PipelineConfig(stages={"enabled": [x for x in STAGE_MODELS if x != "audit"]})
    assert "audit" not in config.stages.enabled


def test_optional_background_without_controls_is_explicit():
    config = PipelineConfig(background={"required": False, "control_count": 0})
    assert config.background.control_count == 0


@pytest.mark.parametrize("url", [
    "https://example.test/v1",
    "http://127.0.0.1:9000/v1/chat/completions",
    "${LLM_API_URL}",
])
def test_live_endpoint_shapes(url):
    assert ModelConfig(kind="openai_compatible", base_url=url).base_url == url


@pytest.mark.parametrize("url", [
    "file:///tmp/endpoint",
    "https://user:password@example.test/v1",
    "https://example.test/v1?api_key=secret",
    "https://example.test/v1#fragment",
    " example.test ",
])
def test_endpoint_cannot_embed_secrets_or_non_http_scheme(url):
    with pytest.raises(ValidationError):
        ModelConfig(kind="openai_compatible", base_url=url)


def test_dotted_scalar_overrides_are_validated(tmp_path):
    config = load_config(write_config(tmp_path), [
        "sampling.max_order=2",
        "sampling.complete_if_fits=false",
        "background.required=false",
        "background.control_count=0",
        "models.primary.temperature=null",
        "execution.max_backend_calls=20",
    ])
    assert config.sampling.max_order == 2
    assert config.sampling.complete_if_fits is False
    assert config.background.control_count == 0
    assert config.models.primary.temperature is None
    assert config.execution.max_backend_calls == 20


def test_optional_escalation_can_be_enabled_with_known_dotted_fields(tmp_path):
    config = load_config(write_config(tmp_path), [
        "models.escalation.kind=openai_compatible",
        "models.escalation.base_url=https://example.test/v1",
        "models.escalation.model=review-model",
    ])
    assert config.models.escalation.model == "review-model"


@pytest.mark.parametrize("overrides", [
    ["sampling.max_oder=2"],
    ["models.primary.api_key=secret"],
    ["new_section.anything=1"],
    ["seed"],
    ["seed=1", "seed=2"],
    ["sampling.contexts=[empty]"],
    ["sampling={max_order: 2}"],
    ["execution.max_backend_calls=true"],
    ["sampling.max_order=-1"],
])
def test_unknown_or_nonscalar_overrides_fail(tmp_path, overrides):
    with pytest.raises((ValidationError, ValueError)):
        load_config(write_config(tmp_path), overrides)


def test_duplicate_yaml_keys_fail(tmp_path):
    with pytest.raises(ValueError, match="Duplicate YAML key"):
        load_config(write_config(tmp_path, "seed: 1\nseed: 2\n"))


def test_root_list_is_not_config(tmp_path):
    with pytest.raises(ValueError, match="mapping"):
        load_config(write_config(tmp_path, "[one, two]"))


def test_prompt_path_uses_yaml_parent(tmp_path):
    cfg_dir = tmp_path / "nested"
    cfg_dir.mkdir()
    config_path = write_config(cfg_dir, "prompts_dir: ../assets\n")
    config = load_config(config_path)
    assert resolve_prompts_dir(config_path, config) == (tmp_path / "assets").resolve()


def test_stage_registry_has_all_eight_task_contracts():
    assert set(STAGE_MODELS) == {
        "extract", "normalize", "probes", "candidates",
        "controls", "edit_review", "judge", "audit",
    }


def test_source_span_is_unicode_character_span():
    assert Segment(source_id="s1", text="仪器A", start=2, end=5).end == 5
    with pytest.raises(ValidationError):
        Segment(source_id="s1", text="仪器A", start=2, end=6)


def test_reusable_defaults_do_not_share_lists():
    common = dict(unit_id="u", kind="fact", source_id="s", quote="A.", text="A.")
    left, right = Unit(**common), Unit(**common)
    left.unresolved.append("left only")
    assert right.unresolved == []


def test_unknown_wire_fields_fail():
    with pytest.raises(ValidationError):
        Unit(unit_id="u", kind="fact", source_id="s", quote="A.", text="A.", confidence=0.9)


def test_candidate_cannot_repeat_members():
    with pytest.raises(ValidationError):
        Candidate(candidate_id="c", probe_id="h", members=["p1", "p1"], reason="test")


def test_probe_does_not_mix_fixed_and_editable_units():
    with pytest.raises(ValidationError):
        Probe(probe_id="h", target="allow", opposing_target="forbid",
              fixed_units=["p1"], editable_units=["p1"])


def test_control_must_change_text_once_per_unit():
    with pytest.raises(ValidationError):
        Control(control_id="q", patches=[{"unit_id":"p1","old_text":"A","new_text":"A"}])
    with pytest.raises(ValidationError):
        Control(control_id="q", patches=[
            {"unit_id":"p1","old_text":"A","new_text":"B"},
            {"unit_id":"p1","old_text":"B","new_text":"C"},
        ])


def response(**overrides):
    raw = dict(
        support=0, refutation=0, support_paths=[], refutation_paths=[],
        scope_checked=True, unresolved=[], coverage_status="complete_for_contract",
    )
    raw.update(overrides)
    return Response(**raw)


def test_both_and_neither_are_representable():
    neither = response()
    both = response(
        support=1, refutation=1,
        support_paths=[{"unit_ids":["r1","p1"],"target":"allow"}],
        refutation_paths=[{"unit_ids":["r2","p2"],"target":"forbid"}],
    )
    assert (neither.support, neither.refutation) == (0, 0)
    assert (both.support, both.refutation) == (1, 1)


@pytest.mark.parametrize("value", [True, False, 1.0, "1", 0.7, -1, 2])
def test_binary_channels_do_not_coerce(value):
    with pytest.raises(ValidationError):
        response(support=value)


def test_positive_requires_grounded_path_shape():
    with pytest.raises(ValidationError):
        response(support=1)
    with pytest.raises(ValidationError):
        response(support_paths=[{"unit_ids":["p1"],"target":"allow"}])


def test_unresolved_never_becomes_zero_or_complete():
    unresolved = response(
        support=None, refutation=None,
        coverage_status="unresolved", unresolved=["Unsupported rule"],
    )
    assert unresolved.support is None
    with pytest.raises(ValidationError):
        response(support=None)
    with pytest.raises(ValidationError):
        response(coverage_status="partial")


def test_complete_coverage_cannot_hide_unresolved_issues():
    with pytest.raises(ValidationError, match="Unresolved issues"):
        response(unresolved=["An unresolved exception may change this result"])


def test_supported_channel_survives_partial_unknown_opposing_channel():
    partial = response(
        support=1, refutation=None,
        support_paths=[{"unit_ids":["r1", "p1"],"target":"allow"}],
        coverage_status="partial", scope_checked=True,
        unresolved=["Opposing evidence scope is unresolved"],
    )
    assert partial.support == 1
    assert partial.refutation is None
    assert partial.support_paths[0].unit_ids == ["r1", "p1"]


def test_scope_must_be_checked_before_semantic_acceptance():
    with pytest.raises(ValidationError):
        response(scope_checked=False)


def test_valid_edit_review_cannot_hide_violation():
    with pytest.raises(ValidationError):
        STAGE_MODELS["edit_review"](valid=True, violations=["Changed wrong subject"])

