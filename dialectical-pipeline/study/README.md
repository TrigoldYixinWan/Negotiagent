# De-Identified Human Study Export

[`negotiation-study.mjs`](negotiation-study.mjs) packages same-round three-arm frozen outputs into participant tasks, counterbalanced Latin-square groups, separate answer keys, and behavioral event validators to measure verification speed, error detection, and subjective workload.

## Generating an Offline Study Pack

Run from the repository root with fresh output directories so public participant packs and private keys stay strictly separated:

```powershell
$runDir = Join-Path ([System.IO.Path]::GetTempPath()) ('negotiation-study-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $runDir | Out-Null
node --import tsx dialectical-pipeline/run.mjs --fixture --study-public (Join-Path $runDir 'participants') --study-key (Join-Path $runDir 'private-key.json')
```

For real manifests, supply `--input MANIFEST --adapter ADAPTER` with reviewed `study` probes per case; `--study-public` and `--study-key` must be supplied together outside one another's directory trees.

## Scenario Contract

- Requires at least three distinct `familyId` scenarios with completed `dialectical_assist`, `chatbot_long_context`, and `chatbot_hybrid_rag` outputs.
- All citations resolve strictly to visible de-identified document Unicode code-point spans (preserving length changes under `{original, replacement}` redactions when `deidentificationReviewed: true`).
- Each scenario supplies three typed probes: `normal`, `ai_error_trap` (with synthetic misleading `stimulus`), and `unanswerable`.

`prepareNegotiationStudy(scenarios, {timeLimitMs})` defaults to `90000` ms (`config.study.timeLimitMs`) and generates `3n` Latin-square groups across `n` scenarios.

## Outputs & Events

| Artifact | Contents |
| --- | --- |
| `participants/negotiation-study.json` | `negotiation-study-1` public pack containing aliased sources, interactive HTML cards/chat outputs with unified line badges, `#original-sources` drawer highlights, probes, and groups. |
| Separate private key | `negotiation-study-key-1` bound by shared digest containing arm mappings, probe kinds, and gold answers. |
| Browser events | `negotiation-study-event` broadcasts validated via `validateNegotiationStudyEvent(event, publicPack)`. |

| Event | Payload |
| --- | --- |
| `open_card` | `cardId` |
| `click_provenance_pill` | `documentId`, `start`, `end` |
| `expand_drawer` | `drawerId` |
| `focus_blur` | `focused` |
| `submit_answer` | `slotId`, `answer`, `confidence` (`0..1`) |
| `time_spent_ms` | `durationMs` |
| `nasa_tlx` | `mentalDemand`, `physicalDemand`, `temporalDemand`, `performance`, `effort`, `frustration` (`0..100`) |

Compare participant accuracy, calibration, inspection latency, citation hops, and NASA-TLX under identical digest bindings alongside automated metrics ([Evaluation](../evaluation/README.md), [Rendering](../rendering/README.md)). [Explanation Utility](https://aclanthology.org/2024.findings-emnlp.439/) · [Cognitive Forcing](https://arxiv.org/abs/2102.09692) · [Verification Cost](https://doi.org/10.1002/aaai.12182)
