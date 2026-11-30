# Negotiation graph

For all intermediate cases and raw inference artifacts, launch the separate
read-only [Pipeline Casebook](../semantic-graph-pipeline/docs/PIPELINE_CASEBOOK.md):

The generated [complete offline casebook](../exports/shared_graded_v3_casebook.html)
can also be opened directly in Chrome or Edge. It embeds every original run
file and needs no local HTTP service. Download it first if the preview disables
scripts.

```powershell
python semantic-graph-pipeline/scripts/review_graded.py
```

Open <http://127.0.0.1:8790/>. It browses the entire original v3 run, including
extraction, attribution, concepts, candidates, judgments, counterfactuals, raw
requests/results, retries, manager logs and downloadable original files.

Open `/graph`, the default landing page. For server-backed access, run the following in separate terminals from the project root.

```powershell
npm.cmd run workspace:server
```

```powershell
npm.cmd run dev -- --host localhost --port 3000
```

The workspace service reads `semantic-graph-pipeline/exports/shared_negotiation_graph_v3`. Set `ACCORD_GRAPH_ROOT` to point to a different extracted bundle and restart the service to change revisions. Add an alternate loopback preview origin to `NEGOTIATION_WORKSPACE_ORIGINS` when using a different port. On a hosted page choose **Open graph folder** and select the directory containing `manifest.json`. Its files are read by a browser worker. Re-select the folder after refreshing the page.

## Working with a release

1. Select a document or concept. Use the text filter to find a source sentence. **Prepare agenda** uses the selected document and concept. It creates up to five concept headings with two attributed, quote-backed propositions each. Resolved acts take precedence within a concept and ties use release order. The text search affects the passage list.
2. Open an outline citation. **Source passage** shows its paragraph, propositions, speaker, target and scope. **Connections** shows incoming, outgoing, symmetric and parallel claims. **Assessed pairs** also includes explicit negative or unresolved assessments. Select a claim to inspect the review, candidate query and all claims on the pair.
3. **Inspect comparison** reads one JSONL record at its uncompressed UTF-8 byte range. The same probe applies to both text worlds. Support and refutation have independent deltas. Unvalidated screenings have no measured effect. Coverage and open quality reviews use release-wide counts.
4. Ask a question about a selected passage or pair. Only that bounded packet and up to six recent messages are submitted to the configured model. Source IDs in the answer are checked against the packet. Citation membership does not certify entailment. Use server model configuration or enter an endpoint and key in **API settings** for this tab. Device-local agenda, chat and user notes are keyed by graph, release and timestamp.
5. Under **Coverage and open review items**, export the current document/concept slice as a JSON research case. The file contains an observable turn-zero `CaseSnapshot`, a deterministic `AssistantGraph`, and the release evidence spans. Existing Sandbox parsers can consume these contracts. The assistant graph describes the selected evidence slice. Primary sources and assessments remain in the release. The researcher assigns any split before evaluation. No public-case or preference data is inserted into the Sandbox by browsing.

## Data flow

```text
Graded bundle -> disk reader / folder worker -> versioned index
                      |                            |
              byte-range comparison        sentence / act / claim
                 original + edited                |
                                  +---------------+---------------+
                                  |               |               |
                              cited agenda    graph chat      research case
                                  |               |               |
                                  +--- device overlay       Sandbox contracts
```

The producer and its integration report live under `semantic-graph-pipeline`. The consumer reads split collections and the supplied adapter. It retains source IDs, code-point spans, edge directions, binding status and model attribution. The case export also supplies UTF-16 offsets to the existing Sandbox evaluator. Only the known shared v3 release is classified for public export. User uploads with public or only-me visibility continue to use the document preparation workflow.

Run `node --test tests/graded-release.test.mjs` for offline checks. Tests against the actual v3 release run when its extracted files are present. No model weights are updated by these operations.

The revision key includes a SHA-256 fingerprint of the loaded split collections, indexes, metadata and follow-ups. Exports from other content have only-me visibility, including copies with the same manifest IDs. Full counterfactual partitions are checked per selected record outside this fingerprint. In folder mode the chat endpoint trusts the browser-provided packet. The inspector retains source polarity and quoted conditions, and exported argument qualifiers carry both.
