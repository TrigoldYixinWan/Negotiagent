import type { ArgumentNode, TopicNode } from '../negotiation-graph';
import { object } from '../negotiation-graph';
import type { ModelAdapter } from './model';
import { CRITIC_PROMPT_VERSION, MATCHER_PROMPT } from './prompts';
import type { ExperimentConfig, Match, StageScore } from './types';

export interface TopicMatcher {
  scoreTopic(a: TopicNode, b: TopicNode): Promise<number>;
}
export interface ArgumentMatcher {
  scoreArgument(a: ArgumentNode, b: ArgumentNode): Promise<number>;
}
export function boundedScore(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  )
    throw new Error('Match scores must be in [0,1].');
  return value;
}
export class DeterministicMatcher implements TopicMatcher, ArgumentMatcher {
  constructor(private readonly synonyms: Record<string, string>) {}
  scoreText(a: string, b: string) {
    const tokens = (value: string) =>
      new Set(
        (value.toLowerCase().match(/[a-z0-9]+/g) || [])
          .filter(
            (word) =>
              ![
                'the',
                'a',
                'an',
                'to',
                'for',
                'of',
                'and',
                'is',
                'by',
              ].includes(word),
          )
          .map((word) => this.synonyms[word] || word),
      );
    const left = tokens(a),
      right = tokens(b);
    if (!left.size || !right.size) return 0;
    const common = [...left].filter((word) => right.has(word)).length;
    return (2 * common) / (left.size + right.size);
  }
  async scoreTopic(a: TopicNode, b: TopicNode) {
    return this.scoreText(a.label, b.label);
  }
  async scoreArgument(a: ArgumentNode, b: ArgumentNode) {
    return this.scoreText(
      [a.claim, ...a.premises, ...a.qualifiers].join(' '),
      [b.claim, ...b.premises, ...b.qualifiers].join(' '),
    );
  }
}
export class ModelNodeMatcher implements TopicMatcher, ArgumentMatcher {
  constructor(
    private readonly model: ModelAdapter,
    private readonly config: ExperimentConfig,
  ) {}
  private async score(kind: string, left: unknown, right: unknown) {
    const result = object(
      await this.model.complete({
        operation: 'node_match',
        promptVersion: CRITIC_PROMPT_VERSION,
        system: MATCHER_PROMPT,
        input: { kind, left, right },
        generation: this.config.generation,
      }),
    );
    return boundedScore(result.score);
  }
  scoreTopic(a: TopicNode, b: TopicNode) {
    return this.score('topic', a, b);
  }
  scoreArgument(a: ArgumentNode, b: ArgumentNode) {
    return this.score('argument', a, b);
  }
}

// Hungarian assignment with zero-weight dummy nodes. Each reference realization earns credit once.
export function maximumWeightMatching(
  matrix: number[][],
  referenceCount: number,
  threshold: number,
): Match[] {
  const rows = matrix.length,
    size = Math.max(rows, referenceCount);
  if (!size) return [];
  if (size > 200)
    throw new Error('Evaluation supports at most 200 nodes per mapping stage.');
  for (const row of matrix) {
    if (row.length !== referenceCount)
      throw new Error('Invalid matching matrix.');
    row.forEach(boundedScore);
  }
  const weight = (i: number, j: number) => {
    const s = matrix[i]?.[j] ?? 0;
    return s >= threshold ? s : 0;
  };
  const u = Array(size + 1).fill(0),
    v = Array(size + 1).fill(0),
    p = Array(size + 1).fill(0),
    way = Array(size + 1).fill(0);
  for (let i = 1; i <= size; i++) {
    p[0] = i;
    let j0 = 0;
    const min = Array(size + 1).fill(Infinity),
      used = Array(size + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity,
        j1 = 0;
      for (let j = 1; j <= size; j++)
        if (!used[j]) {
          const cost = 1 - weight(i0 - 1, j - 1) - u[i0] - v[j];
          if (cost < min[j]) {
            min[j] = cost;
            way[j] = j0;
          }
          if (min[j] < delta) {
            delta = min[j];
            j1 = j;
          }
        }
      for (let j = 0; j <= size; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else min[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const matches: Match[] = [];
  for (let j = 1; j <= size; j++) {
    const i = p[j] - 1;
    const score = weight(i, j - 1);
    if (i >= 0 && i < rows && j <= referenceCount && score > 0)
      matches.push({ assistantIndex: i, referenceIndex: j - 1, score });
  }
  return matches.sort((a, b) => a.assistantIndex - b.assistantIndex);
}

export function stageScore(
  count: number,
  references: { required: boolean; importance: number }[],
  matches: Match[],
): StageScore {
  const total = references
    .filter((r) => r.required)
    .reduce((sum, r) => sum + r.importance, 0);
  const coverage = total
    ? matches.reduce(
        (sum, m) =>
          sum +
          (references[m.referenceIndex].required
            ? m.score * references[m.referenceIndex].importance
            : 0),
        0,
      ) / total
    : 1;
  const precision = count
    ? matches.reduce((sum, m) => sum + m.score, 0) / count
    : total
      ? 0
      : 1;
  return {
    precision,
    coverage,
    fScore:
      precision + coverage
        ? (2 * precision * coverage) / (precision + coverage)
        : 0,
  };
}
