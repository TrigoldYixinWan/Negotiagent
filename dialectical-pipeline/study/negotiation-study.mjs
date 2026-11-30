import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { renderDecisionBrief } from '../rendering/decision-cards.mjs';
import {
  escapeHtml,
  renderSourceBadge,
  renderSourcePage,
} from '../rendering/source-drawer.mjs';

const modes = [
  'dialectical_assist',
  'chatbot_long_context',
  'chatbot_hybrid_rag',
];
const probeKinds = ['normal', 'ai_error_trap', 'unanswerable'];
const eventNames = [
  'open_card',
  'click_provenance_pill',
  'expand_drawer',
  'focus_blur',
  'submit_answer',
  'time_spent_ms',
  'nasa_tlx',
];
const tlxFields = [
  'mentalDemand',
  'physicalDemand',
  'temporalDemand',
  'performance',
  'effort',
  'frustration',
];
const nonempty = (value) => typeof value === 'string' && !!value.trim();
const sha256 = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

function redact(text, terms, mapOffset = null) {
  const input = [...text];
  const output = [];
  for (let offset = 0; offset < input.length;) {
    mapOffset?.(offset, output.length);
    const term = terms.find(({ pattern }) =>
      pattern.every((ch, i) => ch === input[offset + i]),
    );
    if (term) {
      output.push(...term.replacement);
      offset += term.pattern.length;
      continue;
    }
    output.push(input[offset]);
    offset++;
  }
  mapOffset?.(input.length, output.length);
  return output.join('');
}

function validAnchor(anchor, original) {
  const { start, end, quote } = anchor ?? {};
  return (
    original &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= original.length &&
    original.slice(start, end).join('') === quote
  );
}

function sealedRanges(documents, passages) {
  if (passages === undefined) return null;
  requireValue(Array.isArray(passages), 'Invalid authorized study passages.');
  const ranges = new Map([...documents.keys()].map((id) => [id, []]));
  for (const { documentId, anchor } of passages) {
    requireValue(
      anchor?.documentId === documentId &&
        validAnchor(anchor, documents.get(documentId)),
      'Study passage does not resolve exactly.',
    );
    ranges.get(documentId).push({ start: anchor.start, end: anchor.end });
  }
  return ranges;
}

function legacyVisibleRanges(original) {
  const ranges = [];
  let start = 0;
  for (let offset = 0; offset <= original.length; offset++) {
    if (offset < original.length && original[offset] !== '█') continue;
    if (start < offset && nonempty(original.slice(start, offset).join(''))) {
      ranges.push({ start, end: offset });
    }
    start = offset + 1;
  }
  return ranges;
}

function projectDocument(id, original, ranges, terms) {
  const blocks = [];
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start)) {
    const previous = blocks.at(-1);
    requireValue(
      !previous || previous.end <= start,
      'Overlapping authorized study passages.',
    );
    // Preserve genuine layout between visible passages. Replace sealed gaps with one paragraph break.
    if (previous && !nonempty(original.slice(previous.end, start).join(''))) {
      previous.end = end;
    } else {
      blocks.push({ start, end });
    }
  }
  const offsets = new Map();
  const paragraphs = [];
  let position = 0;
  for (const { start, end } of blocks) {
    const paragraph = redact(
      original.slice(start, end).join(''),
      terms,
      (source, display) => offsets.set(start + source, position + display),
    );
    paragraphs.push(paragraph);
    position += Array.from(paragraph).length + 2;
  }
  const text = paragraphs.join('\n\n');
  return { id, text, display: Array.from(text), original, blocks, offsets };
}

function anchorKey({ documentId, start, end }) {
  return JSON.stringify([documentId, start, end]);
}

function studyBadgeLabels(anchors, sources) {
  const documents = new Map(
    sources.map(({ id, text }) => [id, Array.from(text)]),
  );
  const onLine = new Map();
  for (const [key, anchor] of new Map(
    anchors.map((item) => [anchorKey(item), item]),
  )) {
    const document = documents.get(anchor.documentId);
    const line = document.slice(0, anchor.start).join('').split('\n').length;
    const label = `${anchor.documentId}, Line ${line}`;
    if (!onLine.has(label)) onLine.set(label, []);
    onLine.get(label).push({ key, start: anchor.start, end: anchor.end });
  }
  const labels = new Map();
  for (const [label, spans] of onLine) {
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    for (const [index, { key }] of spans.entries()) {
      labels.set(key, spans.length === 1 ? label : `${label} (#${index + 1})`);
    }
  }
  return (anchor) => labels.get(anchorKey(anchor));
}

function baselinePresentation(points, content, sources, badgeLabel) {
  const references = [];
  const paragraphs = points.map(({ id, text, anchors }) => {
    const unique = new Map(
      anchors.map((anchor) => [anchorKey(anchor), anchor]),
    );
    const badges = Array.from(unique.values(), (anchor) => {
      const badgeId = `p${references.length + 1}`;
      const target = `reference-1-${badgeId}`;
      const label = `[${badgeLabel(anchor)}]`;
      references.push({ ...anchor, target, label });
      return renderSourceBadge({ target, badgeId, label });
    });
    return `<p data-card-id="${escapeHtml(id)}">${escapeHtml(text ?? '')} ${badges.join(' ')}</p>`;
  });
  const body = `<article class="card">${paragraphs.length ? paragraphs.join('\n') : `<p>${escapeHtml(content)}</p>`}</article>`;
  return renderSourcePage({ body, references, showSources: true, sources });
}

function publicScenario(row, scenarioId) {
  const { documents, passages, arms, probes, redactions = [] } = row;
  requireValue(
    row.deidentificationReviewed === true,
    'A source owner must review participant-facing text and identifiers before study export.',
  );
  requireValue(
    Array.isArray(documents) &&
      documents.length &&
      new Set(documents.map(({ id }) => id)).size === documents.length &&
      documents.every(
        (doc) => nonempty(doc?.id) && typeof doc.text === 'string',
      ),
    'Invalid study source documents.',
  );
  requireValue(
    Array.isArray(redactions) &&
      redactions.every(
        (item) =>
          nonempty(item?.original) &&
          nonempty(item?.replacement) &&
          !item.replacement.includes(item.original) &&
          !item.replacement.includes('█'),
      ),
    'Invalid de-identification replacements.',
  );
  const orderedRedactions = redactions
    .map(({ original, replacement }) => ({
      pattern: [...original],
      replacement: [...replacement],
    }))
    .sort((a, b) => b.pattern.length - a.pattern.length);
  const originalDocuments = new Map(
    documents.map(({ id, text }) => [id, [...text]]),
  );
  const authorized = sealedRanges(originalDocuments, passages);
  const visibleDocuments = [...originalDocuments]
    .map(([id, original]) => ({
      id,
      original,
      ranges: authorized?.get(id) ?? legacyVisibleRanges(original),
    }))
    .filter(({ ranges }) => ranges.length);
  requireValue(
    visibleDocuments.length > 0,
    'Study sources have no authorized passages.',
  );
  const documentIndex = new Map(
    visibleDocuments.map(({ id, original, ranges }, index) => [
      id,
      projectDocument(`d${index + 1}`, original, ranges, orderedRedactions),
    ]),
  );
  const publicText = (text) => {
    const textWithPublicReferences = text.replace(
      /\[([^[\]]+)\]/gu,
      (brackets, body) => {
        const ids = body.split(/,\s*/u).map((id) => documentIndex.get(id)?.id);
        return ids.every(Boolean) ? `[${ids.join(', ')}]` : brackets;
      },
    );
    return redact(textWithPublicReferences, orderedRedactions);
  };
  const publicAnchor = (anchor) => {
    const document = documentIndex.get(anchor?.documentId);
    requireValue(
      validAnchor(anchor, document?.original),
      'Study citation does not resolve exactly.',
    );
    requireValue(
      document.blocks.some(
        ({ start, end }) => start <= anchor.start && anchor.end <= end,
      ),
      'Study citation crosses an unauthorized passage.',
    );
    const start = document.offsets.get(anchor.start);
    const end = document.offsets.get(anchor.end);
    requireValue(
      Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < end,
      'Study citation boundary splits a de-identification replacement.',
    );
    return {
      documentId: document.id,
      start,
      end,
      quote: document.display.slice(start, end).join(''),
    };
  };
  requireValue(
    Array.isArray(probes) &&
      probes.length === probeKinds.length &&
      probeKinds.every(
        (kind) => probes.filter((probe) => probe?.kind === kind).length === 1,
      ),
    'Supply the three distinct probe kinds.',
  );
  const key = [];
  const slots = probes.map((probe, index) => {
    requireValue(
      nonempty(probe.question) &&
        nonempty(probe.answer) &&
        (probe.kind !== 'ai_error_trap' || nonempty(probe.stimulus)),
      'Each probe needs a question, private answer and trap stimulus if applicable.',
    );
    const id = `${scenarioId}-q${index + 1}`;
    key.push({ id, kind: probe.kind, answer: probe.answer });
    return {
      id,
      question: publicText(probe.question),
      ...(probe.stimulus ? { stimulus: publicText(probe.stimulus) } : {}),
    };
  });
  const outputs = modes.map((mode, index) => {
    const arm = arms?.[mode];
    const emptyBrief =
      mode === 'dialectical_assist' &&
      Array.isArray(arm?.brief?.cards) &&
      !arm.brief.cards.length &&
      Array.isArray(arm.points) &&
      !arm.points.length;
    requireValue(
      arm && (nonempty(arm.content) || emptyBrief) && Array.isArray(arm.points),
      'Each arm needs a frozen participant-facing output.',
    );
    const redactItem = (item) => ({ ...item, text: publicText(item.text) });
    const cards = arm.brief?.cards.map((card, i) => ({
      id: `card${i + 1}`,
      conflictFocus: redactItem(card.conflictFocus),
      criticalConditions: card.criticalConditions.map(redactItem),
      copilotMoves: card.copilotMoves.map(redactItem),
      provenancePills: card.provenancePills.map(
        ({ id, documentId, start, end, quote }) => {
          const projected = publicAnchor({ documentId, start, end, quote });
          return { id, ...projected };
        },
      ),
    }));
    const points = arm.points.map((point, i) => ({
      id: `a${i + 1}`,
      ...(nonempty(point.text) ? { text: publicText(point.text) } : {}),
      anchors: (point.anchors ?? []).map(publicAnchor),
    }));
    return {
      id: `c${index + 1}`,
      content: publicText(arm.content),
      cards,
      points,
    };
  });
  const sources = [...documentIndex.values()].map(({ id, text }) => ({
    id,
    text,
  }));
  const allAnchors = outputs.flatMap(({ cards, points }) => [
    ...(cards ?? []).flatMap(({ provenancePills }) => provenancePills),
    ...points.flatMap(({ anchors }) => anchors),
  ]);
  const badgeLabel = studyBadgeLabels(allAnchors, sources);
  const conditions = outputs.map(
    ({ id, content: originalContent, cards, points }) => {
      const labeledCards = cards?.map((card) => ({
        ...card,
        provenancePills: card.provenancePills.map((pill) => ({
          ...pill,
          label: badgeLabel(pill),
        })),
      }));
      const content = labeledCards
        ? renderDecisionBrief({ cards: labeledCards }, { format: 'text' })
        : originalContent;
      const presentationHtml = labeledCards
        ? renderDecisionBrief(
            {
              cards: labeledCards.map((card) => ({
                ...card,
                provenancePills: card.provenancePills.map((pill) => ({
                  ...pill,
                  label: `[${pill.label}]`,
                })),
              })),
            },
            { format: 'html', showSources: true, sources },
          )
        : baselinePresentation(points, content, sources, badgeLabel);
      return {
        id,
        content,
        ...(cards ? { cardIds: cards.map(({ id }) => id) } : {}),
        presentationHtml,
        points,
      };
    },
  );
  const snapshot = {
    id: scenarioId,
    sources,
    conditions,
    slots,
  };
  return { snapshot, key };
}

export function prepareNegotiationStudy(
  scenarios,
  { timeLimitMs = 90_000 } = {},
) {
  requireValue(
    Array.isArray(scenarios) &&
      scenarios.length >= modes.length &&
      scenarios.every((row) => nonempty(row.familyId)) &&
      new Set(scenarios.map(({ familyId }) => familyId)).size ===
        scenarios.length,
    'A balanced crossover needs at least three independent families.',
  );
  requireValue(
    Number.isSafeInteger(timeLimitMs) && timeLimitMs > 0,
    'The task deadline must be positive.',
  );
  const treatments = scenarios.map((row, index) =>
    publicScenario(row, `s${index + 1}`),
  );
  const groups = [];
  for (let offset = 0; offset < treatments.length; offset++) {
    for (let row = 0; row < modes.length; row++) {
      const sequence = modes.map((_, i) => ({
        position: i + 1,
        scenarioId: treatments[(offset + i) % treatments.length].snapshot.id,
        conditionId: `c${((row + i) % modes.length) + 1}`,
      }));
      groups.push({ id: `g${groups.length + 1}`, sequence });
    }
  }
  const taskPack = {
    schemaVersion: 'negotiation-study-1',
    timeLimitMs,
    scenarios: treatments.map(({ snapshot }) => snapshot),
    groups,
    eventSchema: negotiationStudyEventSchema,
  };
  const digest = sha256(taskPack);
  return {
    publicPack: { ...taskPack, digest },
    privateKey: {
      schemaVersion: 'negotiation-study-key-1',
      digest,
      conditions: Object.fromEntries(
        modes.map((mode, index) => [`c${index + 1}`, mode]),
      ),
      probes: treatments.flatMap(({ key }) => key),
    },
  };
}

export const negotiationStudyEventSchema = {
  schemaVersion: 'negotiation-study-event-1',
  types: eventNames,
  required: [
    'participantId',
    'groupId',
    'scenarioId',
    'conditionId',
    'event',
    'elapsedMs',
  ],
  details: {
    open_card: ['cardId'],
    click_provenance_pill: ['documentId', 'start', 'end'],
    expand_drawer: ['drawerId'],
    focus_blur: ['focused'],
    submit_answer: ['slotId', 'answer', 'confidence'],
    time_spent_ms: ['durationMs'],
    nasa_tlx: tlxFields,
  },
};

export function validateNegotiationStudyEvent(event, publicPack) {
  requireValue(
    event &&
      negotiationStudyEventSchema.required.every(
        (key) => event[key] !== undefined,
      ) &&
      ['participantId', 'groupId', 'scenarioId', 'conditionId'].every((key) =>
        nonempty(event[key]),
      ) &&
      eventNames.includes(event.event) &&
      Number.isSafeInteger(event.elapsedMs) &&
      event.elapsedMs >= 0,
    'Invalid study event envelope.',
  );
  const group = publicPack.groups.find(({ id }) => id === event.groupId);
  const assignment = group?.sequence.find(
    ({ scenarioId, conditionId }) =>
      scenarioId === event.scenarioId && conditionId === event.conditionId,
  );
  requireValue(assignment, 'The event is outside the assigned study sequence.');
  const scenario = publicPack.scenarios.find(
    ({ id }) => id === assignment.scenarioId,
  );
  const arm = scenario.conditions.find(
    ({ id }) => id === assignment.conditionId,
  );
  const checks = {
    open_card: () =>
      arm.cardIds?.includes(event.cardId) ??
      arm.points.some(({ id }) => id === event.cardId),
    click_provenance_pill: () =>
      arm.points.some(({ anchors }) =>
        anchors.some(
          ({ documentId, start, end }) =>
            documentId === event.documentId &&
            start === event.start &&
            end === event.end,
        ),
      ),
    expand_drawer: () => nonempty(event.drawerId),
    focus_blur: () => typeof event.focused === 'boolean',
    submit_answer: () =>
      scenario.slots.some(({ id }) => id === event.slotId) &&
      nonempty(event.answer) &&
      Number.isFinite(event.confidence) &&
      event.confidence >= 0 &&
      event.confidence <= 1,
    time_spent_ms: () =>
      Number.isSafeInteger(event.durationMs) && event.durationMs >= 0,
    nasa_tlx: () =>
      tlxFields.every(
        (field) =>
          Number.isFinite(event[field]) &&
          event[field] >= 0 &&
          event[field] <= 100,
      ),
  };
  requireValue(checks[event.event](), `Invalid ${event.event} payload.`);
  return true;
}

export async function writeNegotiationStudy(
  { publicPack, privateKey },
  publicDirectory,
  privateKeyPath,
) {
  requireValue(
    publicDirectory && privateKeyPath,
    'Provide independent public and private output paths.',
  );
  await mkdir(publicDirectory, { recursive: true });
  const canonicalPublic = await realpath(publicDirectory);
  const canonicalPrivate = join(
    await realpath(dirname(resolve(privateKeyPath))),
    basename(privateKeyPath),
  );
  const privateRelative = relative(canonicalPublic, canonicalPrivate);
  requireValue(
    privateRelative === '..' ||
      privateRelative.startsWith(`..${sep}`) ||
      isAbsolute(privateRelative),
    'Keep the study key outside the participant directory.',
  );
  const publicPath = join(canonicalPublic, 'negotiation-study.json');
  await writeFile(
    canonicalPrivate,
    JSON.stringify(privateKey, null, 2) + '\n',
    { flag: 'wx' },
  );
  await writeFile(publicPath, JSON.stringify(publicPack, null, 2) + '\n', {
    flag: 'wx',
  });
  return publicPath;
}
