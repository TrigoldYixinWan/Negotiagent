import { maximumWeightMatching } from '../../lib/sandbox/matching.ts';

const stopWords = new Set([
  'a', 'about', 'above', 'actually', 'added', 'after', 'again', 'against', 'agreed',
  'agrees', 'all', 'also', 'although', 'among', 'an', 'and', 'another', 'any',
  'anyone', 'anything', 'are', 'around', 'as', 'ask', 'asked', 'asking', 'asks',
  'at', 'back', 'be', 'because', 'been', 'before', 'being', 'below', 'between',
  'both', 'but', 'by', 'called', 'came', 'can', 'cannot', 'could', 'committee',
  'comment', 'commented', 'comments', 'continued', 'could', 'did', 'discuss',
  'discussed', 'discussion', 'do', 'does', 'doing', 'done', 'down', 'draft',
  'during', 'each', 'either', 'else', 'end', 'enough', 'even', 'every', 'everyone',
  'example', 'explained', 'few', 'first', 'for', 'found', 'from', 'further',
  'general', 'get', 'give', 'given', 'going', 'good', 'got', 'group', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him',
  'himself', 'his', 'how', 'however', 'i', 'if', 'in', 'indicated', 'inquired',
  'into', 'is', 'it', 'its', 'itself', 'just', 'keep', 'kind', 'know', 'last',
  'later', 'least', 'less', 'like', 'likely', 'look', 'looking', 'made', 'make',
  'makes', 'many', 'may', 'maybe', 'me', 'mean', 'meeting', 'member', 'members',
  'might', 'minutes', 'more', 'most', 'much', 'must', 'my', 'myself', 'need',
  'needed', 'needs', 'neither', 'never', 'new', 'next', 'no', 'none', 'nor',
  'not', 'noted', 'notes', 'now', 'number', 'of', 'off', 'often', 'on', 'once',
  'one', 'only', 'open', 'or', 'other', 'others', 'our', 'ours', 'out', 'over',
  'own', 'part', 'people', 'perhaps', 'point', 'points', 'possible', 'prefer',
  'present', 'presented', 'proposed', 'provides', 'question', 'questions', 'quite',
  'rather', 'really', 'regarding', 'replied', 'reported', 'requested', 'responded',
  'said', 'same', 'say', 'saying', 'says', 'see', 'seem', 'seemed', 'seems',
  'several', 'shall', 'she', 'should', 'show', 'since', 'so', 'some', 'someone',
  'something', 'sometimes', 'soon', 'specifically', 'stated', 'states', 'still',
  'such', 'suggest', 'suggested', 'summary', 'sure', 'take', 'taken', 'taking',
  'talk', 'talking', 'tell', 'than', 'that', 'the', 'their', 'theirs', 'them',
  'themselves', 'then', 'there', 'these', 'they', 'thing', 'things', 'think',
  'thinking', 'this', 'those', 'though', 'three', 'through', 'thus', 'time', 'to',
  'today', 'too', 'two', 'under', 'until', 'up', 'upon', 'us', 'use', 'used',
  'using', 'various', 'very', 'want', 'wanted', 'wants', 'was', 'way', 'ways',
  'we', 'well', 'were', 'what', 'when', 'where', 'whether', 'which', 'while',
  'who', 'whom', 'whose', 'why', 'will', 'with', 'within', 'without', 'would',
  'wrote', 'yes', 'yet', 'you', 'your', 'yours',
]);

export function stemWord(token) {
  if (!/^[a-z]+$/u.test(token)) return token;
  if (token.length >= 5) {
    return token.replace(/(?:ings?|ations?|ments?|ies|ied|ed|es|s)$/u, (m) =>
      m === 'ies' || m === 'ied' ? 'y' : '',
    );
  }
  if (token.length === 4 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

/** Extract normalized domain salient stems, identifiers, and numeric tokens. */
export function extractSalientTerms(text) {
  const normalized = String(text ?? '')
    .normalize('NFKC')
    .toLowerCase();
  const terms = new Set();

  // Structural identifiers and numeric expressions
  for (const m of normalized.match(
    /\b(?:part\s+[ivx0-9]+|section\s+\d+(?:\.\d+)*|article\s+\d+(?:\.\d+)*|form\s+[a-z0-9-]+|\d+(?:\.\d+)?%|\$?\d+(?:[.,]\d+)*)\b/gu,
  ) ?? []) {
    terms.add(m.replace(/\s+/gu, ' ').trim());
  }

  // Word and alphanumeric stems
  for (const raw of normalized.match(/[a-z0-9]+(?:-[a-z0-9]+)*/gu) ?? []) {
    if (stopWords.has(raw)) continue;
    const stemmed = stemWord(raw);
    if (stopWords.has(stemmed)) continue;
    if (/\d/u.test(stemmed) || stemmed.length >= 3) {
      terms.add(stemmed);
    }
  }
  return terms;
}

const sectionBoundaryRe =
  /^(?:#{1,6}\s+\S|article\s+\d+|section\s+\d+|§+\s*\d+|topic:|agenda\b|consensus\s+agreements\b|action\s+items\b|next\s+steps\b)/iu;

const speakerOrBulletStartRe =
  /^(?:<[a-z0-9_.-]+>|[a-z][a-z .,'-]{1,36}:(?:\s|$)|(?:attorney|mr\.|ms\.|mrs\.|dr\.|chair|jg|rb|union|county)\s+[a-z0-9_-]*|[¢•●▪*\-]\s+|\d{1,2}\.\s+)/iu;

function isProceduralTurn(text, terms) {
  if (terms.size < 4) return true;
  if (/^<(?:zakim|trackbot|scribe)\b/iu.test(text.trim())) return true;
  if (
    /\b(?:call\s+to\s+order|roll\s+call|present\s+for|scribe\s+volunteer|power\s+back)\b/iu.test(
      text,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Segment heterogeneous official transcripts (IRC logs, OCR double-spaced PDFs,
 * Markdown summaries, wrapped minutes) into ordered turns with hard topic boundaries.
 */
export function segmentTranscriptTurns(transcript) {
  const rawText = String(transcript ?? '');
  const lines = rawText.split(/\r?\n|\f/u);
  const turns = [];

  let cursor = 0;
  let buffer = [];
  let bufferStart = 0;
  let bufferBoundary = false;

  const flush = () => {
    const joined = buffer.join('\n').trim();
    if (joined) {
      const terms = extractSalientTerms(joined);
      turns.push({
        index: turns.length,
        start: bufferStart,
        end: cursor,
        text: joined,
        terms,
        isSectionBoundary: bufferBoundary,
        isProcedural: isProceduralTurn(joined, terms),
      });
    }
    buffer = [];
    bufferBoundary = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const lineEnd = cursor + line.length + 1;
    if (!trimmed) {
      if (buffer.length) flush();
      cursor = lineEnd;
      continue;
    }

    const hitsBoundary = sectionBoundaryRe.test(trimmed);
    const hitsSpeaker = speakerOrBulletStartRe.test(trimmed);
    const currentLen = buffer.reduce((sum, l) => sum + l.length, 0);
    const prevEndedSentence =
      buffer.length > 0 && /[.?!]["”']?$/u.test(buffer[buffer.length - 1].trim());

    if (
      buffer.length &&
      (hitsBoundary ||
        hitsSpeaker ||
        (currentLen >= 260 && prevEndedSentence) ||
        currentLen >= 520)
    ) {
      flush();
    }

    if (!buffer.length) {
      bufferStart = cursor;
      bufferBoundary = hitsBoundary;
    }
    buffer.push(line);
    cursor = lineEnd;
  }
  flush();
  return turns;
}

function locateQuoteSpan(transcript, quote) {
  const exact = transcript.indexOf(quote);
  if (exact >= 0) {
    return { start: exact, end: exact + quote.length };
  }
  const pattern = String(quote ?? '')
    .trim()
    .split(/\s+/u)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  if (!pattern) return null;
  const match = transcript.match(new RegExp(pattern, 'u'));
  if (!match || match.index === undefined) return null;
  return { start: match.index, end: match.index + match[0].length };
}

function shareTopic(candidateTerms, anchorTerms) {
  let overlap = 0;
  let longestShared = 0;
  for (const term of candidateTerms) {
    if (anchorTerms.has(term)) {
      overlap += 1;
      if (term.length > longestShared) longestShared = term.length;
    }
  }
  const minSize = Math.max(1, Math.min(candidateTerms.size, anchorTerms.size));
  const overlapCoeff = overlap / minSize;
  return (
    overlap >= 2 ||
    (overlap >= 1 && longestShared >= 5 && overlapCoeff >= 0.12)
  );
}

/**
 * Construct same-topic follow-up chains `T1 -> T2 -> T3` anchored at each frozen hotspot,
 * keeping only novel delta terms reachable from BEFORE documents.
 */
export function buildHotspotDepthChains({
  transcript,
  hotspots,
  beforeDocuments,
  maxDepth = 3,
  lookaheadTurns = 6,
  minDeltaTerms = 2,
}) {
  const beforeTerms = new Set();
  for (const doc of beforeDocuments ?? []) {
    for (const term of extractSalientTerms(doc?.text ?? '')) {
      beforeTerms.add(term);
    }
  }

  const turns = segmentTranscriptTurns(transcript);
  const chains = [];

  for (const hotspot of hotspots) {
    const span = locateQuoteSpan(transcript, hotspot.quote);
    const quoteTerms = extractSalientTerms(hotspot.quote);
    let seedIndices = [];
    if (span) {
      seedIndices = turns
        .filter((t) => t.end > span.start && t.start < span.end)
        .map((t) => t.index);
    }
    if (!seedIndices.length && quoteTerms.size) {
      let bestIdx = -1;
      let bestScore = 0;
      for (const turn of turns) {
        let hits = 0;
        for (const term of quoteTerms) {
          if (turn.terms.has(term)) hits += 1;
        }
        if (hits > bestScore) {
          bestScore = hits;
          bestIdx = turn.index;
        }
      }
      if (bestIdx >= 0 && bestScore > 0) seedIndices = [bestIdx];
    }

    const t1EndIdx = seedIndices.length ? Math.max(...seedIndices) : -1;
    const accumulatedTerms = new Set(quoteTerms);
    if (t1EndIdx >= 0) {
      for (const idx of seedIndices) {
        for (const term of turns[idx].terms) accumulatedTerms.add(term);
      }
    }

    const followUps = [];
    if (t1EndIdx >= 0) {
      let consecutiveOffTopic = 0;
      const limit = Math.min(turns.length, t1EndIdx + 1 + lookaheadTurns);
      for (let i = t1EndIdx + 1; i < limit; i++) {
        if (followUps.length >= maxDepth - 1) break;
        const candidate = turns[i];
        if (candidate.isSectionBoundary) break;
        if (candidate.isProcedural) continue;

        if (!shareTopic(candidate.terms, accumulatedTerms)) {
          consecutiveOffTopic += 1;
          if (consecutiveOffTopic >= 2) break;
          continue;
        }
        consecutiveOffTopic = 0;

        const rawDelta = [];
        const beforeDelta = [];
        for (const term of candidate.terms) {
          if (!accumulatedTerms.has(term)) {
            rawDelta.push(term);
            if (beforeTerms.has(term)) {
              beforeDelta.push(term);
            }
          }
        }
        for (const term of candidate.terms) accumulatedTerms.add(term);

        if (beforeDelta.length >= minDeltaTerms) {
          followUps.push({
            depth: followUps.length + 2,
            turnIndex: candidate.index,
            rawDeltaCount: rawDelta.length,
            beforeDeltaTerms: beforeDelta.sort(),
            textSnippet: candidate.text.slice(0, 260),
          });
        }
      }
    }

    chains.push({
      id: hotspot.id,
      label: hotspot.label,
      weight: hotspot.weight,
      maxTopicDepth: 1 + followUps.length,
      t1TermCount: accumulatedTerms.size,
      depth2: followUps.find((f) => f.depth === 2) ?? null,
      depth3: followUps.find((f) => f.depth === 3) ?? null,
    });
  }

  return {
    turnCount: turns.length,
    beforeTermCount: beforeTerms.size,
    chains,
  };
}

function pointIsValid(point, sourceText) {
  const validAnchor = (anchor) => {
    const text = sourceText.get(anchor?.documentId);
    return (
      Boolean(text) &&
      Number.isSafeInteger(anchor.start) &&
      Number.isSafeInteger(anchor.end) &&
      anchor.start >= 0 &&
      anchor.end > anchor.start &&
      anchor.end <= text.length &&
      text.slice(anchor.start, anchor.end).join('') === anchor.quote
    );
  };
  let invalid = Boolean(point.invalidCitations);
  let locatable = false;
  for (const anchor of point.anchors ?? []) {
    if (!validAnchor(anchor)) {
      invalid = true;
      continue;
    }
    locatable = true;
  }
  return !invalid && locatable;
}

function satisfiesFollowUpGate(pointTerms, deltaTerms, gate) {
  if (!deltaTerms?.length) return true;
  let hits = 0;
  for (const term of deltaTerms) {
    if (pointTerms.has(term)) hits += 1;
  }
  if (gate === 'strict') {
    const threshold = Math.min(
      deltaTerms.length,
      Math.max(2, Math.ceil(deltaTerms.length * 0.25)),
    );
    return hits >= threshold;
  }
  return hits >= 1;
}

function scoreAtDepth({
  depth,
  coveragePoints,
  pointTermSets,
  hotspots,
  chainById,
  allowedMatches,
  gate,
}) {
  if (!hotspots.length) {
    return {
      depth,
      matched: 0,
      referenceCount: 0,
      displayedCount: coveragePoints.length,
      plainRecall: 0,
      weightedRecall: 0,
      precision: 0,
      f1: 0,
      cardPrecision: 0,
      cardF1: 0,
    };
  }
  const scale = Math.max(...hotspots.map(({ weight }) => weight));
  const totalScaledWeight = hotspots.reduce(
    (sum, { weight }) => sum + weight / scale,
    0,
  );

  const matrix = coveragePoints.map((point) => {
    const terms = pointTermSets.get(point.id);
    return hotspots.map(({ id: hotspotId, weight }) => {
      if (
        point.grounded !== true ||
        allowedMatches.get(JSON.stringify([point.id, hotspotId])) !== 1
      ) {
        return 0;
      }
      const chain = chainById.get(hotspotId);
      if (depth >= 2 && chain?.depth2) {
        if (
          !satisfiesFollowUpGate(terms, chain.depth2.beforeDeltaTerms, gate)
        ) {
          return 0;
        }
      }
      if (depth >= 3 && chain?.depth3) {
        if (
          !satisfiesFollowUpGate(terms, chain.depth3.beforeDeltaTerms, gate)
        ) {
          return 0;
        }
      }
      return weight / scale;
    });
  });

  const links = maximumWeightMatching(
    matrix,
    hotspots.length,
    Number.MIN_VALUE,
  );
  const precision = coveragePoints.length
    ? links.length / coveragePoints.length
    : 0;
  const plainRecall = links.length / hotspots.length;
  const weightedRecall = totalScaledWeight
    ? links.reduce((sum, { score }) => sum + score, 0) / totalScaledWeight
    : 0;
  const f1 =
    precision + weightedRecall
      ? (2 * precision * weightedRecall) / (precision + weightedRecall)
      : 0;

  const cardIds = [...new Set(coveragePoints.map((p) => p.cardId ?? p.id))];
  const cardPrecision = cardIds.length
    ? Math.min(cardIds.length, links.length) / cardIds.length
    : 0;
  const cardF1 =
    cardPrecision + weightedRecall
      ? (2 * cardPrecision * weightedRecall) / (cardPrecision + weightedRecall)
      : 0;

  return {
    depth,
    matched: links.length,
    referenceCount: hotspots.length,
    displayedCount: coveragePoints.length,
    cardCount: cardIds.length,
    plainRecall: Number(plainRecall.toFixed(4)),
    weightedRecall: Number(weightedRecall.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    cardPrecision: Number(cardPrecision.toFixed(4)),
    cardF1: Number(cardF1.toFixed(4)),
    matchedHotspotIds: links.map(({ referenceIndex }) => hotspots[referenceIndex].id),
  };
}

/**
 * Evaluate progressive Depth-1 / Depth-2 / Depth-3 recall & F1 over any frozen arm's
 * displayed points using zero LLM calls and zero retraining.
 */
export function scoreMultiTurnDepthRecall({
  points,
  hotspots,
  chains,
  assessments,
  hotspotMatches,
  sources,
  hotspotScope = 'substantive',
  scope = 'full_with_citations',
  gate = 'standard',
}) {
  const sourceText = new Map(
    (sources ?? []).map(({ id, text }) => [id, [...text]]),
  );
  const ratings = new Map((assessments ?? []).map((r) => [r.id, r]));
  const allowedMatches = new Map();
  for (const row of hotspotMatches ?? []) {
    allowedMatches.set(JSON.stringify([row.atomId, row.hotspotId]), row.score);
  }

  const judged = (points ?? []).map((point) => {
    const valid = pointIsValid(point, sourceText);
    const rating = ratings.get(point.id);
    const grounded = !valid ? false : rating?.grounded === true;
    const textForTerms =
      scope === 'text_only'
        ? String(point.text ?? '')
        : [
            String(point.text ?? ''),
            ...(point.anchors ?? []).map((a) => String(a?.quote ?? '')),
          ].join('\n');
    return {
      ...point,
      grounded,
      terms: extractSalientTerms(textForTerms),
    };
  });

  const coveragePoints =
    hotspotScope === 'substantive'
      ? judged.filter((p) => !p.isGenericPrompt)
      : judged;
  const pointTermSets = new Map(coveragePoints.map((p) => [p.id, p.terms]));
  const chainById = new Map((chains ?? []).map((c) => [c.id, c]));

  const overall = {};
  for (const depth of [1, 2, 3]) {
    overall[`depth${depth}`] = scoreAtDepth({
      depth,
      coveragePoints,
      pointTermSets,
      hotspots,
      chainById,
      allowedMatches,
      gate,
    });
  }

  const d1W = overall.depth1.weightedRecall;
  overall.retention = {
    depth2VsDepth1Weighted: d1W > 0 ? Number((overall.depth2.weightedRecall / d1W).toFixed(4)) : null,
    depth3VsDepth1Weighted: d1W > 0 ? Number((overall.depth3.weightedRecall / d1W).toFixed(4)) : null,
    depth2VsDepth1F1:
      overall.depth1.f1 > 0 ? Number((overall.depth2.f1 / overall.depth1.f1).toFixed(4)) : null,
    depth3VsDepth1F1:
      overall.depth1.f1 > 0 ? Number((overall.depth3.f1 / overall.depth1.f1).toFixed(4)) : null,
  };

  // Evaluate survival rate specifically on the subset of hotspots that actually stay on-topic >= 2 turns
  const multiTurnHotspots = hotspots.filter(
    (h) => (chainById.get(h.id)?.maxTopicDepth ?? 1) >= 2,
  );
  const d1Multi = scoreAtDepth({
    depth: 1,
    coveragePoints,
    pointTermSets,
    hotspots: multiTurnHotspots,
    chainById,
    allowedMatches,
    gate,
  });
  const d2Multi = scoreAtDepth({
    depth: 2,
    coveragePoints,
    pointTermSets,
    hotspots: multiTurnHotspots,
    chainById,
    allowedMatches,
    gate,
  });
  const d3Multi = scoreAtDepth({
    depth: 3,
    coveragePoints,
    pointTermSets,
    hotspots: multiTurnHotspots,
    chainById,
    allowedMatches,
    gate,
  });

  // Mean achieved depth among hotspots matched at Depth-1
  const d1Set = new Set(overall.depth1.matchedHotspotIds);
  const d2Set = new Set(overall.depth2.matchedHotspotIds);
  const d3Set = new Set(overall.depth3.matchedHotspotIds);
  let totalDepthSum = 0;
  for (const hId of d1Set) {
    let achieved = 1;
    if (d2Set.has(hId)) {
      achieved = 2;
      if (d3Set.has(hId)) achieved = 3;
    }
    totalDepthSum += achieved;
  }

  return {
    scope,
    gate,
    overall,
    multiTurnSubset: {
      hotspotCount: multiTurnHotspots.length,
      depth1WeightedRecall: d1Multi.weightedRecall,
      depth2WeightedRecall: d2Multi.weightedRecall,
      depth3WeightedRecall: d3Multi.weightedRecall,
      depth2SurvivalGivenD1:
        d1Multi.matched > 0
          ? Number((d2Multi.matched / d1Multi.matched).toFixed(4))
          : null,
      depth3SurvivalGivenD1:
        d1Multi.matched > 0
          ? Number((d3Multi.matched / d1Multi.matched).toFixed(4))
          : null,
    },
    meanAchievedDepthOnMatched: d1Set.size
      ? Number((totalDepthSum / d1Set.size).toFixed(4))
      : null,
  };
}
