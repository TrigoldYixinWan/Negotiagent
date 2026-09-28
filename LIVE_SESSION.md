# Live Session architecture

The `/session` route is an interaction-capture workspace for live negotiation support.

## Interaction model

Every displayed guidance sentence has an immutable node ID, semantic key, hierarchy path, numeric position, optional turn index, and current attitude. The canonical gestures are:

- `Ctrl + left click`: like, rendered in bold.
- `Ctrl + right click`: dislike, rendered with a strike-through.
- Repeating the same gesture returns the sentence to neutral.

The browser updates immediately and rolls back if persistence fails. Normal clicks and normal context menus do not create feedback.

## Persistence

D1 stores sessions, ordered interaction nodes, append-only trajectory events, and side-chat messages. `client_event_id` makes event retries idempotent, while atomic counters assign monotonic event sequences and deterministic chat turn numbers.

R2 mirrors each session into an exportable folder:

```text
interaction-feedback/<session-id>/
  session.json
  trajectory.json
  chat.json
```

The JSON artifacts are available through `GET /api/live-session?sessionId=<id>&artifact=session|trajectory|chat`.

## Document context

Smart-mode side chat batch-loads the enabled document set in one bounded context pass. The response includes a coverage manifest with every represented document and its included character count. The budget is shared across documents so a generic planning question does not silently select documents by keyword similarity.

RAG remains a separate exact-source channel. It runs only when the query asks for sources, quotations, citations, original passages, or evidence location. Retrieved passages preserve document ID, chunk position, and Public or Only me classification.

Professional mode records the mode change but does not generate or update negotiation content yet.
