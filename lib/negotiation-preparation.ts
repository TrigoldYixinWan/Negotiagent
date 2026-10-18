import {
  buildPreparationCorpusFromDocuments,
  loadPreparationCorpus,
  PreparationScopeError,
  retrieveOriginalSources,
  retrieveOriginalSourcesFromCorpus,
  type PreparationDocument,
  type PreparationDocumentBatch,
  type PreparationCorpus,
} from './bulk-context';
import type { RagSource } from './document-types';
import { resolveLlmConfig, type LlmConfig } from './llm-config';
import { requestLlmJson as callModel } from './llm-client';
import {
  PROCESS_STAGES,
  type NegotiationBrief,
  type PreparedModuleItem,
  type PreparedModules,
} from './live-session';
import {
  COORDINATION_SYSTEM,
  OWNER_BATCH_SYSTEM,
  OWNER_SYNTHESIS_SYSTEM,
  PREPARATION_PROMPT_VERSION,
  PUBLIC_BATCH_SYSTEM,
  PUBLIC_SYNTHESIS_SYSTEM,
  moduleSystemPrompt,
} from './negotiation-preparation-prompt';

type PreparationModelInput = {
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  workspaceMode?: 'cloud' | 'local';
  workspaceDocuments?: PreparationDocument[];
};

type BatchAnalysis = {
  batchIndex: number;
  documentIds: string[];
  visibility: 'public' | 'only_me';
  extracted: Record<string, string[]>;
};

type AnalyzedSituation = Record<string, string[]>;

type ModuleKey = keyof PreparedModules;

export type NegotiationPreparationResult = {
  corpus: PreparationCorpus;
  brief: NegotiationBrief;
  modules: PreparedModules;
  sources: RagSource[];
  moduleSources: Record<ModuleKey, RagSource[]>;
  model: string | null;
  fallbackUsed: boolean;
  promptVersion: string;
};

const MODULE_QUERIES: Record<ModuleKey, string> = {
  process:
    'negotiation mandate authority objectives interests constraints leverage BATNA alternatives risks approvals commitments and closing requirements',
  agenda:
    'meeting agenda chronology timing milestones decision makers approvals open issues deadlines and commitments',
  goals:
    'negotiation objectives success criteria priorities reservation point BATNA constraints risks and required commitments',
  techniques:
    'counterparty interests objections communication risks concessions conditional trades evidence gaps and de-escalation',
};

function cleanStrings(value: unknown, limit = 12, length = 500) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, length))
    .filter(Boolean)
    .slice(0, limit);
}

function cleanField(value: unknown, length: number) {
  return typeof value === 'string' ? value.trim().slice(0, length) : '';
}

function normalizedBrief(
  value: Record<string, unknown> | null,
): NegotiationBrief {
  const issuePlan = Array.isArray(value?.issuePlan)
    ? value.issuePlan
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object',
        )
        .map((item) => {
          const stage = cleanField(item.stage, 20).toLowerCase();
          return {
            issue: cleanField(item.issue, 200),
            priority: Math.max(
              1,
              Math.min(5, Math.round(Number(item.priority) || 5)),
            ),
            publicBasis: cleanField(item.publicBasis, 500),
            ownerGoal: cleanField(item.ownerGoal, 500),
            stage: PROCESS_STAGES.some((step) => step.id === stage)
              ? stage
              : 'explore',
            nextAction: cleanField(item.nextAction, 500),
            disclosure: cleanField(item.disclosure, 300),
          };
        })
        .filter((item) => item.issue && item.nextAction)
        .sort((left, right) => left.priority - right.priority)
        .slice(0, 16)
    : [];
  return {
    executiveSummary: cleanStrings(value?.executiveSummary, 8, 700),
    publicSituation: cleanStrings(value?.publicSituation, 12, 700),
    ownerPosition: cleanStrings(value?.ownerPosition, 12, 700),
    disclosureBoundaries: cleanStrings(value?.disclosureBoundaries, 12, 700),
    issuePlan,
    parties: cleanStrings(value?.parties),
    objectives: cleanStrings(value?.objectives),
    interests: cleanStrings(value?.interests),
    constraints: cleanStrings(value?.constraints),
    leverage: cleanStrings(value?.leverage),
    alternatives: cleanStrings(value?.alternatives),
    risks: cleanStrings(value?.risks),
    evidenceGaps: cleanStrings(value?.evidenceGaps),
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  work: (item: T, index: number) => Promise<R>,
) {
  const results = Array.from({ length: items.length }) as R[];
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, items.length)) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await work(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

const PUBLIC_FIELDS = [
  'facts',
  'parties',
  'issues',
  'timeline',
  'counterpartInterests',
  'constraints',
  'risks',
  'evidenceGaps',
] as const;
const OWNER_FIELDS = [
  'ownerPosition',
  'objectives',
  'priorities',
  'limits',
  'leverage',
  'alternatives',
  'possibleTrades',
  'risks',
  'disclosureBoundaries',
  'evidenceGaps',
] as const;

function extractAnalysis(
  value: Record<string, unknown> | null,
  fields: readonly string[],
  stage: string,
): AnalyzedSituation {
  if (!value) throw new Error(`${stage} did not return valid JSON.`);
  const extracted = Object.fromEntries(
    fields.map((field) => [field, cleanStrings(value[field], 24, 700)]),
  ) as AnalyzedSituation;
  if (!fields.some((field) => extracted[field].length)) {
    throw new Error(`${stage} did not return structured evidence.`);
  }
  return extracted;
}

async function analyzeBatches(
  config: LlmConfig,
  batches: PreparationDocumentBatch[],
  visibility: 'public' | 'only_me',
) {
  const fields = visibility === 'public' ? PUBLIC_FIELDS : OWNER_FIELDS;
  return mapWithConcurrency(batches, 3, async (batch) => {
    if (batch.visibility !== visibility) {
      throw new Error('Preparation visibility groups were mixed.');
    }
    const content = await callModel(config, {
      stage: `${visibility} batch ${batch.batchIndex + 1}`,
      maxTokens: 1_800,
      system:
        visibility === 'public' ? PUBLIC_BATCH_SYSTEM : OWNER_BATCH_SYSTEM,
      user: `Prompt version: ${PREPARATION_PROMPT_VERSION}\nVisibility group: ${visibility.toUpperCase()}\nBatch ${batch.batchIndex + 1}\nDocument IDs: ${batch.documentIds.join(', ')}\n\n${batch.content}`,
    });
    return {
      batchIndex: batch.batchIndex,
      documentIds: batch.documentIds,
      visibility,
      extracted: extractAnalysis(
        content,
        fields,
        `${visibility} batch ${batch.batchIndex + 1}`,
      ),
    } satisfies BatchAnalysis;
  });
}

async function synthesizeSituation(
  config: LlmConfig,
  analyses: BatchAnalysis[],
  visibility: 'public' | 'only_me',
  publicSituation?: AnalyzedSituation,
) {
  const fields = visibility === 'public' ? PUBLIC_FIELDS : OWNER_FIELDS;
  if (!analyses.length) {
    return Object.fromEntries(
      fields.map((field) => [field, []]),
    ) as AnalyzedSituation;
  }
  const content = await callModel(config, {
    stage: `${visibility} synthesis`,
    maxTokens: 2_500,
    system:
      visibility === 'public'
        ? PUBLIC_SYNTHESIS_SYSTEM
        : OWNER_SYNTHESIS_SYSTEM,
    user: `Prompt version: ${PREPARATION_PROMPT_VERSION}\nEvery ${visibility.toUpperCase()} batch analysis below is required input.\nPublic situation for context only: ${JSON.stringify(publicSituation ?? {})}\nBatch analyses: ${JSON.stringify(analyses)}`,
  });
  return extractAnalysis(content, fields, `${visibility} synthesis`);
}

async function synthesizeBrief(
  config: LlmConfig,
  publicSituation: AnalyzedSituation,
  ownerMandate: AnalyzedSituation,
) {
  const content = await callModel(config, {
    stage: 'Negotiation brief',
    maxTokens: 3_000,
    system: COORDINATION_SYSTEM,
    user: `Prompt version: ${PREPARATION_PROMPT_VERSION}\nPUBLIC factual situation (not an owner mandate):\n${JSON.stringify(publicSituation)}\n\nONLY ME confidential owner mandate:\n${JSON.stringify(ownerMandate)}`,
  });
  const brief = normalizedBrief(content);
  if (!brief.executiveSummary.length) {
    throw new Error('The model did not return a valid negotiation brief.');
  }
  if (
    (publicSituation.issues?.length || ownerMandate.objectives?.length) &&
    !brief.issuePlan.length
  ) {
    throw new Error('The model did not return a prioritized issue plan.');
  }
  return brief;
}

function formatSources(sources: RagSource[]) {
  if (!sources.length) return 'No indexed passage was located.';
  return sources
    .map(
      (source, index) =>
        `[Source ${index + 1}] [${source.visibility === 'public' ? 'PUBLIC' : 'ONLY ME — owner-exclusive'}] ${source.documentName} (Document ID ${source.documentId}; Chunk ${source.position + 1})\n${source.content}`,
    )
    .join('\n\n');
}

function fallbackModules(): PreparedModules {
  return {
    process: PROCESS_STAGES.map((stage) => ({
      id: stage.id,
      label: stage.label,
      stageId: stage.id,
      sentences: [
        {
          prepare:
            'Validate authority, objectives, alternatives, limits, evidence, and disclosure boundaries before entering the room.',
          open: 'Confirm participants, authority, purpose, agenda, and ground rules before exchanging positions.',
          explore:
            'Test interests, constraints, priorities, assumptions, and decision criteria with calibrated questions.',
          package:
            'Develop conditional multi-issue packages and exchange value instead of conceding one item at a time.',
          close:
            'Record commitments, owners, dates, contingencies, unresolved items, and the agreed disclosure record.',
        }[stage.id],
      ],
      sourceNumbers: [],
    })),
    agenda: [
      {
        id: 'opening',
        label: 'Opening alignment',
        stageId: 'open',
        time: '00:00',
        sentences: [
          'Confirm participants, authority, purpose, and the working agenda.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'exchange',
        label: 'Information exchange',
        stageId: 'explore',
        time: '00:10',
        sentences: [
          'Surface interests, constraints, assumptions, and missing evidence.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'design',
        label: 'Option design',
        stageId: 'package',
        time: '00:30',
        sentences: [
          'Build conditional packages and test trade-offs without premature commitment.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'decision',
        label: 'Decision and close',
        stageId: 'close',
        time: '00:50',
        sentences: [
          'Confirm decisions, owners, deadlines, contingencies, and unresolved items.',
        ],
        sourceNumbers: [],
      },
    ],
    goals: [
      {
        id: 'authority',
        label: 'Authority',
        sentences: ['Confirm who can authorize and sign a final agreement.'],
        sourceNumbers: [],
      },
      {
        id: 'interests',
        label: 'Interests',
        sentences: [
          "Identify the counterpart's priority interests and constraints.",
        ],
        sourceNumbers: [],
      },
      {
        id: 'limits',
        label: 'Limits',
        sentences: [
          'Protect the reservation point, alternatives, and private disclosure boundaries.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'options',
        label: 'Options',
        sentences: [
          'Create at least two conditional packages before discussing final terms.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'record',
        label: 'Record',
        sentences: [
          'Capture each commitment with an owner, deadline, and contingency.',
        ],
        sourceNumbers: [],
      },
    ],
    techniques: [
      {
        id: 'questions',
        label: 'Calibrated questions',
        sentences: [
          'Use calibrated questions to uncover constraints without inviting a defensive yes-or-no response.',
          'Begin with what or how, then leave enough silence for the counterpart to explain.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'label',
        label: 'Label and verify',
        sentences: [
          'Label a likely interest or concern, then invite the counterpart to correct it.',
          'Use tentative language and treat every correction as useful evidence.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'trade',
        label: 'Conditional trading',
        sentences: [
          'Make every movement conditional so value is exchanged rather than given away.',
          'State the item you could provide and the specific return required in the same proposal.',
        ],
        sourceNumbers: [],
      },
      {
        id: 'summary',
        label: 'Summarize and test',
        sentences: [
          'Summarize the current understanding and invite a precise correction before moving forward.',
          'Separate agreed facts, assumptions, unresolved issues, and the next decision in each recap.',
        ],
        sourceNumbers: [],
      },
    ],
  };
}

function cleanId(value: unknown, fallback: string) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  return cleaned || fallback;
}

function uniqueItemId(
  value: unknown,
  fallback: string,
  index: number,
  usedIds: Set<string>,
) {
  const base = cleanId(value, fallback);
  let candidate = base;
  let suffixNumber = index + 1;

  while (usedIds.has(candidate)) {
    const suffix = `-${String(suffixNumber).padStart(2, '0')}`;
    const prefix = base.slice(0, 50 - suffix.length).replace(/-+$/g, '');
    candidate = `${prefix || 'item'}${suffix}`;
    suffixNumber += 1;
  }

  usedIds.add(candidate);
  return candidate;
}

function cleanSourceNumbers(value: unknown, sourceCount: number) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((item) => Number(item))
        .filter(
          (item) => Number.isInteger(item) && item >= 1 && item <= sourceCount,
        ),
    ),
  ].slice(0, 4);
}

function normalizeItems(
  value: unknown,
  fallbacks: PreparedModuleItem[],
  sourceCount: number,
) {
  const incoming = Array.isArray(value) ? value : [];
  const usedIds = new Set<string>();
  return fallbacks.map((fallback, index) => {
    const candidate =
      incoming[index] && typeof incoming[index] === 'object'
        ? (incoming[index] as Record<string, unknown>)
        : null;
    const sentences = cleanStrings(candidate?.sentences, 3, 500);
    return {
      id: uniqueItemId(candidate?.id, fallback.id, index, usedIds),
      label:
        typeof candidate?.label === 'string' && candidate.label.trim()
          ? candidate.label.trim().slice(0, 80)
          : fallback.label,
      stageId: fallback.stageId,
      time:
        typeof candidate?.time === 'string' && candidate.time.trim()
          ? candidate.time.trim().slice(0, 12)
          : fallback.time,
      sentences: sentences.length ? sentences : fallback.sentences,
      sourceNumbers: cleanSourceNumbers(candidate?.sourceNumbers, sourceCount),
    } satisfies PreparedModuleItem;
  });
}

async function generateModule(
  config: LlmConfig,
  key: ModuleKey,
  brief: NegotiationBrief,
  sources: RagSource[],
) {
  const fallbacks = fallbackModules()[key];
  const counts: Record<ModuleKey, string> = {
    process:
      'Return exactly five items in this order with IDs prepare, open, explore, package, close. Each stage sentence must name the most relevant concrete issue and next decision or verification step. Each item needs label, one sentence in sentences, and sourceNumbers.',
    agenda:
      'Return exactly four chronological items. Order issue discussion by priority and dependency, with the highest actionable issue early. Each item needs a short id, label, time such as 00:00, one sentence in sentences, and sourceNumbers.',
    goals:
      'Return exactly five concrete, checkable outcome items, beginning with the highest-priority owner goal supported by the issue plan. Each item needs a short id, label, one sentence in sentences, and sourceNumbers.',
    techniques:
      'Return exactly four techniques chosen for the highest-risk or highest-priority concrete issues. Each item needs a short id, label, exactly two sentences (summary then actionable guidance), and sourceNumbers.',
  };
  const validate = (value: Record<string, unknown>) => {
    const items = value.items;
    if (!Array.isArray(items)) return 'items must be a JSON array.';
    if (items.length !== fallbacks.length)
      return `items must contain exactly ${fallbacks.length} entries; received ${items.length}.`;
    const requiredSentences = key === 'techniques' ? 2 : 1;
    for (const [index, item] of items.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        return `items[${index}] must be a JSON object.`;
      const sentences = (item as Record<string, unknown>).sentences;
      if (
        !Array.isArray(sentences) ||
        sentences.length !== requiredSentences ||
        sentences.some(
          (sentence) => typeof sentence !== 'string' || !sentence.trim(),
        )
      )
        return `items[${index}].sentences must be an array of exactly ${requiredSentences} nonempty strings, even when there is only one sentence.`;
    }
    return null;
  };
  const content = await callModel(config, {
    stage: `${key} module`,
    maxTokens: 2_000,
    validate,
    system: moduleSystemPrompt(key, counts[key]),
    user: `Prompt version: ${PREPARATION_PROMPT_VERSION}\nCoordinated negotiation brief and ranked issue plan:\n${JSON.stringify(brief)}\n\nIndexed original passages for exact source references:\n${formatSources(sources)}`,
  });
  return normalizeItems(content.items, fallbacks, sources.length);
}

function uniqueSources(groups: RagSource[][]) {
  const seen = new Set<string>();
  return groups.flat().filter((source) => {
    const key = `${source.documentId}:${source.position}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function buildNegotiationPreparation(
  db: D1Database,
  runtime: Cloudflare.Env,
  input: PreparationModelInput,
): Promise<NegotiationPreparationResult> {
  const localWorkspace = input.workspaceMode === 'local';
  const corpus = localWorkspace
    ? buildPreparationCorpusFromDocuments(input.workspaceDocuments)
    : await loadPreparationCorpus(db);
  if (!corpus.documents.length) {
    throw new PreparationScopeError(
      'Enable at least one Public or Only me document before preparing the negotiation.',
      422,
    );
  }
  const config = resolveLlmConfig(input, runtime);
  if (!config) {
    throw new PreparationScopeError(
      'Configure the Live Session LLM API before preparing. Document-specific guidance cannot be generated without a model.',
      422,
    );
  }
  const publicAnalyses = await analyzeBatches(
    config,
    corpus.batchesByVisibility.public,
    'public',
  );
  const publicSituation = await synthesizeSituation(
    config,
    publicAnalyses,
    'public',
  );
  const ownerAnalyses = await analyzeBatches(
    config,
    corpus.batchesByVisibility.only_me,
    'only_me',
  );
  const ownerMandate = await synthesizeSituation(
    config,
    ownerAnalyses,
    'only_me',
    publicSituation,
  );
  const brief = await synthesizeBrief(config, publicSituation, ownerMandate);
  const issueTerms = brief.issuePlan
    .slice(0, 8)
    .map((item) => item.issue)
    .join(' ');
  const moduleSources = Object.fromEntries(
    await Promise.all(
      (Object.keys(MODULE_QUERIES) as ModuleKey[]).map(async (key) => {
        const query = `${MODULE_QUERIES[key]} ${issueTerms}`;
        return [
          key,
          localWorkspace
            ? retrieveOriginalSourcesFromCorpus(corpus, query, {
                limit: 8,
              })
            : await retrieveOriginalSources(db, query, {
                documentIds: corpus.documents.map((document) => document.id),
                limit: 8,
              }),
        ] as const;
      }),
    ),
  ) as Record<ModuleKey, RagSource[]>;
  const generated = await Promise.all(
    (Object.keys(MODULE_QUERIES) as ModuleKey[]).map(
      async (key) =>
        [
          key,
          await generateModule(config, key, brief, moduleSources[key]),
        ] as const,
    ),
  );
  const modules = Object.fromEntries(generated) as PreparedModules;

  return {
    corpus,
    brief,
    modules,
    sources: uniqueSources(Object.values(moduleSources)),
    moduleSources,
    model: config.model,
    fallbackUsed: false,
    promptVersion: PREPARATION_PROMPT_VERSION,
  };
}
