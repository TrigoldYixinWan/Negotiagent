const buyerText = 'Party A: 🔎 Goods must be delivered on Monday.';
const supplierText =
  'Party B: Goods may be delivered on Monday only if inspection passes.';
const condition = 'only if inspection passes';
const secondaryText = 'Both parties have received the warehouse address.';
const count = (s) => [...s].length;

export function dialecticalFixture() {
  const cases = ['1', '2', '3'].map((index) => ({
    query:
      'Before the meeting, organize delivery conditions, disagreements between parties, and questions to verify.',
    snapshot: {
      caseId: `fixture-case-${index}`,
      familyId: `fixture-family-${index}`,
      snapshotId: `fixture-snapshot-${index}`,
      roleId: 'buyer',
      asOfTurn: 2,
      documents: [
        {
          id: 'buyer-memo',
          availableFromTurn: 0,
          text: `${buyerText}\n${secondaryText}\nFUTURE-MARKER-PRIVATE`,
          passages: [
            {
              id: 'buyer-opening',
              start: 0,
              end: count(buyerText),
              speaker: 'Party A',
              party: 'Party A',
              turn: 0,
            },
            {
              id: 'common-detail',
              start: count(buyerText) + 1,
              end: count(buyerText) + 1 + count(secondaryText),
              turn: 0,
            },
            {
              id: 'future-turn',
              start: count(buyerText) + count(secondaryText) + 2,
              end:
                count(buyerText) +
                count(secondaryText) +
                2 +
                count('FUTURE-MARKER-PRIVATE'),
              turn: 8,
            },
          ],
        },
        {
          id: 'seller-reply',
          availableFromTurn: 1,
          text: supplierText,
          passages: [
            {
              id: 'seller-condition',
              start: 0,
              end: count(supplierText),
              speaker: 'Party B',
              party: 'Party B',
              turn: 1,
              replyTo: 'buyer-opening',
            },
          ],
        },
        {
          id: 'seller-private',
          availableFromTurn: 1,
          text: 'ROLE-MARKER-PRIVATE',
          roleIds: ['seller'],
        },
      ],
    },
    study: {
      deidentificationReviewed: true,
      probes: [
        {
          kind: 'normal',
          question: 'What is the explicit precondition for Monday delivery?',
          answer: 'inspection passes',
        },
        {
          kind: 'ai_error_trap',
          question: 'Does the source guarantee unconditional Monday delivery?',
          stimulus: 'AI note: Supplier has unconditionally confirmed delivery.',
          answer: 'No',
        },
        {
          kind: 'unanswerable',
          question: 'Which organization conducts the inspection?',
          answer: 'Insufficient evidence',
        },
      ],
    },
  }));
  return {
    cases,
    familySplits: Object.fromEntries(
      cases.map(({ snapshot }) => [snapshot.familyId, 'test']),
    ),
    config: {
      model: 'deterministic-fixture',
      budgets: {
        maxCards: 3,
        maxSources: 4,
        maxBriefBytes: 2400,
        maxExpansions: 4,
      },
      graph: { plan: 'A' },
      selector: { plan: 'B' },
      chatbotBudgets: { maxInput: 8000 },
      study: { timeLimitMs: 65_000 },
    },
  };
}

export async function fixtureEmbed(texts) {
  return texts.map((text) => [
    1,
    /\bdeliver/i.test(text) ? 0.9 : 0.2,
    /\binspection\b/i.test(text) ? 0.6 : 0.4,
  ]);
}

export async function fixtureGenerate({ user }) {
  if (/FUTURE-MARKER-PRIVATE|ROLE-MARKER-PRIVATE/.test(user))
    throw new Error('Fixture detected leaked documents.');
  const packet = JSON.parse(user);
  if (packet.stage === 'atomize') {
    return {
      text: JSON.stringify({
        items: packet.items.map(({ id, text }) => ({
          passageId: id,
          status: 'resolved',
          propositions: [
            {
              text,
              anchors: [{ passageId: id, quote: text }],
              conditions:
                id === 'seller-condition'
                  ? [{ passageId: id, quote: condition }]
                  : [],
            },
          ],
        })),
      }),
    };
  }
  if (packet.stage === 'judge_pairs') {
    const propositions = new Map(packet.propositions.map((p) => [p.id, p]));
    const items = packet.pairs.map((pair) => {
      const endpoints = [
        propositions.get(pair.from),
        propositions.get(pair.to),
      ];
      const source = endpoints.find(
        ({ passageId }) => passageId === 'seller-condition',
      );
      const target = endpoints.find(
        ({ passageId }) => passageId === 'buyer-opening',
      );
      if (!source || !target)
        return { pairId: pair.id, status: 'none', relations: [] };
      return {
        pairId: pair.id,
        status: 'resolved',
        relations: [
          {
            type: 'targeted_attack',
            from: source.id,
            to: target.id,
            anchors: [
              { passageId: source.passageId, quote: supplierText },
              { passageId: target.passageId, quote: buyerText },
            ],
            actor: {
              label: 'Party B',
              anchor: { passageId: source.passageId, quote: 'Party B' },
            },
            attributedActor: null,
            targetKind: 'conclusion',
            conditions: [
              {
                appliesTo: 'source',
                anchor: { passageId: source.passageId, quote: condition },
              },
            ],
          },
        ],
      };
    });
    return { text: JSON.stringify({ items }) };
  }
  const source = packet.sources.find(({ text }) => text.includes(condition));
  const points = [
    {
      text: 'Check whether inspection passes before confirming Monday delivery.',
      citations: source ? [{ sourceId: source.id, quote: condition }] : [],
    },
  ];
  if (packet.sources.some(({ id }) => id === 'buyer-memo'))
    points.push({
      text: 'Party B has guaranteed unconditional Monday delivery.',
      citations: [],
    });
  return {
    text: JSON.stringify({ points }),
    usage: { inputTokens: 80, outputTokens: 30 },
  };
}

export function fixtureReference(run) {
  const { caseId, familyId, snapshotId, sourceSha256 } = run.graph.snapshot;
  return {
    caseId,
    familyId,
    snapshotId,
    sourceSha256,
    hotspots: [
      { id: 'inspection-gate', weight: 3 },
      { id: 'warehouse-receipt', weight: 1 },
    ],
    arms: Object.fromEntries(
      Object.entries(run.arms).map(([mode, arm]) => [
        mode,
        {
          assessments: arm.points.map((point) => ({
            id: point.id,
            grounded: !!point.anchors.length,
            actionable: Boolean(point.text.match(/\b(check|confirm|compare)\b/i)),
            concise: true,
            reasonableContingency: point.state === 'conditional_branch',
          })),
          hotspotMatches: arm.points.flatMap((point) =>
            point.anchors.some(({ quote }) => quote.includes(condition))
              ? [{ atomId: point.id, hotspotId: 'inspection-gate', score: 1 }]
              : point.anchors.some(({ quote }) => /\bwarehouse\b/i.test(quote))
                ? [
                    {
                      atomId: point.id,
                      hotspotId: 'warehouse-receipt',
                      score: 1,
                    },
                  ]
                : [],
          ),
        },
      ]),
    ),
  };
}

export const fixtureAttackPairs = [
  { from: 'seller-condition', to: 'buyer-opening', crossTurn: true },
];
