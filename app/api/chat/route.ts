import { getBindings } from '@/db/bindings';
import { rankChunks } from '@/lib/rag';

export const runtime = 'edge';

type ChatBody = {
  query?: string;
  documentIds?: string[];
  apiUrl?: string;
  apiKey?: string;
  model?: string;
};

type ChunkRow = {
  documentId: string;
  documentName: string;
  position: number;
  content: string;
};

function configuredEndpoint(body: ChatBody, runtime: Cloudflare.Env) {
  const apiUrl = body.apiUrl?.trim() || runtime.LLM_API_URL?.trim();
  const apiKey = body.apiKey?.trim() || runtime.LLM_API_KEY?.trim();
  const model = body.model?.trim() || runtime.LLM_MODEL?.trim() || 'gpt-4.1-mini';
  if (!apiUrl || !apiKey) return null;
  const parsed = new URL(apiUrl);
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
    throw new Error('模型接口必须使用 HTTPS。');
  }
  return { apiUrl: parsed.toString(), apiKey, model };
}

async function callLlm(
  config: NonNullable<ReturnType<typeof configuredEndpoint>>,
  query: string,
  context: string,
) {
  const response = await fetch(config.apiUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            '你是严谨的谈判资料助手。只根据提供的资料片段回答；区分事实与建议；资料不足时明确说明；引用时使用[资料1]格式。',
        },
        {
          role: 'user',
          content: `问题：${query}\n\n资料片段：\n${context}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`模型接口返回 ${response.status}：${message.slice(0, 180)}`);
  }
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    output_text?: string;
  };
  return data.choices?.[0]?.message?.content || data.output_text || '';
}

export async function GET() {
  const { runtime } = getBindings();
  return Response.json({
    configured: Boolean(runtime.LLM_API_URL && runtime.LLM_API_KEY),
    model: runtime.LLM_MODEL || null,
  });
}

export async function POST(request: Request) {
  const { db, runtime } = getBindings();
  const body = (await request.json()) as ChatBody;
  const query = body.query?.trim();
  if (!query) return Response.json({ error: '请输入问题。' }, { status: 400 });
  if (query.length > 1200) {
    return Response.json({ error: '问题过长，请精简到 1200 字以内。' }, { status: 400 });
  }

  let sql = `SELECT c.document_id AS documentId, d.name AS documentName,
    c.position AS position, c.content AS content
    FROM document_chunks c
    INNER JOIN documents d ON d.id = c.document_id
    WHERE d.enabled = 1`;
  const bindings: string[] = [];
  const ids = (body.documentIds ?? []).filter(Boolean).slice(0, 50);
  if (ids.length) {
    sql += ` AND d.id IN (${ids.map(() => '?').join(',')})`;
    bindings.push(...ids);
  }
  sql += ' ORDER BY d.updated_at DESC, c.position ASC LIMIT 1200';

  const result = await db.prepare(sql).bind(...bindings).all<ChunkRow>();
  const sources = rankChunks(query, result.results, 5);
  if (!sources.length) {
    return Response.json({
      answer: '当前已启用的资料中没有找到与这个问题直接相关的内容。请换一种表述，或在左侧启用更多文档后重试。',
      sources: [],
      mode: 'retrieval',
    });
  }

  const context = sources
    .map(
      (source, index) =>
        `[资料${index + 1}] ${source.documentName}（片段 ${source.position + 1}）\n${source.content}`,
    )
    .join('\n\n');

  const config = configuredEndpoint(body, runtime);
  if (!config) {
    return Response.json({
      answer: `已检索到 ${sources.length} 条相关依据。当前未配置外部模型，先为你展示最相关内容：\n\n${sources[0].content}`,
      sources,
      mode: 'retrieval',
    });
  }

  try {
    const answer = await callLlm(config, query, context);
    return Response.json({ answer, sources, mode: 'llm', model: config.model });
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : '模型调用失败。',
        fallback: `模型暂时不可用，但已找到 ${sources.length} 条相关依据。${sources[0].content}`,
        sources,
      },
      { status: 502 },
    );
  }
}
