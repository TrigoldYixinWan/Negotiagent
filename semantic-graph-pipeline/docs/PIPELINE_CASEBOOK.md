# Full-pipeline casebook

Run from the repository root:

```powershell
python semantic-graph-pipeline/scripts/review_graded.py
```

Open <http://127.0.0.1:8790/>. The Python standard library is sufficient. Use
`--run PATH` to select another complete `graded-1` run or `--port 8791` to choose
another local port. Restart to refresh the inventory after a run changes.

The casebook reads the original run directly, including all retained raw model
requests and results. It does not invoke models, update the release, expose
other workspace directories, or publish files to an external service.

For a portable version without HTTP or a local server:

```powershell
python semantic-graph-pipeline/scripts/review_graded.py --export-html exports/shared_graded_v3_casebook.html
```

Open the generated HTML in a current Chrome or Edge browser. All stage records
and every original run file are embedded as compressed data. Original file
downloads are reconstructed locally, with SHA-256 verification when the browser
supports Web Crypto. No folder selection, network connection, Python runtime
or model access is required for this exported version. HTML preview surfaces
may disable JavaScript; download the file and open it in a browser in that case.

## What can be inspected

1. All source hierarchy nodes, exact paragraphs and sentence/fragment units.
2. B extraction for every unit: keywords, propositions, evidence and functions.
3. Separate functional speaker attribution and original speaker evidence.
4. C retrieval concepts, source occurrences, and the original reasons for all
   unresolved exact-term fallbacks.
5. Every candidate match, explicit functional addition and ordered query.
6. Every pair judgment, including negative and unresolved results, and all its
   primary/additional claims.
7. Every flattened semantic edge, without double-counting it as a new judgment.
8. Every counterfactual screening, literal source edit, context packet, validity
   gate, four semantic channels, exact evidence quotes and raw changes.
9. Every retained model-call directory: actual prompt, input, output schema,
   result, last message, execution record, events and diagnostics when present.
10. The entire manager event log, in original file order.
11. Configuration, frozen review protocol, revision, coverage, acceptance,
    provenance and open qualitative follow-ups.
12. Every original file in the selected run, including empty task files, raw
    extraction attempts, the SQLite ledger, and large canonical artifacts.

Lists have no sample cap. Search, status/document/tier filters and pagination
operate over the full selected collection. Related-pair shortcuts show the
first 30; **Browse every pair involving this source** opens the full result
set. **Copy case link** keeps the selection and filters in the URL fragment.

File previews are explicitly limited to 256 KiB. Downloads contain all original
bytes. Binary files are downloadable without a text preview. Empty files are
shown as empty; they do not imply an empty overall candidate set.

## Traceability and interpretation

Sentence and pair detail pages bring the successive accepted stage records
together and link to retained raw calls. A raw call can be retried, inherited or
superseded; the existence of a completed call is not proof that its result was
accepted. The final graph/normalized stage artifacts remain authoritative for
the published judgment.

Model requests often use local IDs such as `P0001`. These IDs repeat in unrelated
batches. Relation/construction calls are associated by exact source/target
identities; validation calls require an exact match of the full comparison
input. Multiple exact matches are retained rather than silently selecting one.
The casebook does not join requests by local pair ID alone. Logs contain the
recorded prompts, structured outputs and execution events, not undocumented
internal model reasoning.

The original limitations still apply: retrieval is not agreement, source
attribution is not world truth, and a model-validated text effect is conditional
on its disclosed context packet. Invalid, unresolved and inapplicable outcomes
have no validated numeric effect. Support/refutation remain separate 0/1/null
channels. The release is complete for its candidate plan, not all possible
cross-document interactions or all possible edits.

## Verification

```powershell
cd semantic-graph-pipeline
python -m pytest tests/test_review.py -q
node --test tests/review_offline.test.mjs
```

When the original v3 run is present, these integration checks verify stage
counts, lossless pagination, exact source/candidate/CF links, raw-call
association rules, unknown outcomes, original download bytes, concurrent reads,
loopback/read-only boundaries, and unchanged run file sizes and modification
times. They skip when that original run is absent. When the HTML exists, all
embedded original bytes are also compared against the run. The JavaScript check
exercises the offline transport without any network connection. HTTP parsing
and routing are tested in memory because managed environments can block even
outbound loopback sockets.
