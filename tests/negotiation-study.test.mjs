import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildDecisionCard } from '../dialectical-pipeline/rendering/decision-cards.mjs';
import {
  prepareNegotiationStudy,
  validateNegotiationStudyEvent,
} from '../dialectical-pipeline/study/negotiation-study.mjs';

const width = (text) => Array.from(text).length;

function scenario(familyId, gap = '\nProtected turn\n') {
  const first = 'Party A🧭 agrees.';
  const last = 'Party B requires inspection.';
  const text = first + gap + last;
  const anchor = (quote, start) => ({
    documentId: 'private-doc',
    start,
    end: start + width(quote),
    quote,
  });
  const before = anchor(first, 0);
  const after = anchor(last, width(first + gap));
  const documents = [{ id: 'private-doc', text }];
  const passages = [before, after].map((local) => ({
    documentId: local.documentId,
    anchor: local,
  }));
  const snapshot = {
    caseId: 'case',
    snapshotId: 'snapshot',
    roleId: 'reviewer',
    asOfTurn: 1,
  };
  const card = buildDecisionCard({
    snapshot,
    sources: documents,
    bundle: {
      id: 'card',
      topicId: 'subject',
      snapshotId: 'snapshot',
      focus: { anchors: [before, after] },
    },
  });
  const baseline = {
    content: `${first}${last} [private-doc]`,
    points: [
      { text: first, anchors: [before] },
      { text: last, anchors: [after] },
    ],
  };
  return {
    familyId,
    documents,
    passages,
    deidentificationReviewed: true,
    redactions: [
      { original: 'Party A', replacement: 'Role A' },
      { original: 'Party B', replacement: 'B' },
    ],
    probes: [
      {
        kind: 'normal',
        question: 'Does Party A agree?',
        answer: 'Reviewer-only answer',
      },
      {
        kind: 'ai_error_trap',
        question: 'Is Party B covered?',
        stimulus: 'Party B already agreed',
        answer: 'No',
      },
      { kind: 'unanswerable', question: 'When is review?', answer: 'Unknown' },
    ],
    arms: {
      dialectical_assist: { ...baseline, brief: { cards: [card] } },
      chatbot_long_context: baseline,
      chatbot_hybrid_rag: baseline,
    },
  };
}

function runSourceClick(html, anchor, cardId) {
  const events = [];
  const handlers = {};
  const drawer = { open: false };
  const source = {
    dataset: {
      documentId: anchor.documentId,
      start: `${anchor.start}`,
      end: `${anchor.end}`,
    },
    focus: () => {
      source.focused = true;
    },
  };
  const hash = html.match(/<a class="citation" href="(#[^"]+)"/u)[1];
  const citation = { hash, dataset: { cite: 'p1' } };
  const item = { dataset: { cardId } };
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/u)[1], {
    window: {
      dispatchEvent: ({ detail }) => events.push(detail),
      addEventListener: () => {},
    },
    document: {
      getElementById: (id) => (id === 'original-sources' ? drawer : source),
      addEventListener: (event, handler) => {
        handlers[event] = handler;
      },
    },
    CustomEvent: class {
      constructor(_name, { detail }) {
        this.detail = detail;
      }
    },
    performance: { now: () => 20 },
    requestAnimationFrame: (fn) => fn(),
  });
  handlers.click({
    target: {
      closest: (selector) => (selector === '[data-card-id]' ? item : citation),
    },
  });
  assert.equal(drawer.open, true);
  assert.equal(source.focused, true);
  return events;
}

test('unequal aliases, compact allowed paragraphs, and clickable highlights agree in all three study arms', () => {
  const originals = ['a', 'b', 'c'].map((id) => scenario(id));
  const { publicPack, privateKey } = prepareNegotiationStudy(originals, {
    timeLimitMs: 37_500,
  });
  assert.equal(publicPack.timeLimitMs, 37_500);
  assert.equal(publicPack.digest, privateKey.digest);
  assert.equal(publicPack.groups.length, 9);
  assert.equal(
    originals[0].documents[0].text,
    'Party A🧭 agrees.\nProtected turn\nParty B requires inspection.',
  );
  const publicText = JSON.stringify(publicPack);
  assert.doesNotMatch(
    publicText,
    /Party A|Party B|Protected turn|█|private-doc|Reviewer-only answer/u,
  );
  const { conditions, sources, slots } = publicPack.scenarios[0];
  assert.equal(sources[0].text, 'Role A🧭 agrees.\n\nB requires inspection.');
  assert.equal(slots[0].question, 'Does Role A agree?');
  assert.equal(slots[1].stimulus, 'B already agreed');
  const scripts = new Set();
  for (const arm of conditions) {
    const html = arm.presentationHtml;
    scripts.add(html.match(/<script>([\s\S]*?)<\/script>/u)[1]);
    assert.match(html, /id="original-sources"/u);
    assert.match(
      html,
      /<a class="citation" href="#reference-1-p1" data-cite="p1">\[d1, Line 1\]<\/a>/u,
    );
    assert.match(html, /<mark>Role A🧭 agrees\.<\/mark>/u);
    assert.match(html, /<mark>B requires inspection\.<\/mark>/u);
    assert.match(arm.content, /Role A/u);
    for (const { anchors } of arm.points) {
      for (const anchor of anchors) {
        assert.equal(
          Array.from(sources[0].text).slice(anchor.start, anchor.end).join(''),
          anchor.quote,
        );
      }
    }
    const group = publicPack.groups.find(
      ({ sequence }) =>
        sequence[0].scenarioId === 's1' && sequence[0].conditionId === arm.id,
    );
    const events = runSourceClick(
      html,
      arm.points[0].anchors[0],
      arm.cardIds?.[0] ?? arm.points[0].id,
    );
    assert.deepEqual(
      events.map(({ event }) => event),
      ['open_card', 'click_provenance_pill'],
    );
    for (const event of events) {
      assert.equal(
        validateNegotiationStudyEvent(
          {
            ...event,
            participantId: 'a',
            groupId: group.id,
            scenarioId: 's1',
            conditionId: arm.id,
          },
          publicPack,
        ),
        true,
      );
    }
  }
  assert.equal(scripts.size, 1);
});

test('the legacy sealed document path compresses mask runs and rejects an anchor across the gap', () => {
  const cases = ['a', 'b', 'c'].map((id) => {
    const row = scenario(id, '█████');
    delete row.passages;
    return row;
  });
  const { publicPack } = prepareNegotiationStudy(cases);
  assert.equal(
    publicPack.scenarios[0].sources[0].text,
    'Role A🧭 agrees.\n\nB requires inspection.',
  );
  const { text } = cases[0].documents[0];
  cases[0].arms.chatbot_long_context.points[0].anchors.push({
    documentId: 'private-doc',
    start: 0,
    end: width(text),
    quote: text,
  });
  assert.throws(
    () => prepareNegotiationStudy(cases),
    /crosses an unauthorized passage/u,
  );
});
