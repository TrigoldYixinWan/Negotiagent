export type WorkspaceMode = 'cloud' | 'local';

export const WORKSPACE_MODE_KEY = 'accord-desk-workspace-mode';

export function getLocalWorkspaceBase() {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8787/api';
  const configured = window.localStorage.getItem('accord-desk-workspace-url');
  if (configured) return configured.replace(/\/$/, '');
  return `${window.location.protocol}//${window.location.hostname}:8787/api`;
}

export function getDocumentsEndpoint(mode: WorkspaceMode) {
  return mode === 'local' ? `${getLocalWorkspaceBase()}/documents` : '/api/documents';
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

export async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const blockSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + blockSize));
  }
  return window.btoa(binary);
}
