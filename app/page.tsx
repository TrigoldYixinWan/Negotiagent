'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Library,
  Loader2,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';

type DocumentItem = {
  id: string;
  name: string;
  fileType: string;
  mimeType: string;
  sizeBytes: number;
  enabled: boolean;
  chunkCount: number;
  status: string;
  createdAt: number;
  updatedAt: number;
  preview: string;
  extractedText?: string;
  isDemo?: boolean;
};

type Source = {
  documentId: string;
  documentName: string;
  position: number;
  content: string;
  score: number;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  mode?: 'llm' | 'retrieval';
};

type ModelContext = {
  registerTool: (
    tool: {
      name: string;
      title: string;
      description: string;
      inputSchema: object;
      annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
      execute: (input: unknown) => Promise<unknown>;
    },
    options: { signal: AbortSignal },
  ) => void | Promise<void>;
};

type DocumentsResponse = { documents: DocumentItem[] };
type DocumentResponse = { document: DocumentItem; error?: string };
type StatusResponse = { configured: boolean; model: string | null };
type ErrorResponse = { error?: string };
type ChatResponse = {
  answer?: string;
  fallback?: string;
  error?: string;
  sources?: Source[];
  mode?: 'llm' | 'retrieval';
};

const demoDocuments: DocumentItem[] = [
  {
    id: 'demo-framework',
    name: '华东区域渠道合作框架.md',
    fileType: 'MD',
    mimeType: 'text/markdown',
    sizeBytes: 28672,
    enabled: true,
    chunkCount: 18,
    status: 'ready',
    createdAt: Date.now() - 60 * 60 * 1000,
    updatedAt: Date.now() - 35 * 60 * 1000,
    preview: '双方同意以年度含税回款额 4,800 万元为基础目标。若季度回款完成率达到 92%，乙方可获得对应季度基础返点。',
    extractedText: `# 华东区域渠道合作框架\n\n双方工作稿 · 2026 年 9 月 7 日修订\n\n## 一、年度合作目标\n\n双方同意以年度含税回款额 4,800 万元为基础目标。若季度回款完成率达到 92%，乙方可获得对应季度基础返点。\n\n## 二、价格与返利机制\n\n年度返点上限为 7%。其中 1.5 个百分点可由双方共同确认的市场投入抵扣，抵扣凭证须在每季度结束后 15 日内完成核销。\n\n首批供货价格按附件 A 执行。原材料价格累计波动超过 8% 时，任一方可提议重新评估供货价格，但调整不溯及已确认订单。`,
    isDemo: true,
  },
  {
    id: 'demo-history',
    name: '三轮报价往来纪要.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 2457600,
    enabled: true,
    chunkCount: 46,
    status: 'ready',
    createdAt: Date.now() - 86400000,
    updatedAt: Date.now() - 18 * 60 * 60 * 1000,
    preview: '第三轮方案将基础返点由 5% 调整为 7%，前提为季度回款率不低于 92%。',
    extractedText: `三轮报价往来纪要\n\n第一轮：对方提出 5% 年度返点与独家渠道要求。\n\n第二轮：我方拒绝独家，提出以区域目标达成率换取返点上浮。\n\n第三轮：对方将年度返点由 5% 提高到 7%，新增“季度回款率不低于 92%”的触发条件，并要求联合市场预算按季度核销。`,
    isDemo: true,
  },
  {
    id: 'demo-terms',
    name: '底线条款与交换条件.txt',
    fileType: 'TXT',
    mimeType: 'text/plain',
    sizeBytes: 12288,
    enabled: false,
    chunkCount: 9,
    status: 'ready',
    createdAt: Date.now() - 3 * 86400000,
    updatedAt: Date.now() - 3 * 86400000,
    preview: '价格保护期不超过 60 日；独家范围仅限指定渠道；回款账期上限 45 日。',
    extractedText: `谈判底线\n\n1. 价格保护期不超过 60 日。\n2. 独家范围仅限指定渠道，不接受全区域排他。\n3. 回款账期上限为 45 日。\n\n可交换条件\n\n联合市场预算、首批订货量、季度培训场次可用于交换返点或账期。`,
    isDemo: true,
  },
];

const demoAnswer = '对方在第三轮报价中，将年度返点从 5% 提高到 7%，但新增了“季度回款率不低于 92%”的触发条件。当前框架协议允许用联合市场预算抵扣其中 1.5 个百分点，可把这一项作为交换条件。';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

async function extractText(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'txt' || extension === 'md') return file.text();
  if (extension !== 'pdf') throw new Error('仅支持 PDF、TXT 和 MD 文档。');

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .trim();
    pages.push(`[第 ${pageNumber} 页]\n${text}`);
  }
  return pages.join('\n\n');
}

export default function Home() {
  const [documents, setDocuments] = useState<DocumentItem[]>(demoDocuments);
  const [selectedId, setSelectedId] = useState(demoDocuments[0].id);
  const [search, setSearch] = useState('');
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'q-demo', role: 'user', content: '第三轮报价里，返点条件有哪些变化？' },
    {
      id: 'a-demo',
      role: 'assistant',
      content: demoAnswer,
      mode: 'llm',
      sources: [
        { documentId: 'demo-history', documentName: '三轮报价往来纪要.pdf', position: 11, content: demoDocuments[1].preview, score: 9.4 },
        { documentId: 'demo-framework', documentName: '华东区域渠道合作框架.md', position: 1, content: demoDocuments[0].preview, score: 8.9 },
      ],
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ title: string; detail: string; error?: boolean } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DocumentItem | null>(null);
  const [modelStatus, setModelStatus] = useState({ configured: false, model: '' });
  const [modelSettings, setModelSettings] = useState({
    apiUrl: 'https://api.openai.com/v1/chat/completions',
    apiKey: '',
    model: 'gpt-4.1-mini',
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const runQuestionRef = useRef<(query: string) => Promise<unknown>>(async () => undefined);

  const selected = documents.find((document) => document.id === selectedId) ?? documents[0];
  const filteredDocuments = useMemo(
    () => documents.filter((document) => document.name.toLowerCase().includes(search.toLowerCase())),
    [documents, search],
  );
  const enabledDocuments = documents.filter((document) => document.enabled);
  const chunkTotal = documents.reduce((sum, document) => sum + document.chunkCount, 0);
  const hasRealDocuments = documents.some((document) => !document.isDemo);

  useEffect(() => {
    Promise.all([
      fetch('/api/documents').then((response) => response.json() as Promise<DocumentsResponse>),
      fetch('/api/chat').then((response) => response.json() as Promise<StatusResponse>),
    ])
      .then(([documentData, chatData]) => {
        if (documentData.documents?.length) {
          setDocuments(documentData.documents);
          setSelectedId(documentData.documents[0].id);
        }
        setModelStatus({ configured: Boolean(chatData.configured), model: chatData.model ?? '' });
      })
      .catch(() => {
        setNotice({ title: '演示模式', detail: '本地资料服务正在初始化，当前先展示示例资料。' });
      });
  }, []);

  async function selectDocument(document: DocumentItem) {
    setSelectedId(document.id);
    if (document.extractedText || document.isDemo) return;
    try {
      const response = await fetch(`/api/documents?id=${encodeURIComponent(document.id)}`);
      const data = (await response.json()) as DocumentResponse;
      if (!response.ok) throw new Error(data.error);
      setDocuments((items) => items.map((item) => (item.id === document.id ? data.document : item)));
    } catch (error) {
      setNotice({ title: '无法打开文档', detail: error instanceof Error ? error.message : '读取失败。', error: true });
    }
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setNotice(null);
    const uploaded: DocumentItem[] = [];
    const failures: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const text = await extractText(file);
        const form = new FormData();
        form.set('file', file);
        form.set('extractedText', text);
        const response = await fetch('/api/documents', { method: 'POST', body: form });
        const data = (await response.json()) as DocumentResponse;
        if (!response.ok) throw new Error(data.error);
        uploaded.push({ ...data.document, extractedText: text });
      } catch (error) {
        failures.push(`${file.name}：${error instanceof Error ? error.message : '上传失败'}`);
      }
    }
    if (uploaded.length) {
      setDocuments((items) => [
        ...uploaded,
        ...items.filter((item) => !item.isDemo),
      ]);
      setSelectedId(uploaded[0].id);
    }
    setNotice({
      title: failures.length ? '部分文档未完成' : '资料已进入检索库',
      detail: failures.length ? failures.join('；') : `已上传 ${uploaded.length} 份文档并生成 RAG 片段。`,
      error: failures.length > 0,
    });
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function toggleDocument(document: DocumentItem, enabled: boolean) {
    setDocuments((items) => items.map((item) => (item.id === document.id ? { ...item, enabled } : item)));
    if (document.isDemo) return;
    const response = await fetch('/api/documents', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: document.id, enabled }),
    });
    if (!response.ok) {
      setDocuments((items) => items.map((item) => (item.id === document.id ? { ...item, enabled: !enabled } : item)));
      const data = (await response.json()) as ErrorResponse;
      setNotice({ title: '更新失败', detail: data.error ?? '请稍后重试。', error: true });
    }
  }

  async function deleteDocument() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target.isDemo) {
      const response = await fetch(`/api/documents?id=${encodeURIComponent(target.id)}`, { method: 'DELETE' });
      if (!response.ok) {
        const data = (await response.json()) as ErrorResponse;
        setNotice({ title: '删除失败', detail: data.error ?? '请稍后重试。', error: true });
        return;
      }
    }
    setDocuments((items) => {
      const next = items.filter((item) => item.id !== target.id);
      if (selectedId === target.id) setSelectedId(next[0]?.id ?? '');
      return next;
    });
    setNotice({ title: '文档已删除', detail: `${target.name} 已从资料库和检索范围移除。` });
  }

  async function runQuestion(rawQuestion: string) {
    const query = rawQuestion.trim();
    if (!query) throw new Error('请输入问题。');
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: query };
    setMessages((items) => [...items, userMessage]);
    setLoading(true);
    try {
      if (!hasRealDocuments) {
        await new Promise((resolve) => setTimeout(resolve, 420));
        const demoResponse: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: demoAnswer,
          mode: 'llm',
          sources: [
            { documentId: 'demo-history', documentName: demoDocuments[1].name, position: 2, content: demoDocuments[1].preview, score: 9.4 },
            { documentId: 'demo-framework', documentName: demoDocuments[0].name, position: 1, content: demoDocuments[0].preview, score: 8.9 },
          ],
        };
        setMessages((items) => [...items, demoResponse]);
        return { answer: demoResponse.content, sources: demoResponse.sources, mode: 'demo' };
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query,
          documentIds: enabledDocuments.filter((document) => !document.isDemo).map((document) => document.id),
          apiUrl: modelSettings.apiKey ? modelSettings.apiUrl : undefined,
          apiKey: modelSettings.apiKey || undefined,
          model: modelSettings.apiKey ? modelSettings.model : undefined,
        }),
      });
      const data = (await response.json()) as ChatResponse;
      const content = (response.ok ? data.answer : data.fallback || data.error) || '没有生成可用回答。';
      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content,
        sources: data.sources,
        mode: data.mode ?? 'retrieval',
      };
      setMessages((items) => [...items, assistantMessage]);
      if (!response.ok) {
        setNotice({
          title: '模型调用未完成',
          detail: data.error ?? '已返回检索结果，请检查模型设置。',
          error: true,
        });
      }
      return { answer: content, sources: data.sources ?? [], mode: data.mode ?? 'retrieval' };
    } finally {
      setLoading(false);
    }
  }

  runQuestionRef.current = runQuestion;

  async function submitQuestion(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = question;
    setQuestion('');
    try {
      await runQuestion(query);
    } catch (error) {
      setNotice({ title: '检索失败', detail: error instanceof Error ? error.message : '请稍后重试。', error: true });
    }
  }

  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    const registration = context.registerTool(
      {
        name: 'ask_negotiation_library',
        title: '检索谈判资料',
        description: '检索当前已启用的谈判资料，并在谈判助手中显示带依据的回答。',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string', minLength: 1, maxLength: 1200 } },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        async execute(input) {
          const query = typeof input === 'object' && input !== null && 'query' in input ? String(input.query).trim() : '';
          if (!query) throw new Error('query 必须是非空字符串。');
          return runQuestionRef.current(query);
        },
      },
      { signal: lifecycle.signal },
    );
    Promise.resolve(registration).catch(() => undefined);
    return () => lifecycle.abort();
  }, []);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <input ref={fileInputRef} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" multiple className="hidden" onChange={(event) => void uploadFiles(event.target.files)} />
      <header className="flex h-16 items-center border-b border-border bg-card px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm"><Archive className="size-4.5" aria-hidden="true" /></div>
          <div className="min-w-0"><p className="truncate font-semibold tracking-tight">磋商库</p><p className="hidden text-xs text-muted-foreground sm:block">谈判资料中枢</p></div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Badge variant="outline" className="hidden gap-1.5 font-normal sm:flex"><span className={`size-1.5 rounded-full ${modelStatus.configured || modelSettings.apiKey ? 'bg-emerald-500' : 'bg-amber-500'}`} />{modelStatus.configured || modelSettings.apiKey ? 'LLM + RAG' : 'RAG 检索模式'}</Badge>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}><Settings2 className="size-4" /><span className="hidden sm:inline">模型设置</span></Button>
        </div>
      </header>

      {notice && <div className="fixed right-4 top-20 z-50 w-[min(390px,calc(100%-2rem))]"><Alert variant={notice.error ? 'destructive' : 'default'} className="bg-card shadow-xl"><CheckCircle2 className="size-4" /><AlertTitle>{notice.title}</AlertTitle><AlertDescription>{notice.detail}</AlertDescription><Button variant="ghost" size="sm" className="mt-2 h-7" onClick={() => setNotice(null)}>关闭</Button></Alert></div>}

      <div className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-[1680px] grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)_390px]">
        <aside className="border-b border-border bg-sidebar lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between px-4 py-4">
            <div><h1 className="text-base font-semibold">谈判资料</h1><p className="mt-0.5 text-sm text-muted-foreground">{documents.length} 份文档 · {chunkTotal} 个片段</p></div>
            <Button size="icon" variant="outline" aria-label="上传文档" onClick={() => fileInputRef.current?.click()} disabled={uploading}>{uploading ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}</Button>
          </div>
          <div className="px-4 pb-3"><Button className="w-full justify-center bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90" onClick={() => fileInputRef.current?.click()} disabled={uploading}>{uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}{uploading ? '正在解析并入库…' : '上传 PDF、TXT 或 MD'}</Button></div>
          <div className="px-4 pb-3"><div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="查找资料" className="bg-card pl-9" aria-label="查找资料" /></div></div>
          <nav aria-label="资料库" className="border-y border-sidebar-border px-3 py-2">
            <Button variant="ghost" className="w-full justify-start bg-sidebar-accent"><Library className="size-4" />全部资料<span className="ml-auto text-xs text-muted-foreground">{documents.length}</span></Button>
            <Button variant="ghost" className="w-full justify-start text-muted-foreground"><FolderOpen className="size-4" />已纳入检索<span className="ml-auto text-xs">{enabledDocuments.length}</span></Button>
          </nav>
          <ScrollArea className="h-[390px] lg:h-[calc(100vh-17rem)]"><div className="space-y-1.5 p-3">
            {filteredDocuments.map((item) => <button key={item.id} type="button" aria-label={`打开 ${item.name}`} onClick={() => void selectDocument(item)} className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === item.id ? 'border-primary/20 bg-card shadow-sm' : 'border-transparent hover:bg-sidebar-accent'}`}>
              <div className="flex items-start gap-3"><div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground"><FileText className="size-4" aria-hidden="true" /></div><div className="min-w-0 flex-1"><p className="line-clamp-2 text-sm font-medium leading-5">{item.name}</p><div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><span>{item.fileType}</span><span>·</span><span>{item.chunkCount} 片段</span>{item.isDemo && <Badge variant="outline" className="h-5 px-1.5 text-[10px]">示例</Badge>}<span className={`ml-auto size-1.5 rounded-full ${item.enabled ? 'bg-emerald-500' : 'bg-muted-foreground/35'}`} aria-label={item.enabled ? '已纳入检索' : '未纳入检索'} /></div></div></div>
            </button>)}
            {!filteredDocuments.length && <div className="px-4 py-10 text-center text-sm text-muted-foreground">没有匹配的资料</div>}
          </div></ScrollArea>
        </aside>

        <section className="min-w-0 bg-card">
          {selected ? <>
            <div className="flex h-16 items-center border-b border-border px-5 lg:px-7">
              <Button variant="ghost" size="icon" className="hidden lg:inline-flex" aria-label="收起资料栏"><PanelLeftClose className="size-4" /></Button>
              <div className="ml-1 min-w-0"><p className="truncate text-sm font-medium">{selected.name}</p><p className="text-xs text-muted-foreground">{formatBytes(selected.sizeBytes)} · {formatTime(selected.updatedAt)}</p></div>
              <div className="ml-auto flex items-center gap-3"><div className="hidden items-center gap-2 sm:flex"><Label htmlFor={`rag-${selected.id}`} className="text-xs text-muted-foreground">纳入 RAG</Label><Switch id={`rag-${selected.id}`} checked={selected.enabled} onCheckedChange={(checked) => void toggleDocument(selected, checked)} /></div><DropdownMenu><DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="更多文档操作" />}><MoreHorizontal className="size-4" /></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onClick={() => void toggleDocument(selected, !selected.enabled)}>{selected.enabled ? '从检索中停用' : '纳入检索'}</DropdownMenuItem>{!selected.isDemo && <DropdownMenuItem render={<a aria-label={`下载 ${selected.name}`} href={`/api/documents?id=${encodeURIComponent(selected.id)}&download=1`} />}><Download className="size-4" />下载原文件</DropdownMenuItem>}<DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(selected)}><Trash2 className="size-4" />删除文档</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
            </div>
            <ScrollArea className="h-[620px] lg:h-[calc(100vh-8rem)]"><article className="mx-auto max-w-3xl px-5 py-8 lg:px-10 lg:py-12"><div className="mb-8 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary">{selected.fileType}</Badge><span>{selected.chunkCount} 个检索片段</span><span>·</span><span>{selected.enabled ? '已启用' : '已停用'}</span></div><h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight lg:text-3xl">{selected.name.replace(/\.(pdf|txt|md)$/i, '')}</h2><p className="mt-3 text-sm text-muted-foreground">更新于 {formatTime(selected.updatedAt)}</p><div className="mt-9 whitespace-pre-wrap break-words text-[16px] leading-8 text-foreground/88">{selected.extractedText || selected.preview || '正在读取文档内容…'}</div></article></ScrollArea>
          </> : <div className="flex min-h-[480px] items-center justify-center p-8 text-center"><div><FileText className="mx-auto mb-4 size-8 text-muted-foreground" /><h2 className="font-semibold">资料库是空的</h2><p className="mt-2 text-sm text-muted-foreground">上传一份文档开始整理谈判依据。</p></div></div>}
        </section>

        <aside className="border-t border-border bg-background lg:border-l lg:border-t-0">
          <div className="flex h-16 items-center border-b border-border px-5"><div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Bot className="size-4" aria-hidden="true" /></div><div className="ml-3"><p className="text-sm font-semibold">谈判助手</p><p className="text-xs text-muted-foreground">基于 {enabledDocuments.length} 份已启用资料</p></div><Badge variant="secondary" className="ml-auto font-normal">{modelStatus.configured || modelSettings.apiKey ? 'LLM + RAG' : '精确检索'}</Badge></div>
          <div className="flex min-h-[560px] flex-col lg:h-[calc(100vh-4rem)]">
            <ScrollArea className="flex-1 px-5 py-6"><div className="space-y-5">{messages.map((message) => <div key={message.id} className="space-y-3">{message.role === 'user' ? <div className="ml-8 rounded-2xl rounded-tr-sm border border-border bg-card p-4 shadow-sm"><p className="text-sm font-medium">{message.content}</p></div> : <><div className="mr-3 rounded-2xl rounded-tl-sm bg-secondary p-4"><div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground"><Sparkles className="size-3.5" />{message.mode === 'llm' ? '综合回答' : '检索结果'}</div><p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p></div>{message.sources?.length ? <div className="space-y-2"><p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">引用依据</p>{message.sources.map((source) => <button key={`${message.id}-${source.documentId}-${source.position}`} type="button" aria-label={`打开引用 ${source.documentName}`} onClick={() => { const item = documents.find((document) => document.id === source.documentId); if (item) void selectDocument(item); }} className="w-full rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-accent"><p className="line-clamp-1 text-xs font-medium">{source.documentName}</p><p className="mt-1 text-xs text-muted-foreground">片段 {source.position + 1} · 匹配分 {source.score}</p></button>)}</div> : null}</>}</div>)}{loading && <div className="mr-3 flex items-center gap-2 rounded-2xl rounded-tl-sm bg-secondary p-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />正在检索资料并组织答案…</div>}</div></ScrollArea>
            <div className="border-t border-border bg-card p-4"><form onSubmit={submitQuestion} className="rounded-2xl border border-input bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/30"><label htmlFor="question" className="sr-only">向资料库提问</label><textarea id="question" rows={3} value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder="询问条款、报价、风险或可交换条件…" className="w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-muted-foreground lg:text-sm" /><div className="flex items-center justify-between pt-1"><Button type="button" size="sm" variant="ghost" className="text-muted-foreground"><FileText className="size-4" />{enabledDocuments.length} 份资料</Button><Button type="submit" size="icon" aria-label="发送问题" disabled={!question.trim() || loading}><Send className="size-4" /></Button></div></form><div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><span>检索覆盖</span><Progress value={documents.length ? (enabledDocuments.length / documents.length) * 100 : 0} className="h-1.5 flex-1" /><span>{documents.length ? Math.round((enabledDocuments.length / documents.length) * 100) : 0}%</span></div></div>
          </div>
        </aside>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent><DialogHeader><DialogTitle>外部模型设置</DialogTitle><DialogDescription>填写 OpenAI 兼容的 Chat Completions 地址。密钥只保留在当前页面内存中，并随单次问答发送。</DialogDescription></DialogHeader><div className="space-y-4 py-2"><div className="space-y-2"><Label htmlFor="api-url">API 地址</Label><Input id="api-url" value={modelSettings.apiUrl} onChange={(event) => setModelSettings((value) => ({ ...value, apiUrl: event.target.value }))} /></div><div className="space-y-2"><Label htmlFor="model">模型</Label><Input id="model" value={modelSettings.model} onChange={(event) => setModelSettings((value) => ({ ...value, model: event.target.value }))} /></div><div className="space-y-2"><Label htmlFor="api-key">API Key</Label><Input id="api-key" type="password" value={modelSettings.apiKey} onChange={(event) => setModelSettings((value) => ({ ...value, apiKey: event.target.value }))} placeholder={modelStatus.configured ? '服务端已配置，无需填写' : 'sk-…'} autoComplete="off" /></div></div><DialogFooter><Button variant="outline" onClick={() => setSettingsOpen(false)}>取消</Button><Button onClick={() => { setSettingsOpen(false); setNotice({ title: '模型设置已应用', detail: modelSettings.apiKey ? `后续问答将使用 ${modelSettings.model}。` : modelStatus.configured ? '继续使用服务端模型配置。' : '未填写密钥，将使用纯 RAG 检索模式。' }); }}>应用设置</Button></DialogFooter></DialogContent></Dialog>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除这份资料？</AlertDialogTitle><AlertDialogDescription>“{deleteTarget?.name}”的原文件、文本与全部检索片段都会被移除，此操作无法撤销。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => void deleteDocument()}>确认删除</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </main>
  );
}
