"""Versioned wire contracts for every semantic pipeline stage.

These models check structure and local invariants, not semantic truth.
"""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True, strict=True)


def _unique(values: list[str], label: str) -> list[str]:
    if len(values) != len(set(values)):
        raise ValueError(f"{label} must not contain duplicates")
    if any(not value.strip() for value in values):
        raise ValueError(f"{label} must contain nonempty strings")
    return values


class Document(Contract):
    doc_id: StrictStr = Field(min_length=1)
    text: StrictStr = Field(min_length=1)
    source_path: StrictStr | None = None


class Segment(Contract):
    source_id: StrictStr = Field(min_length=1)
    text: StrictStr = Field(min_length=1)
    start: int = Field(ge=0, strict=True)
    end: int = Field(ge=0, strict=True)

    @model_validator(mode="after")
    def consistent_span(self) -> "Segment":
        if self.end < self.start or self.end - self.start != len(self.text):
            raise ValueError("Segment offsets must cover its exact Unicode text")
        return self


class Unit(Contract):
    unit_id: StrictStr = Field(min_length=1)
    kind: Literal["fact", "rule", "metadata", "unresolved"]
    source_id: StrictStr = Field(min_length=1)
    quote: StrictStr = Field(min_length=1)
    text: StrictStr = Field(min_length=1)
    atom: StrictStr | None = None
    requires: list[StrictStr] = Field(default_factory=list)
    concludes: StrictStr | None = None
    edit_group: StrictStr | None = None
    editable: bool = False
    unresolved: list[StrictStr] = Field(default_factory=list)

    @field_validator("requires")
    @classmethod
    def unique_requirements(cls, values: list[str]) -> list[str]:
        return _unique(values, "requires")


class Probe(Contract):
    probe_id: StrictStr = Field(min_length=1)
    target: StrictStr = Field(min_length=1)
    opposing_target: StrictStr = Field(min_length=1)
    fixed_units: list[StrictStr]
    editable_units: list[StrictStr]
    withhold_units: list[StrictStr] = Field(default_factory=list)
    unresolved: list[StrictStr] = Field(default_factory=list)

    @field_validator("fixed_units", "editable_units", "withhold_units")
    @classmethod
    def unique_unit_ids(cls, values: list[str]) -> list[str]:
        return _unique(values, "unit IDs")

    @model_validator(mode="after")
    def disjoint_evidence(self) -> "Probe":
        if set(self.fixed_units) & set(self.editable_units):
            raise ValueError("fixed_units and editable_units must be disjoint")
        if self.target == self.opposing_target:
            raise ValueError("target and opposing_target must differ")
        return self


class Candidate(Contract):
    candidate_id: StrictStr = Field(min_length=1)
    probe_id: StrictStr = Field(min_length=1)
    members: list[StrictStr] = Field(min_length=1)
    reason: StrictStr = Field(min_length=1)

    @field_validator("members")
    @classmethod
    def unique_members(cls, values: list[str]) -> list[str]:
        return _unique(values, "members")


class Patch(Contract):
    unit_id: StrictStr = Field(min_length=1)
    old_text: StrictStr = Field(min_length=1)
    new_text: StrictStr = Field(min_length=1)

    @model_validator(mode="after")
    def meaningful_edit(self) -> "Patch":
        if self.old_text == self.new_text:
            raise ValueError("A replacement patch must change text")
        return self


class Control(Contract):
    control_id: StrictStr = Field(min_length=1)
    patches: list[Patch] = Field(min_length=1)
    preserves: list[StrictStr] = Field(default_factory=list)
    changes: list[StrictStr] = Field(default_factory=list)
    mismatches: list[StrictStr] = Field(default_factory=list)

    @model_validator(mode="after")
    def nonoverlapping_patch_units(self) -> "Control":
        _unique([patch.unit_id for patch in self.patches], "patched unit IDs")
        return self


class EvidencePath(Contract):
    unit_ids: list[StrictStr] = Field(min_length=1)
    target: StrictStr = Field(min_length=1)

    @field_validator("unit_ids")
    @classmethod
    def unique_unit_ids(cls, values: list[str]) -> list[str]:
        return _unique(values, "evidence unit IDs")


class Response(Contract):
    support: Literal[0, 1] | None
    refutation: Literal[0, 1] | None
    support_paths: list[EvidencePath] = Field(default_factory=list)
    refutation_paths: list[EvidencePath] = Field(default_factory=list)
    scope_checked: bool = True
    unresolved: list[StrictStr] = Field(default_factory=list)
    coverage_status: Literal["complete_for_contract", "partial", "unresolved"]

    @field_validator("support", "refutation", mode="before")
    @classmethod
    def exact_binary_or_unknown(cls, value: Any) -> Any:
        if value is not None and (type(value) is not int or value not in (0, 1)):
            raise ValueError("Semantic channels must be integer 0/1 or null")
        return value

    @model_validator(mode="after")
    def evidence_channels(self) -> "Response":
        for channel in ("support", "refutation"):
            value = getattr(self, channel)
            paths = getattr(self, channel + "_paths")
            if value == 1 and not paths:
                raise ValueError(f"{channel}=1 requires an evidence path")
            if value != 1 and paths:
                raise ValueError(f"{channel} paths require an accepted positive channel")
        if (self.support is None or self.refutation is None) and self.coverage_status == "complete_for_contract":
            raise ValueError("An unresolved channel cannot have complete coverage")
        if self.unresolved and self.coverage_status == "complete_for_contract":
            raise ValueError("Unresolved issues cannot have complete coverage")
        if self.coverage_status != "complete_for_contract" and (self.support == 0 or self.refutation == 0):
            raise ValueError("Absence scores require complete evidence coverage")
        if not self.scope_checked and (self.support is not None or self.refutation is not None):
            raise ValueError("Unchecked scope must leave both channels unresolved")
        return self


class AuditIssue(Contract):
    severity: Literal["info", "warning", "error"]
    reason: StrictStr = Field(min_length=1)
    unit_ids: list[StrictStr] = Field(default_factory=list)


class ExtractResult(Contract):
    units: list[Unit]
    unparsed: list[dict[str, Any]] = Field(default_factory=list)


class NormalizeResult(Contract):
    units: list[Unit]
    notes: list[StrictStr] = Field(default_factory=list)


class ProbesResult(Contract):
    probes: list[Probe]
    notes: list[StrictStr] = Field(default_factory=list)


class CandidatesResult(Contract):
    candidates: list[Candidate]


class ControlsResult(Contract):
    controls: list[Control]


class EditReviewResult(Contract):
    valid: bool
    violations: list[StrictStr] = Field(default_factory=list)
    unresolved: list[StrictStr] = Field(default_factory=list)

    @model_validator(mode="after")
    def no_clean_pass_with_violations(self) -> "EditReviewResult":
        if self.valid and (self.violations or self.unresolved):
            raise ValueError("A valid edit review cannot have violations or unresolved issues")
        return self


class AuditResult(Contract):
    issues: list[AuditIssue] = Field(default_factory=list)
    unmeasured_candidates: list[Candidate] = Field(default_factory=list)


STAGE_MODELS: dict[str, type[Contract]] = {
    "extract": ExtractResult,
    "normalize": NormalizeResult,
    "probes": ProbesResult,
    "candidates": CandidatesResult,
    "controls": ControlsResult,
    "edit_review": EditReviewResult,
    "judge": Response,
    "audit": AuditResult,
}

