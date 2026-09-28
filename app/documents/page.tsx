'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderCog,
  Globe2,
  Loader2,
  LockKeyhole,
  MoreHorizontal,
  Search,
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { extractDocumentText } from '@/lib/client-pdf';
import type { DocumentItem, DocumentVisibility } from '@/lib/document-types';
import {
  detectLocalWorkspace,
  fileToBase64,
  getDocumentsEndpoint,
  readWorkspaceMode,
  saveWorkspaceMode,
  setLocalWorkspaceRoot,
  type WorkspaceMode,
} from '@/lib/workspace-client';

type DocumentsResponse = { documents: DocumentItem[] };
type DocumentResponse = { document: DocumentItem; error?: string };
type ErrorResponse = { error?: string };

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('cloud');
  const [localWorkspace, setLocalWorkspace] = useState<{
    root: string;
    name: string;
    allowedRoot: string;
  } | null>(null);
  const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
  const [workspacePath, setWorkspacePath] = useState('');
  const [workspaceChanging, setWorkspaceChanging] = useState(false);
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadVisibility, setUploadVisibility] =
    useState<DocumentVisibility>('only_me');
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
  const activeCount = documents.filter((document) => document.enabled).length;

  useEffect(() => {
    async function initializeWorkspace() {
      let preferred = readWorkspaceMode();
      try {
        const workspace = await detectLocalWorkspace();
        setLocalWorkspace(workspace);
        setWorkspacePath(workspace.root);
      } catch {
        if (preferred === 'local') preferred = 'cloud';
      }
      setWorkspaceMode(preferred);
      saveWorkspaceMode(preferred);
      await loadDocuments(preferred);
    }
    void initializeWorkspace();
  }, []);

  async function loadDocuments(mode: WorkspaceMode) {
    try {
      const response = await fetch(getDocumentsEndpoint(mode));
      const data = (await response.json()) as DocumentsResponse & ErrorResponse;
      if (!response.ok) throw new Error(data.error ?? 'Unable to load documents.');
      setDocuments(data.documents);
      setSelectedId(data.documents[0]?.id ?? '');
    } catch (error) {
      setDocuments([]);
      setSelectedId('');
      setNotice({
        title: 'Workspace unavailable',
        detail: error instanceof Error ? error.message : 'Unable to load documents.',
        error: true,
      });
    }
  }

  async function changeWorkspace(mode: WorkspaceMode) {
    setWorkspaceMode(mode);
    saveWorkspaceMode(mode);
    setDocuments([]);
    setSelectedId('');
    await loadDocuments(mode);
  }

  async function applyLocalWorkspace() {
    setWorkspaceChanging(true);
    setNotice(null);
    try {
      const workspace = await setLocalWorkspaceRoot(workspacePath);
      setLocalWorkspace(workspace);
      setWorkspacePath(workspace.root);
      setWorkspaceMode('local');
      saveWorkspaceMode('local');
      await loadDocuments('local');
      setWorkspaceDialogOpen(false);
      setNotice({
        title: 'Local folder selected',
        detail: `Uploads and retrieval now use ${workspace.root}.`,
      });
    } catch (error) {
      setNotice({
        title: 'Folder unavailable',
        detail: error instanceof Error ? error.message : 'Unable to use this folder.',
        error: true,
      });
    } finally {
      setWorkspaceChanging(false);
    }
  }

  async function selectDocument(document: DocumentItem) {
    setSelectedId(document.id);
    if (document.extractedText || document.isDemo) return;
    try {
      const response = await fetch(
        `${getDocumentsEndpoint(workspaceMode)}?id=${encodeURIComponent(document.id)}`,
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
        let body: FormData | string;
        let headers: HeadersInit | undefined;
        if (workspaceMode === 'local') {
          body = JSON.stringify({
            name: file.name,
            mimeType: file.type,
            extractedText: text,
            visibility: uploadVisibility,
            contentBase64: await fileToBase64(file),
          });
          headers = { 'content-type': 'application/json' };
        } else {
          const form = new FormData();
          form.set('file', file);
          form.set('extractedText', text);
          form.set('visibility', uploadVisibility);
          body = form;
        }
        const response = await fetch(getDocumentsEndpoint(workspaceMode), {
          method: 'POST',
          headers,
          body,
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
        : `${uploaded.length} document${uploaded.length === 1 ? '' : 's'} stored as ${uploadVisibility === 'public' ? 'Public' : 'Only me'} and indexed.`,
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
    const response = await fetch(getDocumentsEndpoint(workspaceMode), {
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

    const response = await fetch(
      `${getDocumentsEndpoint(workspaceMode)}?id=${encodeURIComponent(target.id)}`,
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
        accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
        multiple
        className="hidden"
        onChange={(event) => void uploadFiles(event.target.files)}
      />

      {notice && (
        <div className="fixed right-4 top-20 z-50 w-[min(390px,calc(100%-2rem))]">
          <Alert variant={notice.error ? 'destructive' : 'default'} className="bg-card shadow-xl">
            <CheckCircle2 className="size-4" />
            <AlertTitle>{notice.title}</AlertTitle>
            <AlertDescription>{notice.detail}</AlertDescription>
            <Button variant="ghost" size="sm" className="mt-2 h-7" onClick={() => setNotice(null)}>
              Dismiss
            </Button>
          </Alert>
        </div>
      )}

      <div className="mx-auto max-w-7xl px-4 py-5 lg:px-6 lg:py-7">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-lg font-semibold">Documents</h1>
            <p className="text-sm text-muted-foreground">
              {workspaceMode === 'local' ? localWorkspace?.root || 'Local root' : 'Cloud storage'} ·{' '}
              {documents.length} files · {activeCount} active in RAG
            </p>
          </div>
          <div className="ml-auto flex w-full flex-wrap gap-2 sm:w-auto">
            <Select
              value={workspaceMode}
              onValueChange={(value) => void changeWorkspace(value as WorkspaceMode)}
            >
              <SelectTrigger className="h-9 w-40" aria-label="Storage workspace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="cloud">Cloud storage</SelectItem>
                <SelectItem value="local" disabled={!localWorkspace}>
                  Local root
                </SelectItem>
              </SelectContent>
            </Select>
            {workspaceMode === 'local' && localWorkspace && (
              <Button
                variant="outline"
                onClick={() => {
                  setWorkspacePath(localWorkspace.root);
                  setWorkspaceDialogOpen(true);
                }}
              >
                <FolderCog className="size-4" />
                Choose folder
              </Button>
            )}
            <div className="relative min-w-0 flex-1 sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search documents"
                className="pl-9"
              />
            </div>
            <Select
              value={uploadVisibility}
              onValueChange={(value) =>
                setUploadVisibility(value as DocumentVisibility)
              }
            >
              <SelectTrigger className="h-9 w-32" aria-label="Upload visibility">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="only_me">
                  <LockKeyhole className="size-4" />
                  Only me
                </SelectItem>
                <SelectItem value="public">
                  <Globe2 className="size-4" />
                  Public
                </SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {uploading ? 'Indexing…' : 'Upload'}
            </Button>
          </div>
        </div>

        <div className="grid min-h-[650px] overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="border-b border-border bg-sidebar lg:border-b-0 lg:border-r">
            <ScrollArea className="h-72 lg:h-[calc(100vh-10.5rem)] lg:min-h-[650px]">
              <div className="space-y-1 p-2.5">
                {filteredDocuments.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void selectDocument(item)}
                    className={`flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selectedId === item.id ? 'bg-card shadow-sm' : 'hover:bg-sidebar-accent'
                    }`}
                  >
                    <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-medium leading-5">{item.name}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {item.fileType} · {item.enabled ? 'RAG on' : 'RAG off'} ·{' '}
                        {item.visibility === 'public' ? 'Public' : 'Only me'}
                      </p>
                    </div>
                  </button>
                ))}
                {!filteredDocuments.length && (
                  <p className="px-3 py-10 text-center text-sm text-muted-foreground">No matching documents</p>
                )}
              </div>
            </ScrollArea>
          </aside>

          <section className="min-w-0">
            {selected ? (
              <>
                <div className="flex min-h-16 flex-wrap items-center gap-3 border-b border-border px-4 py-3 lg:px-6">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{selected.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(selected.sizeBytes)} · {selected.chunkCount} chunks
                    </p>
                  </div>
                  <Badge variant={selected.visibility === 'public' ? 'outline' : 'secondary'}>
                    {selected.visibility === 'public' ? (
                      <Globe2 className="size-3" />
                    ) : (
                      <LockKeyhole className="size-3" />
                    )}
                    {selected.visibility === 'public' ? 'Public' : 'Only me'}
                  </Badge>
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`rag-${selected.id}`} className="text-sm">Use in RAG</Label>
                    <Switch
                      id={`rag-${selected.id}`}
                      checked={selected.enabled}
                      onCheckedChange={(checked) => void toggleDocument(selected, checked)}
                    />
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Document actions" />}>
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        render={
                          <a
                            href={`${getDocumentsEndpoint(workspaceMode)}?id=${encodeURIComponent(selected.id)}&download=1`}
                          />
                        }
                      >
                        <Download className="size-4" />
                        Download original
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(selected)}>
                        <Trash2 className="size-4" />
                        Delete document
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <ScrollArea className="h-[585px] lg:h-[calc(100vh-14.5rem)] lg:min-h-[585px]">
                  <article className="mx-auto max-w-4xl px-5 py-7 lg:px-10 lg:py-9">
                    <div className="mb-5 flex items-center gap-2">
                      <Badge variant="secondary">{selected.fileType}</Badge>
                      {selected.category && <span className="text-sm text-muted-foreground">{selected.category}</span>}
                    </div>
                    <div className="whitespace-pre-wrap break-words text-base leading-8 text-foreground/88">
                      {selected.extractedText || selected.preview || 'Loading document text…'}
                    </div>
                  </article>
                </ScrollArea>
              </>
            ) : (
              <div className="flex min-h-[520px] items-center justify-center p-8 text-center">
                <div>
                  <FileText className="mx-auto size-7 text-muted-foreground" />
                  <p className="mt-3 text-sm text-muted-foreground">
                    Upload a PDF, DOCX, TXT, or MD document to begin.
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this document?</AlertDialogTitle>
            <AlertDialogDescription>
              The original file, extracted text, and retrieval chunks for “{deleteTarget?.name}” will be removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void deleteDocument()}>
              Delete document
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={workspaceDialogOpen} onOpenChange={setWorkspaceDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose local storage folder</DialogTitle>
            <DialogDescription>
              Enter an absolute directory on the machine running the local workspace service.
              The directory is created when it does not exist.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="workspace-path">Server directory</Label>
            <Input
              id="workspace-path"
              value={workspacePath}
              onChange={(event) => setWorkspacePath(event.target.value)}
              placeholder="D:\\NegotiationWorkspaces\\Matter-001"
              autoComplete="off"
            />
            <p className="break-all text-xs text-muted-foreground">
              Allowed root: {localWorkspace?.allowedRoot}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWorkspaceDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => void applyLocalWorkspace()}
              disabled={workspaceChanging || !workspacePath.trim()}
            >
              {workspaceChanging && <Loader2 className="size-4 animate-spin" />}
              Use folder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
