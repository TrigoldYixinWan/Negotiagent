import { canonicalJson, contentHash } from '../negotiation-graph';
import { requestLlmText } from '../llm-client';
import type { LlmConfig } from '../llm-config';
import type { ExperimentConfig } from './types';

export type ModelOperation =
  | 'candidate_generator'
  | 'reference_builder'
  | 'task_assistant'
  | 'preference_judge'
  | 'evidence_relation'
  | 'node_match'
  | 'skill_reflection'
  | 'subgraph_selection';
export type ModelRequest = {
  operation: ModelOperation;
  promptVersion: string;
  system: string;
  input: unknown;
  generation: ExperimentConfig['generation'];
};
export interface ModelAdapter {
  readonly identifier: string;
  readonly cacheIdentity: string;
  complete(request: ModelRequest): Promise<unknown>;
}
export interface ModelCache {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

export class OpenAICompatibleModelAdapter implements ModelAdapter {
  readonly identifier: string;
  readonly cacheIdentity: string;
  constructor(private readonly config: LlmConfig) {
    this.identifier = config.model;
    this.cacheIdentity = `${config.apiUrl}#${config.model}`;
  }
  async complete(request: ModelRequest) {
    const user = canonicalJson(request.input);
    if (user.length > request.generation.maxInputCharacters)
      throw new Error(
        'Structured model input exceeds the configured limit; no input was truncated.',
      );
    const result = await requestLlmText(this.config, {
      system: request.system,
      user,
      temperature: request.generation.temperature,
      maxTokens: request.generation.maxTokens,
    });
    try {
      return JSON.parse(
        result
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim(),
      ) as unknown;
    } catch {
      throw new Error('The Sandbox model must return valid structured JSON.');
    }
  }
}

export class MockModelAdapter implements ModelAdapter {
  get cacheIdentity() {
    return this.identifier;
  }
  readonly calls: ModelRequest[] = [];
  constructor(
    private readonly responder: (request: ModelRequest) => unknown,
    readonly identifier = 'deterministic-mock-v1',
  ) {}
  async complete(request: ModelRequest) {
    this.calls.push(structuredClone(request));
    return structuredClone(this.responder(structuredClone(request)));
  }
}

export class CachedModelAdapter implements ModelAdapter {
  get identifier() {
    return this.inner.identifier;
  }
  get cacheIdentity() {
    return this.inner.cacheIdentity;
  }
  constructor(
    private readonly inner: ModelAdapter,
    private readonly cache: ModelCache,
  ) {}
  async complete(request: ModelRequest) {
    const key = await contentHash({ model: this.cacheIdentity, ...request });
    const hit = await this.cache.get(key);
    if (hit !== undefined) return structuredClone(hit);
    const result = await this.inner.complete(request);
    await this.cache.put(key, result);
    return structuredClone(result);
  }
}
