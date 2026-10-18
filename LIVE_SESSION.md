# Live Session architecture

The `/session` route is an interaction-capture workspace for live negotiation support.

## Interaction model

The visible workspace is a preparation map (Topic → Argument → Evidence → Original passage) and side chat. Topic titles define the browsing structure. Users can expand assumptions, limits, possible objections and exact source quotations without changing the topic order. Selecting a topic supplies focused chat context. Source-grounded chat sentences can also expose supporting passages. Legacy process, goal and technique structures are retained in prepared data for compatibility but are not shown as separate cards. Sentence ratings are not part of the interface or API.

New preparations also persist a structured AssistantGraph with frozen source chunks in `session_assistant_graphs`. See `SANDBOX.md` for the graph adapter's limitations and the separate, access-controlled research workbench. Live Session never reads Sandbox reference data.

The browser checks quoted text and offsets against those frozen chunks before showing a verbatim excerpt. Topic buttons show titles only; review counts, provenance diagnostics and repeated source blocks are omitted from the reading view. Long evidence blocks are displayed as one relevant paragraph or sentence (up to 600 characters), without modifying stored evidence or claiming semantic entailment. Clicking a filename opens a document-text dialog, highlights the excerpt and offers the original file for download. If the file is unavailable, the saved source snapshot remains accessible with an explicit notice. Older preparations without a graph retain the Agenda fallback. Selecting topics and opening evidence do not produce preference labels or trigger learning. Sandbox Skill revisions currently apply only to research graph generation; they are not automatically promoted into this live preparation pipeline.

## Preparation boundary

A new session starts with `preparation_status = unprepared` and no workspace or chat nodes. The page renders only its structural shells until the user selects **Prepare for Negotiation**. Each preparation creates an immutable run and a readable segment such as `negotiation-001`. Re-preparing creates new run-scoped nodes while prior nodes and interaction events remain available in the trajectory history.

The `negotiation_segment_started` event marks the boundary between runs. Later goal, navigation, technique, and chat events carry the active preparation run ID.

## Persistence

D1 stores sessions, ordered interaction nodes, append-only trajectory events, and side-chat messages. `client_event_id` makes event retries idempotent, while atomic counters assign monotonic event sequences and deterministic chat turn numbers.

R2 mirrors each session into an exportable folder:

```text
negotiation-sessions/<session-id>/
  session.json
  trajectory.json
  chat.json                    # aggregate history across every segment
  chat/<run-id>.json           # run-scoped chat retained after re-preparation
  preparations/<run-id>.json
```

The aggregate chat artifact keeps the original `messages` field, now containing the
complete session history, includes `currentMessages` for current-segment consumers,
and also groups messages by negotiation segment. The run-scoped artifact keeps the
active segment convenient to inspect without allowing a later preparation to erase an
earlier segment's chat export.

The JSON artifacts are available through `GET /api/live-session?sessionId=<id>&artifact=session|trajectory|chat`.

Legacy sentence-rating columns and historical events remain in the database for data preservation, but new ratings cannot be submitted and historical rating events are omitted from current snapshots and exports. Older R2 artifacts are not deleted.

## Preparation pipeline

All enabled documents are in scope; their Public or Only me classification is the required document label. The backend pages through the complete set instead of applying the chat loader's 50-document cap. Full extracted text is split into bounded parts and packed into model batches with an exact coverage manifest. A run is rejected before generation if it exceeds the declared complete-processing limits, so no document tail is silently omitted.

When an OpenAI-compatible endpoint is configured, preparation uses this coordinated pipeline:

1. Evidence analysts process every labeled text batch with a prompt-injection-resistant extraction prompt.
2. A coordinator synthesizes every batch result into one negotiation brief.
3. Process, agenda, goals, and technique specialists share that brief and receive module-specific original passages from the source index.
4. Validated module output becomes run-scoped, sentence-level interaction nodes with persisted source metadata.

If no client or server model configuration exists, preparation fails with an explicit configuration error. It does not substitute generic guidance for a document-based result. API keys remain request-only and are never written to D1, R2, events, browser storage, or response metadata.

Preparation requests require Chat Completions JSON mode (`response_format: {"type":"json_object"}`). Each stage rejects provider refusals, truncated replies and invalid JSON objects. Module output also validates exact item/sentence counts and field types. Truncated/invalid JSON and invalid module structures are regenerated, with at most three total attempts per stage; truncation doubles the stage's output budget up to 12,000 tokens. Retries include a specific validation correction and retain the full stage input. Authentication, quota and other HTTP errors fail immediately with safe, stage-specific explanations. Sandbox research calls keep their fixed generation budgets.

## Local API diagnostics

Place `LLM_API_URL`, `LLM_API_KEY` and `LLM_MODEL` in the repository-root `.dev.vars` (see `.dev.vars.example`), then restart `npm run dev` to load changes. For OpenAI Chat Completions the full endpoint is `https://api.openai.com/v1/chat/completions`.

In **API settings**, a nonempty page key makes all three page fields override the server configuration. A blank page key uses all three server values; the displayed page endpoint/model are not partial overrides. Page keys exist only in memory and clear on reload.

**Test connection** calls `POST /api/llm/connection` with a minimal JSON request and no documents or session content. Success identifies the active source (page/server), model and endpoint host and verifies JSON output. A successful test proves connectivity for that small request; preparation can still fail at a later stage because of request size, output validity or provider limits. `GET /api/chat` only reports whether server variables are present, not whether a model request succeeds.

## Live document context

Smart-mode side chat is unavailable until preparation succeeds. It uses the persisted brief and coordinated modules as its primary context, so ordinary questions do not repeatedly select or truncate the dossier.

RAG remains a separate exact-source channel. It runs only when the query asks for sources, quotations, citations, original passages, or evidence location. Retrieved passages preserve document ID, chunk position, and Public or Only me classification.

Professional mode records the mode change but does not generate or update negotiation content yet.
# Goal checklist

Prepared scenario goals appear as a horizontal filter bar above both Topics and Assistant. The configured model supplies concise English goal summaries and maps existing goal IDs to relevant topic IDs once per preparation run. Older records without summaries are enriched on first display. Hover or keyboard focus reveals the full goal; selecting a goal filters the topic directory and its discussions, while All Topics restores the full directory.

Click the checkbox after a goal to open its result dialog. Saving a nonempty result checks the box and removes bold styling; cancelling leaves the saved state unchanged. The result, timestamp, and completion state persist in the session. Completion means the result was recorded, not necessarily that the desired outcome was achieved. Users can edit results or mark a goal unfinished again; interaction events retain the history. The Negotiation results button below Assistant opens the current results for all goals, independent of the active topic filter. New preparation runs have separate goals and results.

Validation: `npm run test:goals`. With the local dev server running, `node scripts/goal-http-smoke.mjs` creates a clearly labelled synthetic session and checks result persistence, empty-result rejection, unknown-node rejection, reopening, and preservation of topic links. It seeds only that new session in the local D1 database and makes no model calls.
