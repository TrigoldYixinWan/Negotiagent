'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { WorkspaceHeader } from '@/components/workspace-header';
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
import { extractDocumentText } from '@/lib/client-pdf';
import { demoDocuments } from '@/lib/demo-data';
import type { DocumentItem } from '@/lib/document-types';

type DocumentsResponse = { documents: DocumentItem[] };
type DocumentResponse = { document: DocumentItem; error?: string };
type ErrorResponse = { error?: string };

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<DocumentItem[]>(demoDocuments);
  const [selectedId, setSelectedId] = useState(demoDocuments[0].id);
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{
    title: string;
    detail: string;
    error?: boolean;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selected =
    documents.find((document) => document.id === selectedId) ?? documents[0];
  const filteredDocuments = useMemo(
    () =>
      documents.filter((document) =>
        document.name.toLowerCase().includes(search.toLowerCase()),
      ),
    [documents, search],
  );
  const enabledDocuments = documents.filter((document) => document.enabled);
  const chunkTotal = documents.reduce(
    (sum, document) => sum + document.chunkCount,
    0,
  );

  useEffect(() => {
    fetch('/api/documents')
      .then((response) => response.json() as Promise<DocumentsResponse>)
      .then((data) => {
        if (data.documents.length) {
          setDocuments(data.documents);
          setSelectedId(data.documents[0].id);
        }
      })
      .catch(() => {
        setNotice({
          title: 'Reference workspace',
          detail:
            'The document service is unavailable, so the Beta Town reference set remains visible.',
        });
      });
  }, []);

  async function selectDocument(document: DocumentItem) {
    setSelectedId(document.id);
    if (document.extractedText || document.isDemo) return;
    try {
      const response = await fetch(
        `/api/documents?id=${encodeURIComponent(document.id)}`,
      );
      const data = (await response.json()) as DocumentResponse;
      if (!response.ok) throw new Error(data.error ?? 'Unable to open document.');
      setDocuments((items) =>
        items.map((item) => (item.id === document.id ? data.document : item)),
      );
    } catch (error) {
      setNotice({
        title: 'Document unavailable',
        detail: error instanceof Error ? error.message : 'Unable to open document.',
        error: true,
      });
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
        const text = await extractDocumentText(file);
        const form = new FormData();
        form.set('file', file);
        form.set('extractedText', text);
        const response = await fetch('/api/documents', {
          method: 'POST',
          body: form,
        });
        const data = (await response.json()) as DocumentResponse;
        if (!response.ok) throw new Error(data.error ?? 'Upload failed.');
        uploaded.push({ ...data.document, extractedText: text });
      } catch (error) {
        failures.push(
          `${file.name}: ${error instanceof Error ? error.message : 'Upload failed.'}`,
        );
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
      title: failures.length ? 'Some files were not added' : 'Evidence added',
      detail: failures.length
        ? failures.join(' ')
        : `${uploaded.length} document${uploaded.length === 1 ? '' : 's'} stored and indexed for retrieval.`,
      error: failures.length > 0,
    });
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function toggleDocument(document: DocumentItem, enabled: boolean) {
    setDocuments((items) =>
      items.map((item) =>
        item.id === document.id ? { ...item, enabled } : item,
      ),
    );
    if (document.isDemo) return;

    const response = await fetch('/api/documents', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: document.id, enabled }),
    });
    if (!response.ok) {
      setDocuments((items) =>
        items.map((item) =>
          item.id === document.id ? { ...item, enabled: !enabled } : item,
        ),
      );
      const data = (await response.json()) as ErrorResponse;
      setNotice({
        title: 'Retrieval scope unchanged',
        detail: data.error ?? 'Please try again.',
        error: true,
      });
    }
  }

  async function deleteDocument() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);

    if (!target.isDemo) {
      const response = await fetch(
        `/api/documents?id=${encodeURIComponent(target.id)}`,
        { method: 'DELETE' },
      );
      if (!response.ok) {
        const data = (await response.json()) as ErrorResponse;
        setNotice({
          title: 'Delete failed',
          detail: data.error ?? 'Please try again.',
          error: true,
        });
        return;
      }
    }

    setDocuments((items) => {
      const next = items.filter((item) => item.id !== target.id);
      if (selectedId === target.id) setSelectedId(next[0]?.id ?? '');
      return next;
    });
    setNotice({
      title: 'Document removed',
      detail: `${target.name} is no longer available to the workspace.`,
    });
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <WorkspaceHeader active="documents" />
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
        multiple
        className="hidden"
        onChange={(event) => void uploadFiles(event.target.files)}
      />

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

      <section className="border-b border-border bg-primary/[0.045] px-4 py-3 lg:px-6">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            Active case: Beta Town staff release
          </div>
          <span className="text-muted-foreground">
            Objective: secure nine Swiss staff while protecting the no-ransom policy
          </span>
          <a href="/assistant" className="ml-auto font-medium text-primary hover:underline">
            Open negotiation assistant
          </a>
        </div>
      </section>

      <div className="mx-auto grid min-h-[calc(100vh-7.25rem)] max-w-[1680px] grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="border-b border-border bg-sidebar lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between px-4 py-4">
            <div>
              <h1 className="text-base font-semibold">Evidence library</h1>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {documents.length} documents · {chunkTotal} retrieval chunks
              </p>
            </div>
            <Button
              size="icon"
              variant="outline"
              aria-label="Upload documents"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
            </Button>
          </div>

          <div className="px-4 pb-3">
            <Button
              className="w-full justify-center bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              {uploading ? 'Extracting and indexing…' : 'Upload PDF, TXT, or MD'}
            </Button>
          </div>

          <div className="px-4 pb-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search evidence"
                className="bg-card pl-9"
                aria-label="Search evidence"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 border-y border-sidebar-border px-4 py-3 text-sm text-muted-foreground">
            <FolderOpen className="size-4" aria-hidden="true" />
            <span>{enabledDocuments.length} documents active in RAG</span>
          </div>

          <ScrollArea className="h-[430px] lg:h-[calc(100vh-18rem)]">
            <div className="space-y-1.5 p-3">
              {filteredDocuments.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-label={`Open ${item.name}`}
                  onClick={() => void selectDocument(item)}
                  className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selectedId === item.id
                      ? 'border-primary/20 bg-card shadow-sm'
                      : 'border-transparent hover:bg-sidebar-accent'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                      <FileText className="size-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-medium leading-5">
                        {item.name}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{item.fileType}</span>
                        <span>·</span>
                        <span>{item.chunkCount} chunks</span>
                        {item.isDemo && (
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                            Reference
                          </Badge>
                        )}
                        <span
                          className={`ml-auto size-1.5 rounded-full ${
                            item.enabled ? 'bg-emerald-500' : 'bg-muted-foreground/35'
                          }`}
                          aria-label={item.enabled ? 'Active in retrieval' : 'Excluded from retrieval'}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              ))}
              {!filteredDocuments.length && (
                <div className="px-4 py-10 text-center text-sm text-muted-foreground">
                  No matching documents
                </div>
              )}
            </div>
          </ScrollArea>
        </aside>

        <section className="min-w-0 bg-card">
          {selected ? (
            <>
              <div className="flex min-h-16 flex-wrap items-center gap-3 border-b border-border px-5 py-3 lg:px-7">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{selected.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(selected.sizeBytes)} · Updated {formatTime(selected.updatedAt)}
                  </p>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <div className="hidden items-center gap-2 sm:flex">
                    <Label
                      htmlFor={`rag-${selected.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      Include in RAG
                    </Label>
                    <Switch
                      id={`rag-${selected.id}`}
                      checked={selected.enabled}
                      onCheckedChange={(checked) =>
                        void toggleDocument(selected, checked)
                      }
                    />
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Document actions"
                        />
                      }
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() =>
                          void toggleDocument(selected, !selected.enabled)
                        }
                      >
                        {selected.enabled
                          ? 'Exclude from retrieval'
                          : 'Include in retrieval'}
                      </DropdownMenuItem>
                      {!selected.isDemo && (
                        <DropdownMenuItem
                          render={
                            <a
                              aria-label={`Download ${selected.name}`}
                              href={`/api/documents?id=${encodeURIComponent(selected.id)}&download=1`}
                            />
                          }
                        >
                          <Download className="size-4" />
                          Download original
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setDeleteTarget(selected)}
                      >
                        <Trash2 className="size-4" />
                        Delete document
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              <ScrollArea className="h-[650px] lg:h-[calc(100vh-11.25rem)]">
                <article className="mx-auto max-w-4xl px-5 py-8 lg:px-12 lg:py-12">
                  <div className="mb-7 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <Badge variant="secondary">{selected.fileType}</Badge>
                    {selected.category && <span>{selected.category}</span>}
                    <span>·</span>
                    <span>{selected.chunkCount} retrieval chunks</span>
                  </div>
                  <h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight lg:text-3xl">
                    {selected.name.replace(/\.(pdf|txt|md)$/i, '').replaceAll('_', ' ')}
                  </h2>
                  <p className="mt-3 text-sm text-muted-foreground">
                    {selected.enabled
                      ? 'Available to the negotiation assistant'
                      : 'Excluded from assistant retrieval'}
                  </p>
                  <div className="mt-9 whitespace-pre-wrap break-words text-[16px] leading-8 text-foreground/88">
                    {selected.extractedText ||
                      selected.preview ||
                      'Loading document text…'}
                  </div>
                </article>
              </ScrollArea>
            </>
          ) : (
            <div className="flex min-h-[480px] items-center justify-center p-8 text-center">
              <div>
                <FileText className="mx-auto mb-4 size-8 text-muted-foreground" />
                <h2 className="font-semibold">No documents yet</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Upload evidence to begin building the negotiation record.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this document?</AlertDialogTitle>
            <AlertDialogDescription>
              The original file, extracted text, and every retrieval chunk for “
              {deleteTarget?.name}” will be removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void deleteDocument()}
            >
              Delete document
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
