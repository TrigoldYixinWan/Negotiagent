# Implementation specification
Target: an isolated, executable ICL-first document-to-interaction-graph pipeline with English prompt assets, generated simple data, repeatable tests, and centrally exposed adjustable designs.
Inputs: UTF-8 documents, YAML configuration, versioned English prompt files, optional OpenAI-compatible endpoint credentials supplied through environment variables.
Outputs: per-stage JSONL, grounded graph JSON/HTML, provenance, coverage, evaluation, review queue, configuration-change impact reports.
Success: `python run.py demo --output runs/demo`; `python -m pytest`.
Base commit: cfcab9caf2856d29122e51b9d8f2953d6694e70a.
Mode: effort=balanced; ask=never; assurance=draft.
Scope: TXT/Markdown input, independent support/refutation, local exact finite differences to configured order, overlapping hyperedges, frozen-model inference. No model fine-tuning or app/UI integration. Offline synthetic tests exercise a deliberately limited English rule grammar; they do not establish natural-language model quality. Live tests run only if existing operator credentials are usable and are labeled separately.

