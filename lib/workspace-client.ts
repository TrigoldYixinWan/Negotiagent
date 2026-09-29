import type { DocumentItem, RagSource } from './document-types';

export type WorkspaceMode = 'cloud' | 'local';

export type LocalPreparationDocument = Pick<
  DocumentItem,
  'id' | 'name' | 'visibility' | 'updatedAt' | 'extractedText'
>;

export const WORKSPACE_MODE_KEY = 'accord-desk-workspace-mode';

export function getLocalWorkspaceBase() {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8787/api';
  const configured = window.localStorage.getItem('accord-desk-workspace-url');
  if (configured) return configured.replace(/\/$/, '');
  return `${window.location.protocol}//${window.location.hostname}:8787/api`;
}

export function getDocumentsEndpoint(mode: WorkspaceMode) {
  return mode === 'local'
    ? `${getLocalWorkspaceBase()}/documents`
    : '/api/documents';
}

export async function detectLocalWorkspace() {
  const response = await fetch(`${getLocalWorkspaceBase()}/workspace`, {
    signal: AbortSignal.timeout(1200),
  });
  if (!response.ok) throw new Error('Local workspace service is unavailable.');
  return (await response.json()) as {
    root: string;
    name: string;
    allowedRoot: string;
  };
}

export async function setLocalWorkspaceRoot(root: string) {
  const response = await fetch(`${getLocalWorkspaceBase()}/workspace`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ root }),
  });
  const data = (await response.json()) as {
    root?: string;
    name?: string;
    allowedRoot?: string;
    error?: string;
  };
  if (!response.ok) throw new Error(data.error ?? 'Unable to use this folder.');
  return data as { root: string; name: string; allowedRoot: string };
}

export function readWorkspaceMode(): WorkspaceMode {
  if (typeof window === 'undefined') return 'cloud';
  return window.localStorage.getItem(WORKSPACE_MODE_KEY) === 'local'
    ? 'local'
    : 'cloud';
}

export function saveWorkspaceMode(mode: WorkspaceMode) {
  window.localStorage.setItem(WORKSPACE_MODE_KEY, mode);
}

async function readLocalJson<T>(response: Response) {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error ?? 'The local workspace request failed.');
  }
  return data;
}

export async function loadEnabledLocalPreparationDocuments() {
  const listResponse = await fetch(`${getLocalWorkspaceBase()}/documents`, {
    cache: 'no-store',
  });
  const list = await readLocalJson<{ documents: DocumentItem[] }>(listResponse);
  const enabled = list.documents.filter((document) => document.enabled);
  return Promise.all(
    enabled.map(async (document) => {
      const response = await fetch(
        `${getLocalWorkspaceBase()}/documents?id=${encodeURIComponent(document.id)}`,
        { cache: 'no-store' },
      );
      const data = await readLocalJson<{ document: DocumentItem }>(response);
      return {
        id: data.document.id,
        name: data.document.name,
        visibility: data.document.visibility,
        updatedAt: data.document.updatedAt,
        extractedText: data.document.extractedText ?? '',
      } satisfies LocalPreparationDocument;
    }),
  );
}

export async function searchLocalWorkspace(
  query: string,
  documentIds: string[],
) {
  const response = await fetch(`${getLocalWorkspaceBase()}/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, documentIds }),
  });
  const data = await readLocalJson<{ sources: RagSource[] }>(response);
  return data.sources;
}

export function queryNeedsLocalSourceRetrieval(query: string) {
  return /\b(source|sources|cite|citation|quote|quoted|exact|original|document|evidence|where in|passage|page)\b/i.test(
    query,
  );
}

export async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const blockSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + blockSize),
    );
  }
  return window.btoa(binary);
}
