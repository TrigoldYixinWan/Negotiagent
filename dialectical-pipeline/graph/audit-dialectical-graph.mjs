import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import {
  auditDialecticalCandidateRecall,
  auditDialecticalClaims,
} from './dialectical-graph.mjs';

export async function main() {
  const { values } = parseArgs({
    options: {
      graph: { type: 'string' },
      gold: { type: 'string' },
      threshold: { type: 'string' },
      'claim-reviews': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: node dialectical-pipeline/graph/audit-dialectical-graph.mjs --graph GRAPH_JSON --gold ANNOTATED_PAIRS_JSON [--threshold 0.85 --claim-reviews AUDITS_JSON]',
    );
    return;
  }
  if (!values.graph || !values.gold)
    throw new Error('Pass a graph and independently annotated gold pairs.');
  const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
  const [graph, gold, reviewers] = await Promise.all([
    readJson(values.graph),
    readJson(values.gold),
    values['claim-reviews'] ? readJson(values['claim-reviews']) : undefined,
  ]);
  const candidateRecall = auditDialecticalCandidateRecall(
    graph,
    gold.pairs ?? gold,
    {
      threshold:
        values.threshold === undefined ? 0.85 : Number(values.threshold),
    },
  );
  console.log(
    JSON.stringify(
      { candidateRecall, claims: auditDialecticalClaims(graph, reviewers) },
      null,
      2,
    ),
  );
  if (!candidateRecall.passed) process.exitCode = 2;
}

await runCli(import.meta.url, main);
