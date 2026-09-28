# Live Session architecture

The `/session` route is an interaction-capture workspace for live negotiation support.

## Interaction model

Every displayed guidance sentence has an immutable node ID, semantic key, hierarchy path, numeric position, optional turn index, and current attitude. The canonical gestures are:

- `Ctrl + left click`: like, rendered in bold.
- `Ctrl + right click`: dislike, rendered with a strike-through.
- Repeating the same gesture returns the sentence to neutral.

The browser updates immediately and rolls back if persistence fails. Normal clicks and normal context menus do not create feedback.

## Preparation boundary

A new session starts with `preparation_status = unprepared` and no workspace or chat nodes. The page renders only its structural shells until the user selects **Prepare for Negotiation**. Each preparation creates an immutable run and a readable segment such as `negotiation-001`. Re-preparing creates new run-scoped nodes while prior nodes, feedback, and events remain available in the trajectory history.

The `negotiation_segment_started` event is the boundary message in the feedback log. Every later like, dislike, goal, navigation, technique, and chat event carries the active preparation run ID.

## Persistence

D1 stores sessions, ordered interaction nodes, append-only trajectory events, and side-chat messages. `client_event_id` makes event retries idempotent, while atomic counters assign monotonic event sequences and deterministic chat turn numbers.

R2 mirrors each session into an exportable folder:

```text
interaction-feedback/<session-id>/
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

## Preparation pipeline

All enabled documents are in scope; their Public or Only me classification is the required document label. The backend pages through the complete set instead of applying the chat loader's 50-document cap. Full extracted text is split into bounded parts and packed into model batches with an exact coverage manifest. A run is rejected before generation if it exceeds the declared complete-processing limits, so no document tail is silently omitted.

When an OpenAI-compatible endpoint is configured, preparation uses this coordinated pipeline:

1. Evidence analysts process every labeled text batch with a prompt-injection-resistant extraction prompt.
2. A coordinator synthesizes every batch result into one negotiation brief.
3. Process, agenda, goals, and technique specialists share that brief and receive module-specific original passages from the source index.
4. Validated module output becomes run-scoped, sentence-level interaction nodes with persisted source metadata.

If no client or server model configuration exists, the run is explicitly marked `fallbackUsed` and receives a conservative, non-dossier-specific framework. API keys remain request-only and are never written to D1, R2, events, browser storage, or response metadata.

## Live document context

Smart-mode side chat is unavailable until preparation succeeds. It uses the persisted brief and coordinated modules as its primary context, so ordinary questions do not repeatedly select or truncate the dossier.

RAG remains a separate exact-source channel. It runs only when the query asks for sources, quotations, citations, original passages, or evidence location. Retrieved passages preserve document ID, chunk position, and Public or Only me classification.

Professional mode records the mode change but does not generate or update negotiation content yet.
