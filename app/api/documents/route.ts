import { getBindings } from '@/db/bindings';
import { chunkText } from '@/lib/rag';

export const runtime = 'edge';

type DocumentRow = {
  id: string;
  name: string;
  file_type: string;
  mime_type: string;
  size_bytes: number;
  object_key: string;
  extracted_text: string;
  enabled: number;
  chunk_count: number;
  status: string;
  visibility: 'public' | 'only_me';
  created_at: number;
  updated_at: number;
};

const supportedTypes: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

function toPublicDocument(row: DocumentRow, includeText = false) {
  return {
    id: row.id,
    name: row.name,
    fileType: row.file_type.toUpperCase(),
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    enabled: Boolean(row.enabled),
    chunkCount: row.chunk_count,
    status: row.status,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    preview: row.extracted_text.slice(0, 320),
    ...(includeText ? { extractedText: row.extracted_text } : {}),
  };
}

export async function GET(request: Request) {
  const { db, files } = getBindings();
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (id) {
    const row = await db
      .prepare('SELECT * FROM documents WHERE id = ? LIMIT 1')
      .bind(id)
      .first<DocumentRow>();
    if (!row) return json({ error: 'Document not found.' }, { status: 404 });

    if (url.searchParams.get('download') === '1') {
      const object = await files.get(row.object_key);
      if (!object) return json({ error: 'The original file is unavailable.' }, { status: 404 });
      return new Response(object.body, {
        headers: {
          'content-type': row.mime_type,
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        },
      });
    }

    return json({ document: toPublicDocument(row, true) });
  }

  const result = await db
    .prepare('SELECT * FROM documents ORDER BY updated_at DESC LIMIT 200')
    .all<DocumentRow>();
  return json({ documents: result.results.map((row) => toPublicDocument(row)) });
}

export async function POST(request: Request) {
  const { db, files } = getBindings();
  const form = await request.formData();
  const file = form.get('file');
  const extractedTextValue = form.get('extractedText');
  const visibilityValue = form.get('visibility');
  const extractedText =
    typeof extractedTextValue === 'string' ? extractedTextValue.trim() : '';
  const visibility =
    visibilityValue === 'public' || visibilityValue === 'only_me'
      ? visibilityValue
      : null;

  if (!(file instanceof File)) {
    return json({ error: 'Select a document to upload.' }, { status: 400 });
  }
  if (!visibility) {
    return json(
      { error: 'Choose Public or Only me before uploading.' },
      { status: 400 },
    );
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(extension in supportedTypes)) {
    return json(
      { error: 'Only PDF, DOCX, TXT, and MD documents are supported.' },
      { status: 415 },
    );
  }
  if (file.size > 15 * 1024 * 1024) {
    return json({ error: 'Each file must be 15 MB or smaller.' }, { status: 413 });
  }
  if (!extractedText) {
    return json({ error: 'No searchable text was extracted. Check the document contents.' }, { status: 422 });
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const safeName = [...file.name]
    .map((character) => {
      const code = character.charCodeAt(0);
      return character === '/' || character === '\\' || code < 32
        ? '_'
        : character;
    })
    .join('');
  const objectKey = `documents/${id}/${safeName}`;
  const chunks = chunkText(extractedText).slice(0, 500);
  const mimeType = file.type || supportedTypes[extension];

  await files.put(objectKey, file, {
    httpMetadata: { contentType: mimeType },
    customMetadata: { originalName: safeName, visibility },
  });

  try {
    const statements = [
      db
        .prepare(
          `INSERT INTO documents
          (id, name, file_type, mime_type, size_bytes, object_key, extracted_text, enabled, chunk_count, status, visibility, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'ready', ?, ?, ?)`,
        )
        .bind(
          id,
          safeName,
          extension,
          mimeType,
          file.size,
          objectKey,
          extractedText,
          chunks.length,
          visibility,
          now,
          now,
        ),
      ...chunks.map((content, position) =>
        db
          .prepare(
            'INSERT INTO document_chunks (id, document_id, position, content, character_count) VALUES (?, ?, ?, ?, ?)',
          )
          .bind(crypto.randomUUID(), id, position, content, content.length),
      ),
    ];
    await db.batch(statements);
  } catch (error) {
    await files.delete(objectKey);
    throw error;
  }

  const row = await db
    .prepare('SELECT * FROM documents WHERE id = ? LIMIT 1')
    .bind(id)
    .first<DocumentRow>();
  return json({ document: toPublicDocument(row!) }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { db } = getBindings();
  const body = (await request.json()) as { id?: string; enabled?: boolean };
  if (!body.id || typeof body.enabled !== 'boolean') {
    return json({ error: 'Document status is required.' }, { status: 400 });
  }
  const result = await db
    .prepare('UPDATE documents SET enabled = ?, updated_at = ? WHERE id = ?')
    .bind(body.enabled ? 1 : 0, Date.now(), body.id)
    .run();
  if (!result.meta.changes) return json({ error: 'Document not found.' }, { status: 404 });
  return json({ id: body.id, enabled: body.enabled });
}

export async function DELETE(request: Request) {
  const { db, files } = getBindings();
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return json({ error: 'Document ID is required.' }, { status: 400 });

  const row = await db
    .prepare('SELECT object_key FROM documents WHERE id = ? LIMIT 1')
    .bind(id)
    .first<{ object_key: string }>();
  if (!row) return json({ error: 'Document not found.' }, { status: 404 });

  await db.prepare('DELETE FROM documents WHERE id = ?').bind(id).run();
  await files.delete(row.object_key);
  return json({ deleted: id });
}
