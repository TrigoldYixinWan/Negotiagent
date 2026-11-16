import { createServer } from 'node:http';
import { releaseRequest } from './graded-release.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';

const port = Number.parseInt(process.env.NEGOTIATION_WORKSPACE_PORT || '8787', 10);
const host = process.env.NEGOTIATION_WORKSPACE_HOST || '127.0.0.1';
const allowedRoot = resolve(
  process.env.NEGOTIATION_WORKSPACE_ALLOWED_ROOT ||
    process.env.NEGOTIATION_WORKSPACE_ROOT ||
    join(process.cwd(), 'local-data'),
);
const configuredRoot =
  process.env.NEGOTIATION_WORKSPACE_ROOT || join(allowedRoot, 'default');
let root = resolve(configuredRoot);
const selectedRootPath = join(allowedRoot, '.accord-desk-workspace.json');
const allowedOrigins = new Set(
  (process.env.NEGOTIATION_WORKSPACE_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);

let mutationQueue = Promise.resolve();

const supportedTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

function publicDocument(document, includeText = false) {
  return {
    id: document.id,
    name: document.name,
    fileType: document.fileType,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    enabled: document.enabled,
    chunkCount: document.chunks.length,
    status: 'ready',
    visibility: document.visibility,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    preview: document.extractedText.slice(0, 320),
    ...(includeText ? { extractedText: document.extractedText } : {}),
  };
}

function setCors(request, response) {
  const origin = request.headers.origin;
  if (!origin) return;
  let sameHost = false;
  try {
    sameHost = new URL(origin).hostname === request.headers.host?.split(':')[0];
  } catch {
    sameHost = false;
  }
  if (allowedOrigins.has(origin) || sameHost) {
    response.setHeader('access-control-allow-origin', origin);
    response.setHeader('vary', 'Origin');
    response.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    response.setHeader('access-control-allow-headers', 'content-type');
  }
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJson(request, limit = 24 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request body is too large.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 });
  }
}

async function ensureWorkspace() {
  const metadataDirectory = join(root, '.accord-desk');
  const indexPath = join(metadataDirectory, 'index.json');
  await mkdir(metadataDirectory, { recursive: true });
  try {
    await stat(indexPath);
  } catch {
    await saveIndex({ version: 1, documents: [] });
  }
}

async function loadIndex() {
  await ensureWorkspace();
  const indexPath = join(root, '.accord-desk', 'index.json');
  return JSON.parse(await readFile(indexPath, 'utf8'));
}

async function saveIndex(index) {
  const metadataDirectory = join(root, '.accord-desk');
  const indexPath = join(metadataDirectory, 'index.json');
  await mkdir(metadataDirectory, { recursive: true });
  const temporaryPath = `${indexPath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(index, null, 2), 'utf8');
  await rename(temporaryPath, indexPath);
}

function mutate(task) {
  const operation = mutationQueue.then(task, task);
  mutationQueue = operation.catch(() => undefined);
  return operation;
}

function safeName(name) {
  const cleaned = basename(String(name || 'document'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim();
  return cleaned || 'document';
}

function assertInsideRoot(path) {
  const pathRelativeToRoot = relative(root, path);
  if (pathRelativeToRoot.startsWith('..') || isAbsolute(pathRelativeToRoot)) {
    throw new Error('Resolved path leaves the configured workspace root.');
  }
}

function resolveWorkspaceRoot(value) {
  if (typeof value !== 'string' || !isAbsolute(value.trim())) {
    throw Object.assign(new Error('Enter an absolute server directory path.'), {
      statusCode: 400,
    });
  }
  const requestedRoot = resolve(value.trim());
  const pathRelativeToAllowedRoot = relative(allowedRoot, requestedRoot);
  if (
    pathRelativeToAllowedRoot.startsWith('..') ||
    isAbsolute(pathRelativeToAllowedRoot)
  ) {
    throw Object.assign(
      new Error(`The directory must be inside the allowed root: ${allowedRoot}`),
      { statusCode: 403 },
    );
  }
  return requestedRoot;
}

resolveWorkspaceRoot(root);

async function loadWorkspaceSelection() {
  try {
    const selection = JSON.parse(await readFile(selectedRootPath, 'utf8'));
    root = resolveWorkspaceRoot(selection.root);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      process.stderr.write(
        `Ignoring an invalid saved workspace selection: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  }
}

async function saveWorkspaceSelection() {
  await mkdir(allowedRoot, { recursive: true });
  const temporaryPath = `${selectedRootPath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, JSON.stringify({ root }, null, 2), 'utf8');
  await rename(temporaryPath, selectedRootPath);
}

function chunkText(text, targetSize = 900, overlap = 140) {
  const cleaned = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return [];
  const chunks = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + targetSize);
    if (end < cleaned.length) {
      const boundary = Math.max(cleaned.lastIndexOf('\n', end), cleaned.lastIndexOf('.', end));
      if (boundary > start + targetSize * 0.55) end = boundary + 1;
    }
    chunks.push(cleaned.slice(start, end).trim());
    if (end === cleaned.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks.filter(Boolean);
}

function queryTokens(query) {
  return [...new Set(query.toLowerCase().match(/[a-z0-9.%]+|[\u3400-\u9fff]{1,}/g) || [])]
    .filter((token) => token.length > 1)
    .slice(0, 40);
}

function rankSources(query, documents, documentIds) {
  const allowedIds = new Set(documentIds || []);
  const tokens = queryTokens(query);
  const sources = [];
  for (const document of documents) {
    if (!document.enabled || (allowedIds.size && !allowedIds.has(document.id))) continue;
    document.chunks.forEach((content, position) => {
      const haystack = content.toLowerCase();
      let score = 0;
      for (const token of tokens) if (haystack.includes(token)) score += 2;
      if (haystack.includes(query.toLowerCase().trim())) score += 8;
      if (score > 0) {
        sources.push({
          documentId: document.id,
          documentName: document.name,
          position,
          content,
          visibility: document.visibility,
          score,
        });
      }
    });
  }
  return sources.sort((left, right) => right.score - left.score).slice(0, 8);
}

async function handleRequest(request, response) {
  setCors(request, response);
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname === '/api/release-graph') {
    const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
    const origin = request.headers.origin;
    if (!loopback.has(url.hostname) || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress) ||
        (origin && (!allowedOrigins.has(origin) || !loopback.has(new URL(origin).hostname)))) {
      return sendJson(response, 403, { error: 'Use the local workspace origin or open a graph folder.' });
    }
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'Use GET for graph inspection.' });
    response.setHeader('cache-control', 'no-store');
    try {
      return sendJson(response, 200, await releaseRequest(url.searchParams));
    } catch (error) {
      return sendJson(response, 400, { error: error.code === 'ENOENT' ? 'Graph bundle unavailable. Select its folder in the browser.' : error.message });
    }
  }
  if (url.pathname === '/api/workspace' && request.method === 'GET') {
    await ensureWorkspace();
    sendJson(response, 200, { name: basename(root), root, allowedRoot });
    return;
  }

  if (url.pathname === '/api/workspace' && request.method === 'POST') {
    const body = await readJson(request, 32 * 1024);
    const workspace = await mutate(async () => {
      const previousRoot = root;
      root = resolveWorkspaceRoot(body.root);
      try {
        await ensureWorkspace();
        await saveWorkspaceSelection();
      } catch (error) {
        root = previousRoot;
        throw error;
      }
      return { name: basename(root), root, allowedRoot };
    });
    sendJson(response, 200, workspace);
    return;
  }

  if (url.pathname === '/api/documents' && request.method === 'GET') {
    const index = await loadIndex();
    const id = url.searchParams.get('id');
    if (!id) {
      sendJson(response, 200, {
        documents: index.documents
          .slice()
          .sort((left, right) => right.updatedAt - left.updatedAt)
          .map((document) => publicDocument(document)),
      });
      return;
    }
    const document = index.documents.find((item) => item.id === id);
    if (!document) {
      sendJson(response, 404, { error: 'Document not found.' });
      return;
    }
    if (url.searchParams.get('download') === '1') {
      const filePath = resolve(root, document.relativePath);
      assertInsideRoot(filePath);
      const content = await readFile(filePath);
      response.writeHead(200, {
        'content-type': document.mimeType,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`,
        'content-length': content.length,
      });
      response.end(content);
      return;
    }
    sendJson(response, 200, { document: publicDocument(document, true) });
    return;
  }

  if (url.pathname === '/api/documents' && request.method === 'POST') {
    const body = await readJson(request);
    const name = safeName(body.name);
    const visibility = body.visibility === 'public' ? 'public' : body.visibility === 'only_me' ? 'only_me' : null;
    const extractedText = String(body.extractedText || '').trim();
    if (!visibility) throw Object.assign(new Error('Choose Public or Only me before uploading.'), { statusCode: 400 });
    if (!extractedText) throw Object.assign(new Error('No searchable text was extracted.'), { statusCode: 422 });
    const content = Buffer.from(String(body.contentBase64 || ''), 'base64');
    if (!content.length || content.length > 15 * 1024 * 1024) {
      throw Object.assign(new Error('Each file must be between 1 byte and 15 MB.'), { statusCode: 413 });
    }
    const extension = name.split('.').pop()?.toLowerCase() || '';
    if (!(extension in supportedTypes)) {
      throw Object.assign(
        new Error('Only PDF, DOCX, TXT, and MD documents are supported.'),
        { statusCode: 415 },
      );
    }
    const document = await mutate(async () => {
      const index = await loadIndex();
      const id = randomUUID();
      const relativePath = `${id}-${name}`;
      const filePath = resolve(root, relativePath);
      assertInsideRoot(filePath);
      await writeFile(filePath, content, { flag: 'wx' });
      const now = Date.now();
      const record = {
        id,
        name,
        fileType: extension.toUpperCase(),
        mimeType: String(body.mimeType || supportedTypes[extension]),
        sizeBytes: content.length,
        enabled: true,
        visibility,
        createdAt: now,
        updatedAt: now,
        relativePath,
        extractedText,
        chunks: chunkText(extractedText).slice(0, 500),
      };
      index.documents.push(record);
      try {
        await saveIndex(index);
      } catch (error) {
        await unlink(filePath).catch(() => undefined);
        throw error;
      }
      return record;
    });
    sendJson(response, 201, { document: publicDocument(document) });
    return;
  }

  if (url.pathname === '/api/documents' && request.method === 'PATCH') {
    const body = await readJson(request, 32 * 1024);
    const result = await mutate(async () => {
      const index = await loadIndex();
      const document = index.documents.find((item) => item.id === body.id);
      if (!document) return null;
      if (typeof body.enabled !== 'boolean') {
        throw Object.assign(new Error('Document status is required.'), { statusCode: 400 });
      }
      document.enabled = body.enabled;
      document.updatedAt = Date.now();
      await saveIndex(index);
      return document;
    });
    if (!result) {
      sendJson(response, 404, { error: 'Document not found.' });
      return;
    }
    sendJson(response, 200, { id: result.id, enabled: result.enabled });
    return;
  }

  if (url.pathname === '/api/documents' && request.method === 'DELETE') {
    const id = url.searchParams.get('id');
    const deleted = await mutate(async () => {
      const index = await loadIndex();
      const position = index.documents.findIndex((item) => item.id === id);
      if (position < 0) return null;
      const [document] = index.documents.splice(position, 1);
      const filePath = resolve(root, document.relativePath);
      assertInsideRoot(filePath);
      await unlink(filePath);
      await saveIndex(index);
      return document;
    });
    if (!deleted) {
      sendJson(response, 404, { error: 'Document not found.' });
      return;
    }
    sendJson(response, 200, { deleted: deleted.id });
    return;
  }

  if (url.pathname === '/api/search' && request.method === 'POST') {
    const body = await readJson(request, 128 * 1024);
    const query = String(body.query || '').trim();
    if (!query) throw Object.assign(new Error('Enter a search query.'), { statusCode: 400 });
    const index = await loadIndex();
    sendJson(response, 200, {
      sources: rankSources(query, index.documents, Array.isArray(body.documentIds) ? body.documentIds : []),
    });
    return;
  }

  sendJson(response, 404, { error: 'Route not found.' });
}

await loadWorkspaceSelection();
await ensureWorkspace();

createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    if (!response.headersSent) setCors(request, response);
    sendJson(response, Number(error.statusCode) || 500, {
      error: error instanceof Error ? error.message : 'Local workspace request failed.',
    });
  });
}).listen(port, host, () => {
  process.stdout.write(
    `Accord Desk local workspace\nRoot: ${root}\nAllowed root: ${allowedRoot}\nAPI: http://${host}:${port}/api\n`,
  );
});
