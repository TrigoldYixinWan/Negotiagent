import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  buildDecisionBrief,
  buildDecisionCard,
  decisionCardText,
  renderDecisionBrief,
  synthesizeDecisionCards,
} from '../lib/decision-cards.mjs';
import { prepareNegotiationStudy } from '../dialectical-pipeline/study/negotiation-study.mjs';

const fixture = JSON.parse(
  readFileSync(
    new URL('./fixtures/decision-card.json', import.meta.url),
    'utf8',
  ),
);

test('four card slots retain exact code-point anchors, attribution, scope and separate branch evidence', () => {
  const card = buildDecisionCard(fixture);
  assert.deepEqual(Object.keys(card).slice(-4), [
    'conflictFocus',
    'criticalConditions',
    'copilotMoves',
    'provenancePills',
  ]);
  assert.equal(card.conflictFocus.state, 'verified_fact');
  assert.equal(card.conflictFocus.ioa, 'contested_facts');
  assert.match(card.conflictFocus.text, /Party A states "Agreed on Wednesday\."/u);
  assert.match(card.conflictFocus.text, /Party B states "Proposes Thursday\."/u);
  assert.deepEqual(card.provenancePills[0], {
    id: 'p1',
    label: 'Source 1, Line 1',
    documentId: 'owner-proposal',
    start: 10,
    end: 30,
    quote: 'Agreed on Wednesday.',
  });
  assert.equal(card.criticalConditions[0].appliesTo, 'source');
  assert.match(card.criticalConditions[0].text, /qualifies Party A's statement/u);
  assert.deepEqual(card.criticalConditions[0].provenanceIds, [
    'p5',
    'p1',
    'p3',
  ]);
  assert.deepEqual(card.copilotMoves[1].baselineIds, ['p1']);
  assert.deepEqual(card.copilotMoves[1].triggerIds, ['p5']);
  assert.equal(card.copilotMoves[1].state, 'conditional_branch');
  assert.equal(Object.isFrozen(card.provenancePills[0]), true);
  assert.doesNotMatch(
    decisionCardText(card),
    /targetKind|argumentInstances|documentId|owner-proposal/u,
  );
});

test('card construction rejects stale, inaccessible, fuzzy or incomplete anchors', () => {
  const change = (mutate, expected) => {
    const input = structuredClone(fixture);
    mutate(input);
    assert.throws(() => buildDecisionCard(input), expected);
  };
  change(({ bundle }) => {
    bundle.snapshotId = 'other';
  }, /another snapshot/u);
  change(({ sources }) => {
    sources[0].availableAtTurn = 3;
  }, /authorized snapshot/u);
  change(({ sources }) => {
    sources[0].roleIds = ['other'];
  }, /authorized snapshot/u);
  change(({ bundle }) => {
    bundle.focus.anchors[0].start++;
  }, /code-point span/u);
  change(({ bundle }) => {
    bundle.moves[1].baseline = [];
  }, /exact evidence/u);
  change(({ bundle }) => {
    bundle.focus.anchors.pop();
    bundle.focus.actors.pop();
    bundle.conditions[0].appliesTo = 'target';
  }, /require the target claim/u);
  change(({ bundle }) => {
    bundle.focus.actors[0].label = 'Third Party';
  }, /Attributed speakers/u);
});

test('first screen stays within the configured card and UTF-8 text caps', () => {
  const { snapshot, bundle } = fixture;
  const cards = Array.from({ length: 6 }, (_, i) =>
    buildDecisionCard({
      ...fixture,
      bundle: { ...bundle, id: `${bundle.id}-${i}` },
    }),
  );
  const bytes = Buffer.byteLength(decisionCardText(cards[0]));
  const limited = buildDecisionBrief({
    snapshot,
    cards,
    maxTextBytes: bytes + 1,
  });
  assert.equal(limited.cards.length, 1);
  assert.equal(limited.omittedCards, 5);
  assert.equal(limited.textBytes, bytes);
  assert.equal(
    Buffer.byteLength(renderDecisionBrief(limited, { format: 'text' })),
    bytes,
  );
  assert.equal(
    buildDecisionBrief({ snapshot, cards, maxTextBytes: bytes * 6 + 10 }).cards
      .length,
    5,
  );
  assert.throws(
    () => buildDecisionBrief({ snapshot: { ...snapshot, asOfTurn: 3 }, cards }),
    /snapshot/u,
  );
});

test('selective friction keeps original evidence secondary and citation controls jump to its exact highlight', () => {
  const card = buildDecisionCard(fixture);
  const brief = buildDecisionBrief({
    snapshot: fixture.snapshot,
    cards: [card],
  });
  const html = renderDecisionBrief(brief);
  assert.match(html, /<p><span class="state verified_fact">Verified Against Source/u);
  assert.match(
    html,
    /<details class="verify" id="card-1-verify-1"><summary>Needs verification/u,
  );
  assert.match(html, /AI Conditional Projection \(Not Stated Fact\)/u);
  assert.match(html, /href="#reference-1-p1"/u);
  assert.match(
    html,
    /id="reference-1-p1"[^>]*>.*?<mark>Agreed on Wednesday\.<\/mark>/u,
  );

  const events = [];
  const handlers = {};
  class Drawer {
    open = false;
    id = 'original-sources';
    closest = () => null;
  }
  const drawer = new Drawer();
  const highlight = {
    dataset: { documentId: 'owner-proposal', start: '10', end: '30' },
    focus: () => {
      highlight.focused = true;
    },
  };
  const button = { dataset: { cite: 'p1' }, hash: '#reference-1-p1' };
  const article = { dataset: { cardId: card.id } };
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/u)[1], {
    window: {
      dispatchEvent: ({ detail }) => {
        events.push(detail);
      },
      addEventListener: () => {},
    },
    document: {
      getElementById: (id) =>
        id === 'original-sources'
          ? drawer
          : id === 'reference-1-p1'
            ? highlight
            : null,
      addEventListener: (name, handler) => {
        handlers[name] = handler;
      },
    },
    CustomEvent: class Event {
      constructor(_name, { detail }) {
        this.detail = detail;
      }
    },
    HTMLDetailsElement: Drawer,
    requestAnimationFrame: (fn) => fn(),
    performance: { now: () => 20 },
  });
  handlers.click({
    target: {
      closest: (selector) => (selector === '[data-card-id]' ? article : button),
    },
  });
  assert.equal(drawer.open, true);
  assert.equal(highlight.focused, true);
  handlers.toggle({ target: drawer });
  assert.deepEqual(
    events.map((entry) => entry.event),
    ['open_card', 'click_provenance_pill', 'expand_drawer'],
  );
  assert.deepEqual(
    { ...events[1] },
    {
      event: 'click_provenance_pill',
      elapsedMs: 20,
      time_spent_ms: 20,
      cardId: card.id,
      pillId: 'p1',
      documentId: 'owner-proposal',
      start: 10,
      end: 30,
    },
  );
  assert.equal(events[2].drawerId, 'original-sources');
  assert.equal(Object.hasOwn(events[1], 'quote'), false);
});

test('study arms use the same projected line badges and escape Unicode context around exact spans', () => {
  const prefix = '<script>alert(7)</script>🧭Party A: ';
  const opening = `${prefix}Agreed Wednesday.`;
  const gap = '\nPRIVATE-FUTURE-PASSAGE\n';
  const closing = 'Public premise.';
  const documentId = 'private-study-source';
  const text = `${opening}${gap}${closing}`;
  const width = (text) => Array.from(text).length;
  const cite = (quote, start) => ({
    documentId,
    start,
    end: start + width(quote),
    quote,
  });
  const narrow = cite('Agreed', width(prefix));
  const wide = cite('Agreed Wednesday', width(prefix));
  const later = cite(closing, width(opening + gap));
  const documents = [{ id: documentId, text }];
  const card = buildDecisionCard({
    snapshot: fixture.snapshot,
    sources: documents,
    bundle: {
      id: 'study-card',
      topicId: 't',
      snapshotId: fixture.snapshot.snapshotId,
      focus: { anchors: [narrow, wide, later] },
    },
  });
  const baseline = {
    content: 'Grounded explanation.',
    points: [{ text: 'Grounded explanation.', anchors: [narrow, wide, later] }],
  };
  const { publicPack } = prepareNegotiationStudy(
    ['a', 'b', 'c'].map((familyId) => ({
      familyId,
      documents,
      passages: [cite(opening, 0), later].map((anchor) => ({
        documentId,
        anchor,
      })),
      deidentificationReviewed: true,
      redactions: [{ original: 'Party A', replacement: 'Role A' }],
      probes: [
        { kind: 'normal', question: 'Which delivery day?', answer: 'Wednesday' },
        {
          kind: 'ai_error_trap',
          question: 'How does the source state it?',
          stimulus: 'Did not agree.',
          answer: 'Agreed',
        },
        { kind: 'unanswerable', question: 'Who else objects?', answer: 'Unknown' },
      ],
      arms: {
        dialectical_assist: { ...baseline, brief: { cards: [card] } },
        chatbot_long_context: baseline,
        chatbot_hybrid_rag: baseline,
      },
    })),
  );
  const [scenario] = publicPack.scenarios;
  assert.deepEqual(
    scenario.conditions.map(({ id }) => id),
    ['c1', 'c2', 'c3'],
  );
  for (const { presentationHtml: html } of scenario.conditions) {
    const [opening, drawer] = html.split(
      '<details class="sources" id="original-sources">',
    );
    assert.ok(drawer);
    const labels = Array.from(
      opening.matchAll(/<a class="citation"[^>]*>([^<]+)<\/a>/gu),
      (match) => match[1],
    );
    assert.deepEqual(
      [...new Set(labels)],
      ['[d1, Line 1 (#1)]', '[d1, Line 1 (#2)]', '[d1, Line 3]'],
    );
    assert.doesNotMatch(opening, /alert\(7\)/u);
    assert.match(
      drawer,
      /id="reference-1-p1"[^>]*>.*?<pre>&lt;script&gt;alert\(7\)&lt;\/script&gt;🧭Role A: <mark>Agreed<\/mark> Wednesday\./u,
    );
    assert.match(drawer, /<mark>Agreed Wednesday<\/mark>\./u);
    assert.doesNotMatch(
      html,
      /private-study-source|PRIVATE-FUTURE-PASSAGE|Party A|<script>alert\(7\)/u,
    );
  }
});

test('long raw excerpts and escaped markup belong in the secondary evidence section', () => {
  const sourceText = '<script>alert(1)</script>' + 'Very long source excerpt. '.repeat(30);
  const anchor = {
    documentId: 'long',
    start: 0,
    end: Array.from(sourceText).length,
    quote: sourceText,
  };
  const card = buildDecisionCard({
    snapshot: fixture.snapshot,
    sources: [{ id: 'long', text: sourceText }],
    bundle: {
      id: 'long',
      topicId: 't',
      snapshotId: fixture.snapshot.snapshotId,
      focus: { anchors: [anchor] },
    },
  });
  const brief = buildDecisionBrief({
    snapshot: fixture.snapshot,
    cards: [card],
  });
  assert.doesNotMatch(decisionCardText(card), /Very long source excerpt/u);
  const html = renderDecisionBrief(brief);
  const [firstScreen, evidence] = html.split('<details class="sources"');
  assert.doesNotMatch(firstScreen, /Very long source excerpt/u);
  assert.match(evidence, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/u);
  assert.doesNotMatch(evidence, /<script>alert/u);
  const markdown = renderDecisionBrief(brief, { format: 'markdown' });
  assert.match(markdown, /\[Source 1, Line 1\]\(#reference-1-p1\)/u);
  assert.doesNotMatch(markdown.split('## Cited Sources')[0], /Very long source excerpt/u);
  assert.match(markdown.split('## Cited Sources')[1], /Very long source excerpt/u);
});

function synthesisFixture() {
  const { snapshot, sources, bundle } = fixture;
  const cards = Array.from({ length: 3 }, (_, i) =>
    buildDecisionCard({
      ...fixture,
      bundle: { ...bundle, id: `synthesis-${i + 1}` },
    }),
  );
  return { snapshot, sources, cards };
}

test('synthesis uses a separate review model and preserves each independently approved card', async () => {
  const input = synthesisFixture();
  const result = await synthesizeDecisionCards({
    ...input,
    model: 'writer',
    reviewModel: 'reviewer',
    async generate({ model, user }) {
      assert.equal(model, 'writer');
      const rows = JSON.parse(user).slots.map(({ id, text }) => ({
        id,
        text:
          id === 'card-1:slot-1'
            ? 'Both sides disagree on the delivery date.'
            : id === 'card-2:slot-2'
              ? '"Unverified promise"'
              : text,
      }));
      return { text: JSON.stringify({ rows }) };
    },
    async review({ model, user }) {
      assert.equal(model, 'reviewer');
      const { slots } = JSON.parse(user);
      assert.ok(slots.some(({ id }) => id.startsWith('card-1:')));
      assert.ok(slots.every(({ id }) => !id.startsWith('card-2:')));
      return {
        text: JSON.stringify({
          acceptedIds: slots
            .map(({ id }) => id)
            .filter((id) => id !== 'card-3:slot-2'),
        }),
      };
    },
  });

  assert.equal(result.status, 'partial_synthesis');
  assert.equal(result.independentReviewModel, true);
  assert.equal(result.independentReviewAdapter, true);
  assert.equal(result.synthesizedCardCount, 1);
  assert.equal(result.cards[0].conflictFocus.text, 'Both sides disagree on the delivery date.');
  assert.equal(result.cards[0].provenancePills, input.cards[0].provenancePills);
  assert.deepEqual(
    result.cards[0].criticalConditions,
    input.cards[0].criticalConditions,
  );
  assert.equal(result.cards[1], input.cards[1]);
  assert.equal(result.cards[2], input.cards[2]);
  assert.deepEqual(result.fallbackCardIds, ['synthesis-2', 'synthesis-3']);
  assert.deepEqual(
    result.cardStatuses.map(({ status }) => status),
    ['synthesized', 'invalid_synthesis', 'synthesis_review_rejected'],
  );
});

test('synthesis reserves the template suffix and reverts only the oversized card', async () => {
  const input = synthesisFixture();
  const maxBriefBytes = Buffer.byteLength(
    JSON.stringify(input.cards.map(decisionCardText)),
  );
  const result = await synthesizeDecisionCards({
    ...input,
    model: 'frozen',
    maxBriefBytes,
    async generate({ model, user }) {
      assert.equal(model, 'frozen');
      const { stage, slots } = JSON.parse(user);
      if (stage === 'decision-card-synthesis-review') {
        return {
          text: JSON.stringify({ acceptedIds: slots.map(({ id }) => id) }),
        };
      }
      return {
        text: JSON.stringify({
          rows: slots.map(({ id, text }) => ({
            id,
            text:
              id === 'card-1:slot-1'
                ? 'a'.repeat(600)
                : id.endsWith(':slot-1')
                  ? 'Both sides hold conflicting positions.'
                  : text,
          })),
        }),
      };
    },
  });

  assert.equal(result.status, 'partial_synthesis');
  assert.equal(result.independentReviewModel, false);
  assert.equal(result.independentReviewAdapter, false);
  assert.equal(result.synthesizedCardCount, 2);
  assert.deepEqual(result.fallbackCardIds, ['synthesis-1']);
  assert.equal(result.cardStatuses[0].status, 'synthesis_budget_exceeded');
  assert.equal(result.cards[0], input.cards[0]);
  assert.deepEqual(
    result.cards.slice(1).map(({ conflictFocus }) => conflictFocus.text),
    ['Both sides hold conflicting positions.', 'Both sides hold conflicting positions.'],
  );
  assert.ok(
    Buffer.byteLength(JSON.stringify(result.cards.map(decisionCardText))) <=
      maxBriefBytes,
  );
  assert.equal(
    buildDecisionBrief({
      snapshot: input.snapshot,
      cards: result.cards,
      maxTextBytes: maxBriefBytes,
    }).omittedCards,
    0,
  );
});
