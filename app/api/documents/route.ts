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
  created_at: number;
  updated_at: number;
};

const supportedTypes: Record<string, string> = {
  pdf: 'application/pdf',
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
    if (!row) return json({ error: '未找到该文档。' }, { status: 404 });

    if (url.searchParams.get('download') === '1') {
      const object = await files.get(row.object_key);
      if (!object) return json({ error: '原始文件不存在。' }, { status: 404 });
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
  const extractedText =
    typeof extractedTextValue === 'string' ? extractedTextValue.trim() : '';

  if (!(file instanceof File)) {
    return json({ error: '请选择要上传的文档。' }, { status: 400 });
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(extension in supportedTypes)) {
    return json({ error: '仅支持 PDF、TXT 和 MD 文档。' }, { status: 415 });
  }
  if (file.size > 15 * 1024 * 1024) {
    return json({ error: '单个文件不能超过 15 MB。' }, { status: 413 });
  }
  if (!extractedText) {
    return json({ error: '没有提取到可检索文本，请检查文档内容。' }, { status: 422 });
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
    customMetadata: { originalName: safeName },
  });

  try {
    const statements = [
      db
        .prepare(
          `INSERT INTO documents
          (id, name, file_type, mime_type, size_bytes, object_key, extracted_text, enabled, chunk_count, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'ready', ?, ?)`,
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
    return json({ error: '缺少文档状态。' }, { status: 400 });
  }
  const result = await db
    .prepare('UPDATE documents SET enabled = ?, updated_at = ? WHERE id = ?')
    .bind(body.enabled ? 1 : 0, Date.now(), body.id)
    .run();
  if (!result.meta.changes) return json({ error: '未找到该文档。' }, { status: 404 });
  return json({ id: body.id, enabled: body.enabled });
}

export async function DELETE(request: Request) {
  const { db, files } = getBindings();
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return json({ error: '缺少文档编号。' }, { status: 400 });

  const row = await db
    .prepare('SELECT object_key FROM documents WHERE id = ? LIMIT 1')
    .bind(id)
    .first<{ object_key: string }>();
  if (!row) return json({ error: '未找到该文档。' }, { status: 404 });

  await db.prepare('DELETE FROM documents WHERE id = ?').bind(id).run();
  await files.delete(row.object_key);
  return json({ deleted: id });
}
