import assert from 'node:assert/strict';
import test from 'node:test';
import { planDialecticalPairs } from '../lib/argument-context.mjs';
import {
  auditDialecticalCandidateRecall,
  auditDialecticalClaims,
  buildDialecticalGraph,
  classifyPropositionAmbiguity,
  isSubstantiveProposition,
  purifyDialecticalPropositions,
  sealDialecticalSnapshot,
  validateDialecticalAnchor,
} from '../lib/dialectical-graph.mjs';
import {
  indexDialecticalGraph,
  indexSemanticLinks,
  planMaskedArgumentArm,
  retrieveDialecticalGraph,
} from '../lib/semantic-links.mjs';

function passage(document, id, quote, labels) {
  const offset = document.indexOf(quote);
  assert.ok(offset >= 0, quote);
  const start = Array.from(document.slice(0, offset)).length;
  return { id, start, end: start + Array.from(quote).length, ...labels };
}

const proposal = '🧾 Seller: The price cap applies only with insurance.';
const other = 'Seller: Delivery is on Monday.';
const future = 'Seller: FUTUREPRIVATE changes the contract.';
const contract = [proposal, other, future].join('\n');
const reply = 'Counsel: I reject the seller’s price-cap inference.';
const withheld = 'They demanded the other one.';
const ambiguous = `${reply}\n${withheld}`;
const snapshot = {
  caseId: 'case',
  familyId: 'family',
  snapshotId: 'snap',
  roleId: 'buyer',
  asOfTurn: 3,
  documents: [
    {
      id: 'offer',
      text: contract,
      availableFromTurn: 0,
      roleIds: ['buyer'],
      passages: [
        passage(contract, 'proposal', proposal, {
          speaker: 'Seller',
          party: 'seller',
          turn: 0,
        }),
        passage(contract, 'other', other, {
          speaker: 'Seller',
          party: 'seller',
          turn: 1,
        }),
        passage(contract, 'future', future, {
          speaker: 'Seller',
          party: 'seller',
          turn: 9,
        }),
      ],
    },
    {
      id: 'review',
      text: ambiguous,
      availableFromTurn: 0,
      passages: [
        passage(ambiguous, 'reply', reply, {
          speaker: 'Counsel',
          party: 'buyer',
          turn: 3,
          replyTo: 'proposal',
        }),
        passage(ambiguous, 'ambiguous', withheld, {
          speaker: 'Counsel',
          party: 'buyer',
          turn: 3,
        }),
      ],
    },
    {
      id: 'private',
      text: 'OTHERPARTYSECRET',
      availableFromTurn: 0,
      roleIds: ['seller'],
    },
  ],
  gold: 'GOLDSECRET',
};

const ref = (passageId, quote) => ({ passageId, quote });
const [proposalId, replyId] = ['prop:proposal:0', 'prop:reply:0'];
let observed;
async function annotationAdapter({ user, system }) {
  assert.ok(!/FUTUREPRIVATE|OTHERPARTYSECRET|GOLDSECRET/.test(user));
  assert.ok(
    !system.includes('counterfactual') && !user.includes('counterfactual'),
  );
  const packet = JSON.parse(user);
  observed.push(packet.stage);
  if (packet.stage === 'atomize') {
    return {
      items: packet.items.map(({ id, text }) => ({
        passageId: id,
        status: id === 'ambiguous' ? 'ambiguous' : 'resolved',
        propositions:
          id === 'ambiguous'
            ? []
            : [
                {
                  text,
                  anchors: [ref(id, text)],
                  conditions:
                    id === 'proposal' ? [ref(id, 'only with insurance')] : [],
                },
              ],
      })),
    };
  }
  return {
    items: packet.pairs.map((pair) => {
      const matched =
        [pair.from, pair.to].includes(proposalId) &&
        [pair.from, pair.to].includes(replyId);
      return {
        pairId: pair.id,
        status: matched ? 'resolved' : 'none',
        relations: matched
          ? [
              {
                type: 'targeted_attack',
                from: replyId,
                to: proposalId,
                anchors: [
                  ref('reply', 'reject the seller’s price-cap inference'),
                  ref('proposal', 'The price cap applies'),
                ],
                actor: { label: 'Counsel', anchor: ref('reply', 'Counsel:') },
                targetKind: 'inference',
                conditions: [
                  {
                    appliesTo: 'target',
                    anchor: ref('proposal', 'only with insurance'),
                  },
                ],
              },
              {
                type: 'temporal_update',
                from: proposalId,
                to: replyId,
                anchors: [
                  ref('reply', 'Counsel:'),
                  ref('proposal', 'The price cap applies'),
                ],
                conditions: [],
              },
            ]
          : [],
      };
    }),
  };
}

test('snapshot isolates private documents and future passages while preserving exact Unicode locations', () => {
  const sealed = sealDialecticalSnapshot(snapshot);
  assert.deepEqual(
    sealed.documents.map(({ id }) => id),
    ['offer', 'review'],
  );
  assert.ok(!JSON.stringify(sealed).includes('FUTUREPRIVATE'));
  assert.equal(
    Array.from(sealed.documents[0].text).length,
    Array.from(contract).length,
  );
  const source = new Map(
    sealed.documents.map((document) => [document.id, document]),
  );
  assert.equal(sealed.passages.length, 4);
  assert.ok(
    sealed.passages.every(({ anchor }) =>
      validateDialecticalAnchor(anchor, source),
    ),
  );
  assert.equal(
    validateDialecticalAnchor(
      { documentId: 'offer', start: 0, end: 1, quote: '🧾' },
      source,
    ),
    true,
  );
  assert.equal(
    validateDialecticalAnchor(
      { documentId: 'offer', start: 0, end: 2, quote: '🧾' },
      source,
    ),
    false,
  );
});

test('explicit passage catalogs redact omitted text even with no future entry in the catalog', () => {
  const text = '🙂CUTOFF_OMITTED\nActually visible.';
  const sealed = sealDialecticalSnapshot({
    ...snapshot,
    documents: [
      {
        id: 'partial',
        text,
        availableFromTurn: 0,
        passages: [passage(text, 'visible', 'Actually visible.', { turn: 0 })],
      },
    ],
  });
  assert.ok(!sealed.documents[0].text.includes('CUTOFF_OMITTED'));
  assert.equal(
    Array.from(sealed.documents[0].text).length,
    Array.from(text).length,
  );
  assert.ok(
    validateDialecticalAnchor(
      sealed.passages[0].anchor,
      new Map(sealed.documents.map((doc) => [doc.id, doc])),
    ),
  );
});

test('Plan A atomizes, fully judges clustered propositions, and preserves unresolved evidence', async () => {
  observed = [];
  const graph = await buildDialecticalGraph({
    snapshot,
    model: 'fixture',
    generate: annotationAdapter,
    embed: async (texts) => texts.map(() => [1, 0]),
  });
  assert.deepEqual(observed, ['atomize', 'judge_pairs']);
  assert.equal(graph.candidatePairs.length, 3);
  assert.equal(graph.build.candidateBudget.requiredReplyPairs, 1);
  assert.equal(graph.propositions.length, 4);
  assert.equal(graph.contains.length, 4);
  assert.equal(
    graph.propositions.find(({ passageId }) => passageId === 'ambiguous')
      .status,
    'ambiguous',
  );
  assert.equal(graph.edges.length, 1);
  assert.equal(
    graph.build.state,
    'partial',
    'backwards temporal update was ungrounded',
  );
  assert.ok(graph.pairJudgments.some(({ invalidOutput }) => invalidOutput));
  assert.equal(graph.clusters[0].conflictDensity, 1 / 3);
  assert.equal(graph.clusters[0].crossPartyMentionRate, 2 / 3);
  assert.ok(Object.isFrozen(graph.edges[0].conditions));
  assert.throws(() => {
    graph.propositions[0].text = 'downstream rewrite';
  }, TypeError);
  const [edge] = graph.edges;
  assert.equal(edge.actor, 'Counsel');
  assert.equal(edge.targetKind, 'inference');
  assert.equal(edge.conditions[0].anchor.documentId, 'offer');
  assert.equal(edge.conditions[0].appliesTo, 'target');

  const recall = auditDialecticalCandidateRecall(graph, [
    { from: 'reply', to: 'proposal' },
  ]);
  assert.equal(recall.crossTurnRecall, 1);
  assert.equal(recall.passed, true);
  assert.equal(
    auditDialecticalCandidateRecall(graph, [
      { from: 'reply', to: 'proposal' },
      { from: 'reply', to: 'ambiguous', crossTurn: true },
    ]).passed,
    false,
  );
  assert.equal(auditDialecticalClaims(graph).entailment.rate, null);
  const claims = auditDialecticalClaims(graph, {
    claims: [
      { propositionId: proposalId, entailed: true, decontextualized: false },
    ],
    elements: [
      { id: 'ceiling', propositionIds: [proposalId] },
      { id: 'new', propositionIds: [] },
    ],
  });
  assert.equal(claims.entailment.rate, 1);
  assert.equal(claims.decontextualization.rate, 0);
  assert.equal(claims.elementCoverage.rate, 0.5);

  const index = indexDialecticalGraph(graph);
  assert.throws(
    () =>
      indexDialecticalGraph({
        ...graph,
        documents: graph.documents.map((document) => ({
          ...document,
          text: document.text + ' out-of-snapshot text',
        })),
      }),
    /sealed dialectical graph/,
  );
  const retrieved = retrieveDialecticalGraph(index, 'price cap', {
    maxPassages: 3,
    maxSeeds: 1,
  });
  assert.ok(retrieved.seedIds.some((id) => id.startsWith('passage:')));
  assert.ok(retrieved.seedIds.some((id) => id.startsWith('proposition:')));
  assert.ok(retrieved.edges.some(({ id }) => id === edge.id));
  assert.equal(
    indexSemanticLinks(graph).argumentLinksBySource.get('reply')[0].annotation
      .targetKind,
    'inference',
  );
});

function resolvedPassages(count) {
  const passages = Array.from({ length: count }, (_, position) => ({
    id: `t${position}`,
    documentId: `d${position}`,
    position: 0,
    replyTo: null,
  }));
  const propositions = passages.map(({ id }) => ({
    id,
    passageId: id,
    text: `token${id}`,
    status: 'resolved',
  }));
  return { passages, propositions };
}

test('Plan A avoids chaining and caps topic candidates for a long, highly similar document', () => {
  const three = resolvedPassages(3);
  const adjacent = Math.sqrt(3) / 2;
  const angled = planDialecticalPairs(three.propositions, three.passages, {
    embeddings: [
      [1, 0],
      [adjacent, 0.5],
      [0.5, adjacent],
    ],
    denseWeight: 1,
    minTopicSimilarity: 0.8,
    maxClusterSize: 3,
  });
  assert.deepEqual(
    angled.clusters.map(({ propositionIds }) => propositionIds),
    [['t0', 't1'], ['t2']],
  );
  assert.equal(angled.candidateBudget.splitDueToClusterCap, false);
  assert.ok(
    angled.clusters.every(({ splitDueToClusterCap }) => !splitDueToClusterCap),
  );

  const long = resolvedPassages(225);
  for (const [position, passage] of long.passages.entries()) {
    passage.documentId = 'long-document';
    passage.position = position;
  }
  const result = planDialecticalPairs(long.propositions, long.passages, {
    embeddings: long.propositions.map(() => [1, 0]),
  });
  assert.equal(result.clusters.length, 8);
  assert.ok(
    result.clusters.every(({ propositionIds }) => propositionIds.length <= 32),
  );
  assert.equal(result.candidatePairs.length, 3472);
  assert.equal(result.candidateBudget.splitDueToClusterCap, true);
  assert.ok(
    result.clusters.every(({ splitDueToClusterCap }) => splitDueToClusterCap),
  );
  assert.equal(result.candidateBudget.omittedTopicPairs, 0);
});

test('a full compatible topic does not mark a capacity split when an available topic is stronger', () => {
  const { passages, propositions } = resolvedPassages(4);
  const vector = (degrees) => {
    const radians = (degrees * Math.PI) / 180;
    return [Math.cos(radians), Math.sin(radians)];
  };
  const result = planDialecticalPairs(propositions, passages, {
    embeddings: [0, 0, 40, 30].map(vector),
    denseWeight: 1,
    minTopicSimilarity: 0.8,
    maxClusterSize: 2,
  });
  assert.deepEqual(
    result.clusters.map(({ propositionIds, splitDueToClusterCap }) => [
      propositionIds,
      splitDueToClusterCap,
    ]),
    [
      [['t0', 't1'], false],
      [['t2', 't3'], false],
    ],
  );
  assert.equal(result.candidateBudget.splitDueToClusterCap, false);
});

test('Plan A reply chains cross topic boundaries and do not lose priority to optional pairs', () => {
  const { passages, propositions } = resolvedPassages(4);
  passages[2].replyTo = 't0';
  passages[3].replyTo = 't2';
  passages[0].replyTo = 'hidden';
  const options = {
    embeddings: [
      [1, 0],
      [1, 0],
      [0, 1],
      [0, 1],
    ],
    maxClusterSize: 2,
    maxPlannedPairs: 3,
  };
  const result = planDialecticalPairs(propositions, passages, options);
  assert.deepEqual(
    result.clusters.map(({ propositionIds }) => propositionIds),
    [
      ['t0', 't1'],
      ['t2', 't3'],
    ],
  );
  assert.deepEqual(
    result.candidatePairs.map(({ from, to }) => [from, to]),
    [
      ['t0', 't2'],
      ['t0', 't3'],
      ['t2', 't3'],
    ],
  );
  assert.equal(result.candidateBudget.requiredReplyPairs, 3);
  assert.equal(result.candidateBudget.omittedTopicPairs, 1);
  assert.deepEqual(
    planDialecticalPairs(propositions, passages, options),
    result,
  );
  assert.throws(
    () =>
      planDialecticalPairs(propositions, passages, {
        ...options,
        maxPlannedPairs: 2,
      }),
    /Required authorized reply-chain pairs exceed maxPlannedPairs/,
  );
  assert.deepEqual(
    planDialecticalPairs(propositions, passages, {
      ...options,
      maxPlannedPairs: 2,
      replyDepth: 0,
    }).candidatePairs.map(({ from, to }) => [from, to]),
    [
      ['t0', 't2'],
      ['t2', 't3'],
    ],
  );
});

test('Plan B supports an explicit extractive downgrade and coarse grounded conflict', async () => {
  observed = [];
  const graph = await buildDialecticalGraph({
    snapshot,
    model: 'fixture',
    generate: annotationAdapter,
    options: {
      plan: 'B',
      atomization: 'extractive',
      coarse: true,
      denseTop: 0,
      localRadius: 0,
    },
  });
  assert.deepEqual(observed, ['judge_pairs']);
  assert.equal(graph.build.retrievalMode, 'sparse');
  assert.equal(
    graph.candidatePairs.length,
    1,
    'retains cross-document reply without lexical adjacency',
  );
  assert.equal(graph.edges[0].type, 'conflict');
  assert.equal(graph.edges[0].targetKind, null);
  assert.equal(
    graph.edges[0].conditions[0].anchor.quote,
    'only with insurance',
  );
});

test('Plan B captures wider windows and dense candidate links with no shared words', () => {
  const passages = Array.from({ length: 8 }, (_, position) => ({
    id: `t${position}`,
    documentId: 'd',
    position,
    replyTo: null,
  }));
  passages.push({
    id: 'remote',
    documentId: 'other',
    position: 0,
    replyTo: null,
  });
  const propositions = passages.map((row, index) => ({
    id: row.id,
    passageId: row.id,
    status: 'resolved',
    text: `token${index}`,
  }));
  const embeddings = passages.map((_, i) =>
    i === 0 || i === 8 ? [1, 0] : [0, 1],
  );
  const { candidatePairs } = planDialecticalPairs(propositions, passages, {
    plan: 'B',
    embeddings,
    denseTop: 1,
  });
  assert.ok(
    candidatePairs.some(({ from, to }) => from === 't0' && to === 't6'),
  );
  assert.ok(
    candidatePairs.some(({ from, to }) => from === 't0' && to === 'remote'),
  );
  assert.ok(
    !candidatePairs.some(({ from, to }) => from === 't0' && to === 't7'),
  );
});

test('temporal updates preserve explicit replacement evidence and later-to-earlier direction', async () => {
  const earlier = 'The signed offer requires a five percent deposit.';
  const later =
    'The revised offer supersedes the signed offer and requires a seven percent deposit.';
  const text = `${earlier}\n${later}`;
  const graph = await buildDialecticalGraph({
    snapshot: {
      ...snapshot,
      documents: [
        {
          id: 'terms',
          text,
          availableFromTurn: 0,
          passages: [
            passage(text, 'earlier', earlier, { turn: 0 }),
            passage(text, 'later', later, { turn: 2 }),
          ],
        },
      ],
    },
    model: 'fixture',
    options: { plan: 'B', atomization: 'extractive' },
    generate: async ({ user }) => {
      const {
        pairs: [pair],
      } = JSON.parse(user);
      return {
        items: [
          {
            pairId: pair.id,
            status: 'resolved',
            relations: [
              {
                type: 'temporal_update',
                from: pair.to,
                to: pair.from,
                anchors: [
                  ref('earlier', 'five percent deposit'),
                  ref('later', 'supersedes the signed offer'),
                ],
                conditions: [],
              },
            ],
          },
        ],
      };
    },
  });
  assert.equal(graph.build.state, 'complete');
  const [update] = graph.edges;
  assert.equal(update.from, 'prop:later:0');
  assert.equal(update.to, 'prop:earlier:0');
  assert.equal(update.directed, true);
  assert.ok(
    update.anchors.some(({ quote }) => quote === 'supersedes the signed offer'),
  );
});

test('long fine annotation never truncates the independently budgeted generic arm', () => {
  const sources = [
    { id: 'a', text: 'A'.repeat(30) },
    { id: 'b', text: 'B' },
    { id: 'c', text: 'C' },
  ];
  const sourceAnchor = {
    sentence_id: 'a',
    start: 0,
    end: 30,
    quote: sources[0].text,
  };
  const targetAnchor = { sentence_id: 'b', start: 0, end: 1, quote: 'B' };
  const index = indexSemanticLinks({
    sentences: sources,
    argument_instances: [
      {
        id: 'retained',
        from: 'a',
        to: 'b',
        type: 'rejection',
        directed: true,
        status: 'resolved',
        source_anchor: sourceAnchor,
        target_anchor: targetAnchor,
        conditions: [{ ...sourceAnchor, applies_to: 'source' }],
      },
    ],
  });
  const task = {
    allowedSourceIds: ['a', 'b', 'c'],
    evidenceSourceIds: ['a', 'b', 'c'],
    maskedSourcePairs: [['b', 'c']],
  };
  const cap = Buffer.byteLength(
    JSON.stringify({
      sources,
      links: [{ type: 'rejection', from: 'a', to: 'b', directed: true }],
    }),
  );
  assert.equal(
    planMaskedArgumentArm(
      index,
      task,
      { maxContextBytes: cap },
      'graph_generic',
    ).links.length,
    1,
  );
  assert.equal(
    planMaskedArgumentArm(index, task, { maxContextBytes: cap }, 'graph_links')
      .links.length,
    0,
  );
  assert.equal(
    planMaskedArgumentArm(
      index,
      task,
      { maxContextBytes: cap, packing: 'shared_link_pool' },
      'graph_generic',
    ).links.length,
    0,
  );
});

test('splitDocument preserves abbreviations, classifyPropositionAmbiguity separates complementizer that, and multi-channel pairs cross documents', () => {
  const docA =
    'City of Port St. Lucie approved the agreement. It made the point about oil and raised the same concern for gas.';
  const docB =
    'The National Pollution Prevention Roundtable instead proposes that manufacturers identify recipients and that processors report downstream use under Part III.';
  const docC = 'Separately, Form U Part III specifies downstream reporting fields.';
  const sealed = sealDialecticalSnapshot({
    caseId: 'abbr-case',
    familyId: 'abbr-family',
    snapshotId: 'abbr-snap',
    roleId: 'reviewer',
    asOfTurn: 1,
    documents: [
      { id: 'doc-a', availableFromTurn: 0, text: docA },
      { id: 'doc-b', availableFromTurn: 1, text: docB },
      { id: 'doc-c', availableFromTurn: 1, text: docC },
    ],
  });
  assert.equal(sealed.passages.length, 4);
  assert.equal(
    sealed.passages[0].text.trim(),
    'City of Port St. Lucie approved the agreement.',
  );
  assert.equal(
    classifyPropositionAmbiguity(sealed.passages[1].text),
    'ambiguous',
  );
  assert.equal(
    classifyPropositionAmbiguity(sealed.passages[2].text),
    'resolved',
  );
  const props = sealed.passages.map((p) => ({
    id: `prop:${p.id}:0`,
    passageId: p.id,
    documentId: p.documentId,
    text: p.text,
    status: classifyPropositionAmbiguity(p.text),
    turn: p.turn,
  }));
  const planned = planDialecticalPairs(props, sealed.passages, {
    plan: 'B',
    localRadius: 2,
    denseTop: 2,
    crossDocumentTop: 2,
    includeAmbiguous: true,
    maxPlannedPairs: 50,
  });
  assert.ok(planned.candidateBudget.crossDocumentPairs >= 1);
  assert.ok(
    planned.candidatePairs.some(
      ({ from, to }) =>
        (from.includes('doc-b:p1') && to.includes('doc-c:p1')) ||
        (from.includes('doc-c:p1') && to.includes('doc-b:p1')),
    ),
  );
  assert.ok(
    planned.candidatePairs.some(
      ({ from, to }) =>
        from.includes('doc-a:p2') || to.includes('doc-a:p2'),
    ),
  );
});

test('isSubstantiveProposition and purifyDialecticalPropositions prune headers, disclaimers and near-duplicates cleanly', () => {
  assert.equal(isSubstantiveProposition('Florida Senate, 2025 Florida Statutes section 447.303.'), false);
  assert.equal(isSubstantiveProposition('Short stub.'), false);
  assert.equal(
    isSubstantiveProposition(
      'Source-grounded brief of the appropriations and transfer rules for 2026.',
    ),
    false,
  );
  assert.equal(
    isSubstantiveProposition(
      'These proposals are dated working positions that the paper does not adopt as a final rule.',
    ),
    false,
  );
  // Substantive stakeholder letters and verbs like "used" / "rely" / "cannot" must be retained
  assert.equal(
    isSubstantiveProposition(
      'The letter said that mandatory online filing would add work under local conditions.',
    ),
    true,
  );
  assert.equal(
    isSubstantiveProposition(
      'For oil royalties, the proposal used average daily oil prices with a premium.',
    ),
    true,
  );
  assert.equal(
    isSubstantiveProposition(
      'Employers cannot help collect fines, penalties or special assessments.',
    ),
    true,
  );
  const { kept, pruned } = purifyDialecticalPropositions(
    [
      { id: '1', text: 'Short stub.' },
      {
        id: '2',
        text: 'For oil royalties, the proposal used average daily oil prices with a premium.',
      },
      {
        id: '3',
        text: 'For oil royalties, the proposal used average daily oil prices with an adjustment premium.',
      },
      {
        id: '4',
        text: 'Employers cannot help collect fines, penalties or special assessments.',
      },
    ],
    { dedupThreshold: 0.22 },
  );
  assert.deepEqual(
    kept.map(({ id }) => id),
    ['2', '4'],
  );
  assert.deepEqual(
    pruned.map(({ reason }) => reason),
    ['non_substantive', 'near_duplicate'],
  );
});
