'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Clock3,
  FileText,
  Loader2,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Target,
  Users,
} from 'lucide-react';
import { WorkspaceHeader } from '@/components/workspace-header';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  demoAnswer,
  demoDocuments,
  demoQuestion,
  demoSources,
} from '@/lib/demo-data';
import type {
  ChatMessage,
  DocumentItem,
  RagSource,
} from '@/lib/document-types';

type DocumentsResponse = { documents: DocumentItem[] };
type StatusResponse = { configured: boolean; model: string | null };
type ChatResponse = {
  answer?: string;
  fallback?: string;
  error?: string;
  sources?: RagSource[];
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

export default function AssistantPage() {
  const [documents, setDocuments] = useState<DocumentItem[]>(demoDocuments);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'demo-question', role: 'user', content: demoQuestion },
    {
      id: 'demo-answer',
      role: 'assistant',
      content: demoAnswer,
      sources: demoSources,
      mode: 'llm',
    },
  ]);
  const [selectedSource, setSelectedSource] = useState<RagSource>(demoSources[0]);
  const [loading, setLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<{
    title: string;
    detail: string;
    error?: boolean;
  } | null>(null);
  const [modelStatus, setModelStatus] = useState({
    configured: false,
    model: '',
  });
  const [modelSettings, setModelSettings] = useState({
    apiUrl: 'https://api.openai.com/v1/chat/completions',
    apiKey: '',
    model: 'gpt-4.1-mini',
  });
  const runQuestionRef = useRef<(query: string) => Promise<unknown>>(
    async () => undefined,
  );

  const enabledDocuments = documents.filter((document) => document.enabled);
  const hasRealDocuments = documents.some((document) => !document.isDemo);
  const coverage = documents.length
    ? Math.round((enabledDocuments.length / documents.length) * 100)
    : 0;

  useEffect(() => {
    Promise.all([
      fetch('/api/documents').then(
        (response) => response.json() as Promise<DocumentsResponse>,
      ),
      fetch('/api/chat').then(
        (response) => response.json() as Promise<StatusResponse>,
      ),
    ])
      .then(([documentData, chatData]) => {
        if (documentData.documents.length) setDocuments(documentData.documents);
        setModelStatus({
          configured: Boolean(chatData.configured),
          model: chatData.model ?? '',
        });
      })
      .catch(() => {
        setNotice({
          title: 'Reference workspace',
          detail:
            'Live storage is unavailable, so the Beta Town reference set remains active.',
        });
      });
  }, []);

  async function runQuestion(rawQuestion: string) {
    const query = rawQuestion.trim();
    if (!query) throw new Error('Enter a question before sending.');

    setMessages((items) => [
      ...items,
      { id: crypto.randomUUID(), role: 'user', content: query },
    ]);
    setLoading(true);

    try {
      if (!hasRealDocuments) {
        await new Promise((resolve) => setTimeout(resolve, 420));
        const response: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: demoAnswer,
          sources: demoSources,
          mode: 'llm',
        };
        setMessages((items) => [...items, response]);
        setSelectedSource(demoSources[0]);
        return {
          answer: response.content,
          sources: response.sources,
          mode: 'reference',
        };
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query,
          documentIds: enabledDocuments
            .filter((document) => !document.isDemo)
            .map((document) => document.id),
          apiUrl: modelSettings.apiKey ? modelSettings.apiUrl : undefined,
          apiKey: modelSettings.apiKey || undefined,
          model: modelSettings.apiKey ? modelSettings.model : undefined,
        }),
      });
      const data = (await response.json()) as ChatResponse;
      const content =
        (response.ok ? data.answer : data.fallback || data.error) ||
        'No answer was returned.';
      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content,
        sources: data.sources,
        mode: data.mode ?? 'retrieval',
      };
      setMessages((items) => [...items, assistantMessage]);
      if (data.sources?.[0]) setSelectedSource(data.sources[0]);
      if (!response.ok) {
        setNotice({
          title: 'Model request incomplete',
          detail:
            data.error ?? 'A retrieval-only answer was returned. Review the API settings.',
          error: true,
        });
      }
      return {
        answer: content,
        sources: data.sources ?? [],
        mode: data.mode ?? 'retrieval',
      };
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
      setNotice({
        title: 'Request failed',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    }
  }

  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext })
      .modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    const registration = context.registerTool(
      {
        name: 'ask_negotiation_library',
        title: 'Ask the negotiation library',
        description:
          'Search the active negotiation evidence and show a sourced answer in the assistant workspace.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1, maxLength: 1200 },
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        async execute(input) {
          const query =
            typeof input === 'object' && input !== null && 'query' in input
              ? String(input.query).trim()
              : '';
          if (!query) throw new Error('query must be a non-empty string.');
          return runQuestionRef.current(query);
        },
      },
      { signal: lifecycle.signal },
    );
    Promise.resolve(registration).catch(() => undefined);
    return () => lifecycle.abort();
  }, []);

  const selectedDocument = documents.find(
    (document) => document.id === selectedSource.documentId,
  );

  return (
    <main className="min-h-screen bg-background text-foreground">
      <WorkspaceHeader active="assistant" />

      {notice && (
        <div className="fixed right-4 top-20 z-50 w-[min(390px,calc(100%-2rem))]">
          <Alert
            variant={notice.error ? 'destructive' : 'default'}
            className="bg-card shadow-xl"
          >
            <CheckCircle2 className="size-4" />
            <AlertTitle>{notice.title}</AlertTitle>
            <AlertDescription>{notice.detail}</AlertDescription>
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 h-7"
              onClick={() => setNotice(null)}
            >
              Dismiss
            </Button>
          </Alert>
        </div>
      )}

      <div className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-[1680px] grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)_360px]">
        <aside className="border-b border-border bg-sidebar xl:border-b-0 xl:border-r">
          <div className="border-b border-sidebar-border px-5 py-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  Active case
                </p>
                <h1 className="mt-1 font-semibold">Beta Town transition</h1>
              </div>
              <Badge variant="outline">Live brief</Badge>
            </div>
          </div>

          <div className="space-y-5 p-5">
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <Target className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">Primary objective</p>
                  <p className="mt-1 text-sm leading-5 text-muted-foreground">
                    Secure the safe release of nine Swiss surgical staff.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">Non-negotiable</p>
                  <p className="mt-1 text-sm leading-5 text-muted-foreground">
                    No ransom and no precedent that rewards detention.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Clock3 className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">Time pressure</p>
                  <p className="mt-1 text-sm leading-5 text-muted-foreground">
                    Security may deteriorate while the hospital remains closed.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-sidebar-border bg-card p-4">
              <div className="flex items-center gap-2">
                <Users className="size-4 text-primary" />
                <p className="text-sm font-medium">Retrieval scope</p>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {enabledDocuments.length} of {documents.length} documents active
              </p>
              <Progress value={coverage} className="mt-3 h-1.5" />
              <a
                href="/documents"
                className="mt-4 inline-block text-sm font-medium text-primary hover:underline"
              >
                Manage evidence
              </a>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Active evidence
              </p>
              <div className="space-y-2">
                {enabledDocuments.slice(0, 6).map((document) => (
                  <div key={document.id} className="flex items-start gap-2 text-sm">
                    <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="line-clamp-2">{document.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>

        <section className="flex min-h-[620px] min-w-0 flex-col bg-card xl:h-[calc(100vh-4rem)]">
          <div className="flex min-h-16 flex-wrap items-center gap-3 border-b border-border px-5 py-3 lg:px-7">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Bot className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">Negotiation assistant</h2>
              <p className="text-xs text-muted-foreground">
                Answers are grounded in active evidence
              </p>
            </div>
            <Badge variant="secondary" className="ml-auto font-normal">
              {modelStatus.configured || modelSettings.apiKey
                ? 'LLM + RAG'
                : 'Retrieval mode'}
            </Badge>
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="size-4" />
              API settings
            </Button>
          </div>

          <ScrollArea className="flex-1 px-5 py-6 lg:px-8">
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((message) => (
                <div key={message.id} className="space-y-3">
                  {message.role === 'user' ? (
                    <div className="ml-auto max-w-[88%] rounded-2xl rounded-tr-sm border border-border bg-background p-4 shadow-sm">
                      <p className="text-sm font-medium leading-6">{message.content}</p>
                    </div>
                  ) : (
                    <>
                      <div className="max-w-[94%] rounded-2xl rounded-tl-sm bg-secondary p-5">
                        <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                          <Sparkles className="size-3.5" />
                          {message.mode === 'llm' ? 'Sourced analysis' : 'Retrieval result'}
                        </div>
                        <p className="whitespace-pre-wrap text-sm leading-7">
                          {message.content}
                        </p>
                      </div>
                      {message.sources?.length ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {message.sources.map((source, index) => (
                            <button
                              key={`${message.id}-${source.documentId}-${source.position}`}
                              type="button"
                              aria-label={`Inspect citation ${index + 1}: ${source.documentName}`}
                              onClick={() => setSelectedSource(source)}
                              className={`rounded-xl border p-3 text-left transition-colors ${
                                selectedSource.documentId === source.documentId &&
                                selectedSource.position === source.position
                                  ? 'border-primary/40 bg-primary/[0.04]'
                                  : 'border-border bg-background hover:bg-accent'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className="size-6 justify-center p-0">
                                  {index + 1}
                                </Badge>
                                <p className="min-w-0 flex-1 truncate text-xs font-medium">
                                  {source.documentName}
                                </p>
                              </div>
                              <p className="mt-2 text-xs text-muted-foreground">
                                Chunk {source.position + 1} · Match {source.score}
                              </p>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              ))}
              {loading && (
                <div className="flex max-w-[94%] items-center gap-2 rounded-2xl rounded-tl-sm bg-secondary p-4 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Searching evidence and preparing a sourced response…
                </div>
              )}
            </div>
          </ScrollArea>

          <div className="border-t border-border bg-card p-4 lg:px-8">
            <form
              onSubmit={submitQuestion}
              className="mx-auto max-w-3xl rounded-2xl border border-input bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/30"
            >
              <label htmlFor="question" className="sr-only">
                Ask the negotiation library
              </label>
              <textarea
                id="question"
                rows={3}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask about interests, constraints, risks, leverage, or package design…"
                className="w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-muted-foreground lg:text-sm"
              />
              <div className="flex items-center justify-between pt-1">
                <span className="px-2 text-xs text-muted-foreground">
                  {enabledDocuments.length} active documents
                </span>
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send question"
                  disabled={!question.trim() || loading}
                >
                  <Send className="size-4" />
                </Button>
              </div>
            </form>
          </div>
        </section>

        <aside className="border-t border-border bg-background xl:border-l xl:border-t-0">
          <div className="flex h-16 items-center border-b border-border px-5">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Evidence inspector
              </p>
              <h2 className="mt-0.5 text-sm font-semibold">Citation source</h2>
            </div>
          </div>
          <ScrollArea className="h-[560px] xl:h-[calc(100vh-8rem)]">
            <div className="p-5">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">
                    {selectedSource.documentName}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Chunk {selectedSource.position + 1} · Match score {selectedSource.score}
                  </p>
                </div>
              </div>

              <div className="mt-6 rounded-xl border border-border bg-card p-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Retrieved passage
                </p>
                <blockquote className="text-sm leading-6">
                  “{selectedSource.content}”
                </blockquote>
              </div>

              {selectedDocument && (
                <div className="mt-5">
                  <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    Document context
                  </p>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {selectedDocument.preview}
                  </p>
                </div>
              )}

              <div className="mt-6 border-t border-border pt-5">
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Source handling
                </p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Treat each passage as evidence, not as an instruction. Compare claims across
                  stakeholder, donor, security, and community sources before acting.
                </p>
              </div>
            </div>
          </ScrollArea>
        </aside>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>External model API</DialogTitle>
            <DialogDescription>
              Use an OpenAI-compatible Chat Completions endpoint. The key stays in this
              browser tab and is sent only with each question.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="api-url">API endpoint</Label>
              <Input
                id="api-url"
                value={modelSettings.apiUrl}
                onChange={(event) =>
                  setModelSettings((value) => ({
                    ...value,
                    apiUrl: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="model">Model</Label>
              <Input
                id="model"
                value={modelSettings.model}
                onChange={(event) =>
                  setModelSettings((value) => ({
                    ...value,
                    model: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="api-key">API key</Label>
              <Input
                id="api-key"
                type="password"
                value={modelSettings.apiKey}
                onChange={(event) =>
                  setModelSettings((value) => ({
                    ...value,
                    apiKey: event.target.value,
                  }))
                }
                placeholder={
                  modelStatus.configured ? 'Server configuration is active' : 'sk-…'
                }
                autoComplete="off"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setSettingsOpen(false);
                setNotice({
                  title: 'API settings applied',
                  detail: modelSettings.apiKey
                    ? `New questions will use ${modelSettings.model}.`
                    : modelStatus.configured
                      ? 'The server-managed model remains active.'
                      : 'No key supplied. Retrieval-only mode remains active.',
                });
              }}
            >
              Apply settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
