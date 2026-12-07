import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildHotspotDepthChains,
  extractSalientTerms,
  scoreMultiTurnDepthRecall,
  segmentTranscriptTurns,
} from '../dialectical-pipeline/evaluation/multiturn-depth-recall.mjs';
import { scorePreparationDiagnostics } from '../dialectical-pipeline/evaluation/negotiation-prep-replay.mjs';
import { runMultiTurnDepthEvaluation } from '../dialectical-pipeline/experiments/multiturn-depth/run-multiturn-depth-eval.mjs';

test('segmentTranscriptTurns stops topic threads at section boundaries and filters procedural turns', () => {
  const transcript = [
    'Alice: We must require a 20 percent minimum oil royalty at Cushing NYMEX.',
    'Bob: NYMEX Cushing benchmarks inflate royalty costs beyond local lease sales.',
    '<Zakim> ack Bob',
    'Article 2: Reporting Schedule',
    'Carol: Electronic filings and monthly statements use designated formats.',
  ].join('\n');

  const beforeDocuments = [
    {
      id: 'before-doc',
      text: 'The proposal calls for 20 percent minimum royalty using Cushing NYMEX oil benchmarks. Producers argue local lease sales differ from benchmark prices, and monthly electronic statements use designated formats.',
    },
  ];
  const hotspots = [
    {
      id: 'h001',
      label: '20 percent oil royalty at Cushing NYMEX vs local lease sales',
      weight: 3,
      quote: 'We must require a 20 percent minimum oil royalty at Cushing NYMEX.',
    },
  ];

  const { chains } = buildHotspotDepthChains({
    transcript,
    hotspots,
    beforeDocuments,
  });
  assert.equal(chains.length, 1);
  assert.equal(chains[0].maxTopicDepth, 2);
  assert.ok(chains[0].depth2);
  assert.ok(
    chains[0].depth2.beforeDeltaTerms.includes('local') ||
      chains[0].depth2.beforeDeltaTerms.includes('lease'),
  );
  // Repeating T1 terms must not leak into Depth-2 delta terms
  assert.equal(chains[0].depth2.beforeDeltaTerms.includes('nymex'), false);
  // Topic shift after Article 2 prevents Depth-3
  assert.equal(chains[0].depth3, null);
});

test('buildHotspotDepthChains excludes unpredictable live-only terms outside BEFORE documents', () => {
  const transcript = [
    'Union: Health trust funding lacks Sunshine Law minutes and trustee audits.',
    'City: Under health trust trusteeship, a Florida statute legal opinion is needed before transferring public funds after lunch break cafeteria closure.',
  ].join('\n');
  const beforeDocuments = [
    {
      id: 'before',
      text: 'Health trust funding requires compliance with Florida statute and a formal legal opinion before transferring public funds.',
    },
  ];
  const { chains } = buildHotspotDepthChains({
    transcript,
    hotspots: [
      {
        id: 'h001',
        label: 'Health trust Sunshine Law funding',
        weight: 3,
        quote: 'Health trust funding lacks Sunshine Law minutes and trustee audits.',
      },
    ],
    beforeDocuments,
  });
  const delta = chains[0].depth2.beforeDeltaTerms;
  assert.ok(delta.includes('florida') || delta.includes('legal') || delta.includes('opinion'));
  assert.equal(delta.includes('cafeteria'), false);
  assert.equal(delta.includes('lunch'), false);
});

test('Depth-1 equals scorePreparationDiagnostics exactly and Depth-k is monotonically non-increasing', () => {
  const docText =
    'Party A proposed 20 percent oil royalties using NYMEX benchmarks, subject to operator metering and legal opinion verification.';
  const sources = [{ id: 'doc1', text: docText }];
  const hotspots = [
    { id: 'h001', label: '20 percent oil royalties and operator metering', weight: 3 },
    { id: 'h002', label: 'Legal opinion requirement', weight: 2 },
  ];
  const chains = [
    {
      id: 'h001',
      label: hotspots[0].label,
      weight: 3,
      maxTopicDepth: 3,
      t1TermCount: 5,
      depth2: { depth: 2, turnIndex: 1, beforeDeltaTerms: ['operator', 'meter'] },
      depth3: { depth: 3, turnIndex: 2, beforeDeltaTerms: ['legal', 'opinion'] },
    },
    {
      id: 'h002',
      label: hotspots[1].label,
      weight: 2,
      maxTopicDepth: 1,
      t1TermCount: 3,
      depth2: null,
      depth3: null,
    },
  ];

  // p1 hits T1 + Depth-2 ('operator'), fails Depth-3 ('legal'/'opinion');
  // p2 hits T1 + Depth-2 + Depth-3 on h002 (stops at D1 so always survives)
  const q1 = 'Party A proposed 20 percent oil royalties';
  const q2 = 'legal opinion verification';
  const points = [
    {
      id: 'p1',
      text: 'Check 20 percent oil royalties and operator metering obligations.',
      anchors: [
        {
          documentId: 'doc1',
          start: docText.indexOf(q1),
          end: docText.indexOf(q1) + q1.length,
          quote: q1,
        },
      ],
    },
    {
      id: 'p2',
      text: 'Verify legal opinion requirements before commitment.',
      anchors: [
        {
          documentId: 'doc1',
          start: docText.indexOf(q2),
          end: docText.indexOf(q2) + q2.length,
          quote: q2,
        },
      ],
    },
  ];
  const assessments = [
    { id: 'p1', grounded: true, actionable: true },
    { id: 'p2', grounded: true, actionable: true },
  ];
  const hotspotMatches = [
    { atomId: 'p1', hotspotId: 'h001', score: 1 },
    { atomId: 'p2', hotspotId: 'h002', score: 1 },
  ];

  const baseline = scorePreparationDiagnostics({
    points,
    content: points.map((p) => p.text).join('\n\n'),
    sources,
    reference: { hotspots, assessments, hotspotMatches },
  });
  const depthScore = scoreMultiTurnDepthRecall({
    points,
    hotspots,
    chains,
    assessments,
    hotspotMatches,
    sources,
    scope: 'full_with_citations',
    gate: 'standard',
  });

  assert.equal(
    depthScore.overall.depth1.weightedRecall,
    Number(baseline.hotspotCoverage.weightedRecall.toFixed(4)),
  );
  assert.equal(
    depthScore.overall.depth1.f1,
    Number(baseline.hotspotCoverage.f1.toFixed(4)),
  );
  assert.ok(
    depthScore.overall.depth1.weightedRecall >= depthScore.overall.depth2.weightedRecall &&
      depthScore.overall.depth2.weightedRecall >= depthScore.overall.depth3.weightedRecall,
  );
  // h001 passes Depth-2 ('operator') -> p1 survives D2; fails Depth-3 ('legal'/'opinion') -> p1 drops at D3 while p2 (h002, D1-only) stays
  assert.equal(depthScore.overall.depth1.matched, 2);
  assert.equal(depthScore.overall.depth2.matched, 2);
  assert.equal(depthScore.overall.depth3.matched, 1);
  assert.equal(depthScore.meanAchievedDepthOnMatched, 2.5);
});

test('runMultiTurnDepthEvaluation reproduces 0 Depth-1 parity diff across frozen repo results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'multiturn-depth-check-'));
  try {
    const report = await runMultiTurnDepthEvaluation({ outputDir: dir });
    assert.equal(report.parityMaxDiff, 0);
    assert.ok(report.parityChecksCount >= 50);
    assert.ok(report.slices.train3['dialectical:graph_only_purified']['full_with_citations:standard'].depth2.f1 > 0.15);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
