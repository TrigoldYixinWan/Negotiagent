# Pilot Post-Meeting Records & Independent Adjudication

The review index selects the three Plan A training families from [pilot-family-splits.json](../training_materials/pilot-family-splits.json) and reads official record URLs and catalog entries from each case's `target-metadata.json`. Output directories contain `review-index.md`, `review-index.json`, and optional raw PDFs under `records/`. The index builder inspects catalog metadata, HTTP headers, and unparsed PDF bytes only.

```powershell
node dialectical-pipeline/pilot/prepare-review-index.mjs --out RUN_DIR/review-only
node dialectical-pipeline/pilot/prepare-review-index.mjs --out ANOTHER_RUN_DIR/review-only --probe-headers --download-pdfs
```

The parent directory must exist and each `review-only` directory must be fresh. `--probe-headers` issues HTTP HEAD checks and `--download-pdfs` downloads verified PDFs while recording byte sizes and SHA-256 digests (logging HTTP errors such as 403 transparently).

1. Freeze candidates and card IDs strictly from pre-cutoff snapshots; graph builders and selectors never see post-meeting text.
2. Independent reviewers read post-meeting transcripts inside `review-only/` to extract hotspots, then evaluate frozen points against BEFORE citations for groundedness, actionability, and hotspot matching.
3. Bind adjudicated results to verified `snapshotId` and `sourceSha256` inside a separate `train-downstream-utility-1` reference file; raw transcripts remain isolated on the reviewer side. [Training Reference Contract](../selection/README.md)
