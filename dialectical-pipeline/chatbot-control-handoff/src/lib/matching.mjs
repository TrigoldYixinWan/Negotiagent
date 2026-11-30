/**
 * Pure JavaScript Hungarian maximum-weight bipartite matching utility
 * extracted for standalone execution without TypeScript compilation.
 */

export function boundedScore(value) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new Error('Match scores must be in [0,1].');
  }
  return value;
}

export function maximumWeightMatching(matrix, referenceCount, threshold) {
  const rows = matrix.length;
  const size = Math.max(rows, referenceCount);
  if (!size) return [];
  if (size > 200) {
    throw new Error('Evaluation supports at most 200 nodes per mapping stage.');
  }
  for (const row of matrix) {
    if (row.length !== referenceCount) {
      throw new Error('Invalid matching matrix.');
    }
    row.forEach(boundedScore);
  }
  const weight = (i, j) => {
    const s = matrix[i]?.[j] ?? 0;
    return s >= threshold ? s : 0;
  };
  const u = Array(size + 1).fill(0);
  const v = Array(size + 1).fill(0);
  const p = Array(size + 1).fill(0);
  const way = Array(size + 1).fill(0);
  for (let i = 1; i <= size; i++) {
    p[0] = i;
    let j0 = 0;
    const min = Array(size + 1).fill(Infinity);
    const used = Array(size + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= size; j++) {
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
      }
      for (let j = 0; j <= size; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          min[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const matches = [];
  for (let j = 1; j <= size; j++) {
    const i = p[j] - 1;
    const score = weight(i, j - 1);
    if (i >= 0 && i < rows && j <= referenceCount && score > 0) {
      matches.push({ assistantIndex: i, referenceIndex: j - 1, score });
    }
  }
  return matches.sort((a, b) => a.assistantIndex - b.assistantIndex);
}
