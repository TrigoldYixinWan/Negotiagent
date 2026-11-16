'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  BriefcaseBusiness,
  CheckCircle2,
  CircleAlert,
  FileSearch,
  Loader2,
  MessageSquareText,
  Plus,
  Send,
  Settings2,
  Sparkles,
  UserRound,
  WandSparkles,
} from 'lucide-react';
import { WorkspaceHeader } from '@/components/workspace-header';
import { Agenda } from '@/components/session/agenda';
import { GraphBrowser } from '@/components/session/graph-browser';
import {
  GoalChecklist,
  GoalResults,
} from '@/components/session/goal-checklist';
import { projectAgenda } from '@/lib/negotiation-graph';
import { legacyAgenda } from '@/lib/prepared-graph';
import { PreparationShell } from '@/components/session/preparation-shell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  PROCESS_STAGES,
  type LiveChatMessage,
  type LiveSessionSnapshot,
  type SessionMode,
} from '@/lib/live-session';
import type { RagSource } from '@/lib/document-types';
import {
  loadEnabledLocalPreparationDocuments,
  queryNeedsLocalSourceRetrieval,
  readWorkspaceMode,
  saveWorkspaceMode,
  searchLocalWorkspace,
  type LocalPreparationDocument,
  type WorkspaceMode,
} from '@/lib/workspace-client';

const SESSION_STORAGE_KEY = 'accord-desk-live-session-id';
const API_URL_STORAGE_KEY = 'accord-desk-live-api-url';
const MODEL_STORAGE_KEY = 'accord-desk-live-model';

type Notice = {
  title: string;
  detail: string;
  error?: boolean;
};

type PendingOperation =
  | 'loading-documents'
  | 'preparing'
  | 'prepare-llm'
  | 'searching-sources'
  | 'answering'
  | 'chat-llm';

const pendingLabels: Record<PendingOperation, string> = {
  'loading-documents': 'Loading selected documents…',
  preparing: 'Preparing negotiation…',
  'prepare-llm': 'Waiting for LLM · preparing negotiation…',
  'searching-sources': 'Searching original sources…',
  answering: 'Preparing an answer…',
  'chat-llm': 'Waiting for LLM · answering question…',
};

type ChatResult = {
  message: LiveChatMessage;
  contextStrategy: 'bulk' | 'prepared-brief';
  documentCount: number;
  retrievalUsed: boolean;
  sources: RagSource[];
  error?: string;
};

type PatchAction = {
  action: 'goal' | 'link_goals' | 'stage' | 'mode' | 'technique' | 'prepare';
  outcome?: string;
  nodeId?: string;
  checked?: boolean;
  stageId?: string;
  mode?: SessionMode;
  techniqueId?: string;
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  workspaceMode?: WorkspaceMode;
  workspaceDocuments?: LocalPreparationDocument[];
};

type PreparationRecord = {
  status?: unknown;
  id?: unknown;
  runId?: unknown;
  runIndex?: unknown;
  runNumber?: unknown;
  segment?: unknown;
  segmentId?: unknown;
  segmentNumber?: unknown;
  negotiationSegmentId?: unknown;
  error?: unknown;
  message?: unknown;
};

type PreparationSnapshot = Omit<LiveSessionSnapshot, 'session'> & {
  session: LiveSessionSnapshot['session'] & {
    preparation?: unknown;
  };
  preparationStatus?: unknown;
  preparationRun?: unknown;
};

type PreparationInfo = {
  reported: boolean;
  state: 'not_started' | 'preparing' | 'ready' | 'failed';
  runId: string | null;
  segmentId: string;
  error: string | null;
};

function scalarLabel(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

function recordValue(value: unknown): PreparationRecord | null {
  return value && typeof value === 'object'
    ? (value as PreparationRecord)
    : null;
}

function preparationInfo(
  snapshot: PreparationSnapshot | null,
): PreparationInfo {
  if (!snapshot) {
    return {
      reported: false,
      state: 'not_started',
      runId: null,
      segmentId: 'pending',
      error: null,
    };
  }

  const sessionPreparation = recordValue(snapshot.session.preparation);
  const rootRun = recordValue(snapshot.preparationRun);
  const record = rootRun || sessionPreparation;
  const rawStatus = scalarLabel(
    snapshot.preparationStatus ?? record?.status,
  ).toLowerCase();
  const reported =
    snapshot.preparationStatus !== undefined ||
    snapshot.preparationRun !== undefined ||
    snapshot.session.preparation !== undefined;

  let state: PreparationInfo['state'] = 'not_started';
  if (
    [
      'ready',
      'prepared',
      'complete',
      'completed',
      'success',
      'succeeded',
    ].includes(rawStatus)
  ) {
    state = 'ready';
  } else if (
    ['preparing', 'running', 'pending', 'queued', 'in_progress'].includes(
      rawStatus,
    )
  ) {
    state = 'preparing';
  } else if (['failed', 'error'].includes(rawStatus)) {
    state = 'failed';
  }

  const rawRun =
    scalarLabel(record?.runId) ||
    scalarLabel(snapshot.session.currentPreparationRunId) ||
    scalarLabel(record?.runIndex) ||
    scalarLabel(record?.runNumber) ||
    scalarLabel(record?.id) ||
    (record ? '' : scalarLabel(snapshot.preparationRun));
  const rawSegment =
    scalarLabel(record?.segmentNumber) ||
    scalarLabel(record?.segmentId) ||
    scalarLabel(record?.negotiationSegmentId) ||
    scalarLabel(record?.segment);
  const error =
    scalarLabel(record?.error) ||
    scalarLabel(record?.message) ||
    scalarLabel(snapshot.session.preparationError) ||
    null;

  return {
    reported,
    state,
    runId: rawRun || null,
    segmentId: rawSegment || snapshot.session.id.slice(0, 8),
    error,
  };
}

async function readJson<T>(response: Response) {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(
      data.error || `The request failed with status ${response.status}.`,
    );
  }
  return data;
}

function latestTechnique(snapshot: LiveSessionSnapshot | null) {
  if (!snapshot) return null;
  const event = [...snapshot.events]
    .reverse()
    .find((item) =>
      ['technique_opened', 'technique_closed', 'technique'].includes(
        item.eventType,
      ),
    );
  if (!event || event.eventType === 'technique_closed' || !event.value) {
    return null;
  }
  try {
    const value = JSON.parse(event.value) as { techniqueId?: string };
    return value.techniqueId?.trim() || null;
  } catch {
    return event.value === 'none' || event.value === 'closed'
      ? null
      : event.value;
  }
}

export default function LiveSessionPage() {
  const [snapshot, setSnapshot] = useState<PreparationSnapshot | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [creating, setCreating] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [preparedFallback, setPreparedFallback] = useState(false);
  const [preparationError, setPreparationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [question, setQuestion] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [pendingOperation, setPendingOperation] =
    useState<PendingOperation | null>(null);
  const [serverModelConfigured, setServerModelConfigured] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('cloud');
  const [selectedSource, setSelectedSource] = useState<RagSource | null>(null);
  const [openTechnique, setOpenTechnique] = useState<string | null>(null);
  const [chatContext, setChatContext] = useState<{
    documentCount: number;
    retrievalUsed: boolean;
  } | null>(null);
  const [modelSettings, setModelSettings] = useState({
    apiUrl: 'https://api.openai.com/v1/chat/completions',
    apiKey: '',
    model: 'gpt-4.1-mini',
  });
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionResult, setConnectionResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeSessionIdRef = useRef<string | null>(null);

  async function testConnection() {
    setTestingConnection(true);
    setConnectionResult(null);
    try {
      const response = await fetch('/api/llm/connection', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(modelSettings.apiKey ? modelSettings : {}),
      });
      const result = await readJson<{
        source: 'page' | 'server';
        model: string;
        endpointHost: string;
      }>(response);
      if (result.source === 'server') setServerModelConfigured(true);
      setConnectionResult({
        ok: true,
        message: `Connected using ${result.source === 'server' ? 'server' : 'page'} settings: ${result.model} at ${result.endpointHost}. JSON output verified.`,
      });
    } catch (error) {
      setConnectionResult({
        ok: false,
        message:
          error instanceof Error ? error.message : 'Connection test failed.',
      });
    } finally {
      setTestingConnection(false);
    }
  }

  const createSession = useCallback(
    async (title = 'Live negotiation session') => {
      const response = await fetch('/api/live-session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      const next = await readJson<PreparationSnapshot>(response);
      window.localStorage.setItem(SESSION_STORAGE_KEY, next.session.id);
      activeSessionIdRef.current = next.session.id;
      setSnapshot(next);
      setOpenTechnique(latestTechnique(next));
      setPreparedFallback(false);
      setPreparationError(null);
      return next;
    },
    [],
  );

  const restoreSession = useCallback(async (sessionId: string) => {
    const response = await fetch(
      `/api/live-session?sessionId=${encodeURIComponent(sessionId)}`,
      { cache: 'no-store' },
    );
    const next = await readJson<PreparationSnapshot>(response);
    activeSessionIdRef.current = next.session.id;
    setSnapshot(next);
    setOpenTechnique(latestTechnique(next));
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      const storedUrl = window.localStorage.getItem(API_URL_STORAGE_KEY);
      const storedModel = window.localStorage.getItem(MODEL_STORAGE_KEY);
      setWorkspaceMode(readWorkspaceMode());
      setModelSettings((current) => ({
        ...current,
        apiUrl: storedUrl || current.apiUrl,
        model: storedModel || current.model,
      }));

      try {
        const storedId = window.localStorage.getItem(SESSION_STORAGE_KEY);
        if (storedId) {
          try {
            await restoreSession(storedId);
            return;
          } catch {
            window.localStorage.removeItem(SESSION_STORAGE_KEY);
          }
        }
        await createSession();
      } catch (error) {
        if (!active) return;
        setNotice({
          title: 'Live session unavailable',
          detail:
            error instanceof Error
              ? error.message
              : 'Unable to initialize the session.',
          error: true,
        });
      } finally {
        if (active) setInitializing(false);
      }
    }
    void initialize();
    return () => {
      active = false;
    };
  }, [createSession, restoreSession]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [snapshot?.chatMessages.length, chatLoading]);

  useEffect(() => {
    let active = true;
    void fetch('/api/chat')
      .then((response) => response.json() as Promise<{ configured?: boolean }>)
      .then((status) => {
        if (active) setServerModelConfigured(status.configured === true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const patchSession = useCallback(
    async (action: PatchAction) => {
      if (!snapshot) throw new Error('The live session has not loaded yet.');
      const response = await fetch('/api/live-session', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: snapshot.session.id,
          ...action,
          clientEventId: crypto.randomUUID(),
        }),
      });
      return readJson<PreparationSnapshot>(response);
    },
    [snapshot],
  );

  const agendaItems = useMemo(
    () =>
      snapshot?.assistantGraph?.graph.topics.length
        ? projectAgenda(snapshot.assistantGraph.graph)
        : legacyAgenda(
            snapshot?.preparationRun?.brief,
            snapshot?.preparationRun?.modules,
          ),
    [snapshot],
  );
  const goalNodes = useMemo(
    () =>
      (snapshot?.nodes ?? [])
        .filter((node) => node.kind === 'goal')
        .sort((a, b) => a.position - b.position),
    [snapshot],
  );

  const checkedGoals = goalNodes.filter(
    (node) => node.metadata.checked === true,
  );
  const selectedGoal = goalNodes.find((node) => node.id === selectedGoalId);
  const preparedGraph = snapshot?.assistantGraph?.graph;
  const filteredGraph =
    preparedGraph && selectedGoal
      ? {
          ...preparedGraph,
          topics: preparedGraph.topics.filter(
            (topic) =>
              Array.isArray(selectedGoal.metadata.topicIds) &&
              selectedGoal.metadata.topicIds.includes(topic.id),
          ),
        }
      : preparedGraph;
  const activeStage = snapshot?.session.activeStage || PROCESS_STAGES[0].id;
  const mode = snapshot?.session.mode || 'smart';
  const preparation = preparationInfo(snapshot);
  const preparationIsRunning = preparing || preparation.state === 'preparing';
  const preparationIsReady =
    (preparation.state === 'ready' || preparedFallback) &&
    !preparationIsRunning;
  const visiblePreparationError = preparationIsRunning
    ? null
    : preparationError ||
      (preparation.state === 'failed'
        ? preparation.error || 'The preparation run did not complete.'
        : null);

  async function changeMode(nextMode: SessionMode) {
    if (!snapshot || nextMode === mode) return;
    const previous = snapshot;
    setSnapshot({
      ...snapshot,
      session: { ...snapshot.session, mode: nextMode },
    });
    try {
      setSnapshot(await patchSession({ action: 'mode', mode: nextMode }));
    } catch (error) {
      setSnapshot(previous);
      setNotice({
        title: 'Mode was not changed',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    }
  }

  async function prepareNegotiation() {
    if (!snapshot || mode !== 'smart' || preparing) return;
    const preparedSessionId = snapshot.session.id;
    setPreparing(true);
    setPendingOperation('loading-documents');
    setPreparedFallback(false);
    setPreparationError(null);
    setNotice(null);
    setChatContext(null);
    setOpenTechnique(null);
    try {
      const activeWorkspaceMode = readWorkspaceMode();
      setWorkspaceMode(activeWorkspaceMode);
      const workspaceDocuments =
        activeWorkspaceMode === 'local'
          ? await loadEnabledLocalPreparationDocuments()
          : undefined;
      setPendingOperation(
        modelSettings.apiKey || serverModelConfigured
          ? 'prepare-llm'
          : 'preparing',
      );
      const next = await patchSession({
        action: 'prepare',
        apiUrl: modelSettings.apiKey ? modelSettings.apiUrl : undefined,
        apiKey: modelSettings.apiKey || undefined,
        model: modelSettings.apiKey ? modelSettings.model : undefined,
        workspaceMode: activeWorkspaceMode,
        workspaceDocuments,
      });
      if (activeSessionIdRef.current !== preparedSessionId) return;
      const nextPreparation = preparationInfo(next);
      setSnapshot(next);
      setOpenTechnique(latestTechnique(next));

      if (!nextPreparation.reported) {
        setPreparedFallback(true);
      }
      if (nextPreparation.state === 'failed') {
        setPreparationError(
          nextPreparation.error || 'The preparation run did not complete.',
        );
        return;
      }
      if (nextPreparation.state !== 'preparing') {
        setNotice({
          title: 'Negotiation prepared',
          detail: `${next.preparationRun?.documentCount ?? 0} labeled document${next.preparationRun?.documentCount === 1 ? '' : 's'} coordinated into run ${nextPreparation.runId || 'ready'}.`,
        });
      }
    } catch (error) {
      if (activeSessionIdRef.current !== preparedSessionId) return;
      const detail =
        error instanceof Error
          ? error.message
          : 'Unable to prepare the negotiation.';
      try {
        await restoreSession(snapshot.session.id);
      } catch {
        // Keep the last local snapshot when the status refresh is unavailable.
      }
      setPreparationError(detail);
      setNotice({
        title: 'Preparation failed',
        detail,
        error: true,
      });
    } finally {
      if (activeSessionIdRef.current === preparedSessionId) {
        setPreparing(false);
        setPendingOperation(null);
      }
    }
  }

  function changeDocumentWorkspace(nextMode: WorkspaceMode) {
    setWorkspaceMode(nextMode);
    saveWorkspaceMode(nextMode);
    setNotice({
      title: 'Document workspace changed',
      detail:
        nextMode === 'local'
          ? 'The next preparation run will read enabled documents from the selected local root.'
          : 'The next preparation run will read enabled documents from cloud storage.',
    });
  }

  async function startNewSession() {
    if (creating || preparationIsRunning || chatLoading) return;
    setCreating(true);
    setNotice(null);
    try {
      await createSession();
      setQuestion('');
      setChatContext(null);
      setPreparing(false);
      setChatLoading(false);
      setPendingOperation(null);
      setNotice({
        title: 'New live session ready',
        detail: 'A fresh interaction trajectory is now being recorded.',
      });
    } catch (error) {
      setNotice({
        title: 'New session was not created',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    } finally {
      setCreating(false);
    }
  }

  async function sendQuestion(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || mode !== 'smart' || !preparationIsReady || chatLoading)
      return;
    const query = question.trim();
    if (!query) return;
    const questionSessionId = snapshot.session.id;

    const temporaryMessage: LiveChatMessage = {
      id: `pending-${crypto.randomUUID()}`,
      sessionId: questionSessionId,
      preparationRunId: snapshot.session.currentPreparationRunId,
      turnIndex:
        Math.max(
          -1,
          ...snapshot.chatMessages.map((message) => message.turnIndex),
        ) + 1,
      role: 'user',
      content: query,
      createdAt: Date.now(),
      sentences: [],
    };
    setQuestion('');
    setChatLoading(true);
    setPendingOperation('searching-sources');
    setSnapshot({
      ...snapshot,
      chatMessages: [...snapshot.chatMessages, temporaryMessage],
    });

    try {
      const activeWorkspaceMode = readWorkspaceMode();
      setWorkspaceMode(activeWorkspaceMode);
      const preparedWorkspaceMode =
        snapshot.preparationRun?.contextManifest[0]?.workspaceMode ??
        activeWorkspaceMode;
      const referenceSources =
        preparedWorkspaceMode === 'local' &&
        queryNeedsLocalSourceRetrieval(query)
          ? await searchLocalWorkspace(
              query,
              snapshot.preparationRun?.contextManifest.map(
                (document) => document.id,
              ) ?? [],
            )
          : undefined;
      setPendingOperation(
        modelSettings.apiKey || serverModelConfigured
          ? 'chat-llm'
          : 'answering',
      );
      const response = await fetch('/api/live-session/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: questionSessionId,
          query,
          currentStage: activeStage,
          currentTopic: selectedTopic || undefined,
          checkedGoals: checkedGoals.map((node) => node.content),
          openTechnique,
          clientEventId: crypto.randomUUID(),
          apiUrl: modelSettings.apiKey ? modelSettings.apiUrl : undefined,
          apiKey: modelSettings.apiKey || undefined,
          model: modelSettings.apiKey ? modelSettings.model : undefined,
          referenceSources,
        }),
      });
      const result = await readJson<ChatResult>(response);
      if (activeSessionIdRef.current !== questionSessionId) return;
      setChatContext({
        documentCount: result.documentCount,
        retrievalUsed: result.retrievalUsed,
      });

      try {
        await restoreSession(questionSessionId);
        if (result.sources.length) {
          setSnapshot((current) =>
            current
              ? {
                  ...current,
                  chatMessages: current.chatMessages.map((message) =>
                    message.id === result.message.id
                      ? { ...message, sources: result.sources }
                      : message,
                  ),
                }
              : current,
          );
        }
      } catch {
        setSnapshot((current) =>
          current
            ? {
                ...current,
                chatMessages: [...current.chatMessages, result.message],
              }
            : current,
        );
      }
    } catch (error) {
      if (activeSessionIdRef.current !== questionSessionId) return;
      setSnapshot((current) =>
        current
          ? {
              ...current,
              chatMessages: current.chatMessages.filter(
                (message) => message.id !== temporaryMessage.id,
              ),
            }
          : current,
      );
      setQuestion(query);
      setNotice({
        title: 'Agent response failed',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    } finally {
      if (activeSessionIdRef.current === questionSessionId) {
        setChatLoading(false);
        setPendingOperation(null);
      }
    }
  }

  if (initializing) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <WorkspaceHeader active="session" />
        <div className="flex min-h-[70vh] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Opening live session…
        </div>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="min-h-screen bg-background text-foreground">
        <WorkspaceHeader active="session" />
        <div className="mx-auto flex min-h-[70vh] max-w-lg items-center px-5 text-center">
          <Card className="w-full">
            <CardHeader>
              <CircleAlert className="mx-auto size-7 text-destructive" />
              <CardTitle>Live session unavailable</CardTitle>
              <CardDescription>
                Reconnect to the session service to continue
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                onClick={() => void startNewSession()}
                disabled={creating}
              >
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                Create session
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <WorkspaceHeader active="session" />

      {pendingOperation && (
        <output
          aria-live="polite"
          className="fixed left-1/2 top-20 z-50 flex max-w-[calc(100vw-2.5rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-primary/25 bg-card px-3.5 py-2.5 text-xs font-medium text-foreground shadow-xl"
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
          {pendingLabels[pendingOperation]}
        </output>
      )}

      {notice && (
        <div className="fixed right-4 top-20 z-50 w-[min(410px,calc(100%-2rem))]">
          <Alert
            variant={notice.error ? 'destructive' : 'default'}
            className="bg-card shadow-xl"
          >
            {notice.error ? (
              <CircleAlert className="size-4" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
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

      <div className="mx-auto max-w-[1540px] px-4 py-5 lg:px-6 lg:py-6">
        <header className="mb-5 flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="gap-1.5">
                <Activity className="size-3" />
                Recording trajectory
              </Badge>
              <Badge
                variant="outline"
                className="max-w-full font-mono text-[11px] font-normal"
              >
                {snapshot.session.id.slice(0, 12)}
              </Badge>
              <Badge
                variant="outline"
                className="max-w-full font-mono text-[11px] font-normal"
              >
                Segment {preparation.segmentId}
              </Badge>
              <Badge
                variant={preparationIsReady ? 'secondary' : 'outline'}
                className="max-w-full font-mono text-[11px] font-normal"
              >
                Run {preparation.runId?.slice(0, 12) || 'pending'}
              </Badge>
              {preparationIsReady && snapshot.preparationRun && (
                <>
                  <Badge variant="outline" className="text-[11px] font-normal">
                    {snapshot.preparationRun.documentCount} labeled document
                    {snapshot.preparationRun.documentCount === 1 ? '' : 's'}
                  </Badge>
                  <Badge variant="outline" className="text-[11px] font-normal">
                    {snapshot.preparationRun.fallbackUsed
                      ? 'Guided fallback'
                      : snapshot.preparationRun.model || 'Server model'}
                  </Badge>
                </>
              )}
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight">
              {snapshot.session.title}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Live negotiation guidance, context tracking, and source-grounded
              advice
            </p>
            <a href="/graph" className="text-sm font-medium text-primary underline underline-offset-2">Prepare from a negotiation graph</a>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div
              className="flex rounded-xl border border-border bg-muted/70 p-1"
              aria-label="Session mode"
            >
              <button
                type="button"
                aria-pressed={mode === 'smart'}
                onClick={() => void changeMode('smart')}
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors',
                  mode === 'smart'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Sparkles className="size-3.5" />
                Smart
              </button>
              <button
                type="button"
                aria-pressed={mode === 'professional'}
                onClick={() => void changeMode('professional')}
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors',
                  mode === 'professional'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <BriefcaseBusiness className="size-3.5" />
                Professional
              </button>
            </div>
            {mode === 'smart' && preparationIsReady && (
              <Button
                size="sm"
                onClick={() => void prepareNegotiation()}
                disabled={preparing}
              >
                {preparing ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <WandSparkles className="size-4" />
                )}
                Prepare New Negotiation
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void startNewSession()}
              disabled={creating || preparationIsRunning || chatLoading}
            >
              {creating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              New session
            </Button>
          </div>
        </header>

        <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground shadow-sm">
          <span className="flex items-center gap-1.5">
            <FileSearch className="size-3.5 text-primary" />
            Preparation source
          </span>
          <Select
            value={workspaceMode}
            onValueChange={(value) =>
              changeDocumentWorkspace(value as WorkspaceMode)
            }
            disabled={preparationIsRunning}
          >
            <SelectTrigger
              className="h-7 w-36 border-0 bg-muted px-2 text-xs shadow-none"
              aria-label="Preparation document workspace"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cloud">Cloud documents</SelectItem>
              <SelectItem value="local">Local root</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto hidden font-mono lg:inline">
            {snapshot.session.storagePrefix}
          </span>
        </div>

        {mode === 'professional' ? (
          <Card className="min-h-[620px] items-center justify-center border-dashed text-center">
            <CardHeader className="max-w-lg">
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <BriefcaseBusiness className="size-5" />
              </div>
              <CardTitle>Professional mode</CardTitle>
              <CardDescription>
                Reserved workspace · content generation currently paused
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                variant="outline"
                onClick={() => void changeMode('smart')}
              >
                <Sparkles className="size-4" />
                Return to Smart mode
              </Button>
            </CardContent>
          </Card>
        ) : !preparationIsReady ? (
          <PreparationShell
            preparing={preparationIsRunning}
            error={visiblePreparationError}
            segmentId={preparation.segmentId}
            runId={preparation.runId?.slice(0, 12) || null}
            onPrepare={() => void prepareNegotiation()}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : (
          <div className="space-y-4">
            {snapshot?.assistantGraph && (
              <GoalChecklist
                key={`goals-${snapshot.preparationRun?.runId}`}
                goals={goalNodes}
                selectedGoalId={selectedGoal?.id ?? null}
                onSelectGoal={(id) => {
                  setSelectedGoalId(id);
                  const goal = goalNodes.find((node) => node.id === id);
                  const firstTopic = preparedGraph?.topics.find(
                    (topic) =>
                      !goal ||
                      (Array.isArray(goal.metadata.topicIds) &&
                        goal.metadata.topicIds.includes(topic.id)),
                  );
                  setSelectedTopic(firstTopic?.label ?? null);
                }}
                onLink={async () => {
                  const sessionId = snapshot.session.id;
                  const next = await patchSession({
                    action: 'link_goals',
                    apiUrl: modelSettings.apiKey
                      ? modelSettings.apiUrl
                      : undefined,
                    apiKey: modelSettings.apiKey || undefined,
                    model: modelSettings.apiKey
                      ? modelSettings.model
                      : undefined,
                  });
                  if (activeSessionIdRef.current === sessionId)
                    setSnapshot((current) =>
                      current?.session.currentPreparationRunId ===
                      next.session.currentPreparationRunId
                        ? next
                        : current,
                    );
                }}
                onSave={async (nodeId, outcome, checked) => {
                  const sessionId = snapshot.session.id;
                  const next = await patchSession({
                    action: 'goal',
                    nodeId,
                    outcome,
                    checked,
                  });
                  if (activeSessionIdRef.current === sessionId)
                    setSnapshot((current) =>
                      current?.session.currentPreparationRunId ===
                      next.session.currentPreparationRunId
                        ? next
                        : current,
                    );
                }}
              />
            )}
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
              {filteredGraph ? (
                <div id="prepared-topics" className="scroll-mt-4">
                  <GraphBrowser
                    key={snapshot.preparationRun?.runId}
                    graph={filteredGraph}
                    emptyMessage={
                      selectedGoal
                        ? 'No topics are linked to this goal yet.'
                        : undefined
                    }
                    chunks={snapshot.assistantSources}
                    workspaceMode={workspaceMode}
                    selectedTopic={selectedTopic}
                    onSelect={setSelectedTopic}
                  />
                </div>
              ) : (
                <Agenda
                  items={agendaItems}
                  selectedTopic={selectedTopic}
                  onSelect={setSelectedTopic}
                />
              )}

              <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
                <Card className="flex h-[min(760px,calc(100vh-160px))] min-h-[520px] flex-col gap-0 overflow-hidden py-0">
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex min-h-16 items-center gap-3 border-b border-border px-4 py-3">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                        <Bot className="size-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">Assistant</p>
                        <p className="truncate text-xs text-muted-foreground">
                          Prepared dossier ·{' '}
                          {chatContext?.documentCount ??
                            snapshot.preparationRun?.documentCount ??
                            0}{' '}
                          documents
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="ml-auto"
                        aria-label="API settings"
                        onClick={() => setSettingsOpen(true)}
                      >
                        <Settings2 className="size-4" />
                      </Button>
                    </div>

                    <ScrollArea className="min-h-0 flex-1">
                      <div className="space-y-4 p-4">
                        {!snapshot.chatMessages.length && (
                          <div className="flex min-h-52 items-center justify-center text-center">
                            <div>
                              <MessageSquareText className="mx-auto size-6 text-muted-foreground" />
                              <p className="mt-3 text-sm font-medium">
                                Discuss the agenda
                              </p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                Select a topic or ask about an argument and its
                                sources.
                              </p>
                            </div>
                          </div>
                        )}
                        {snapshot.chatMessages.map((message) => (
                          <div
                            key={message.id}
                            className={cn(
                              'flex gap-2.5',
                              message.role === 'user' && 'flex-row-reverse',
                            )}
                          >
                            <div
                              className={cn(
                                'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
                                message.role === 'user'
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-secondary text-secondary-foreground',
                              )}
                            >
                              {message.role === 'user' ? (
                                <UserRound className="size-3.5" />
                              ) : (
                                <Bot className="size-3.5" />
                              )}
                            </div>
                            <div
                              className={cn(
                                'min-w-0 max-w-[84%]',
                                message.role === 'user' && 'text-right',
                              )}
                            >
                              <div
                                className={cn(
                                  'rounded-2xl px-3.5 py-2.5 text-left text-sm leading-6',
                                  message.role === 'user'
                                    ? 'rounded-tr-sm bg-primary text-primary-foreground'
                                    : 'rounded-tl-sm bg-secondary text-secondary-foreground',
                                )}
                              >
                                {message.role === 'user' ? (
                                  <p className="whitespace-pre-wrap">
                                    {message.content}
                                  </p>
                                ) : (
                                  <div className="space-y-2">
                                    {message.sentences.map((node) => (
                                      <p key={node.id}>{node.content}</p>
                                    ))}
                                    {!message.sentences.length && (
                                      <span className="text-muted-foreground">
                                        Response content unavailable
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              {message.role === 'assistant' &&
                              message.sources?.length ? (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {message.sources.map((source, index) => (
                                    <button
                                      key={`${message.id}-${source.documentId}-${source.position}`}
                                      type="button"
                                      onClick={() => setSelectedSource(source)}
                                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                                    >
                                      <FileSearch className="size-3" />
                                      Source {index + 1}
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                              <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                                Turn {message.turnIndex}
                              </p>
                            </div>
                          </div>
                        ))}
                        {chatLoading && (
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Loader2 className="size-3.5 animate-spin" />
                            Reading the prepared brief and source index…
                          </div>
                        )}
                        <div ref={chatEndRef} />
                      </div>
                    </ScrollArea>
                  </div>

                  <form
                    onSubmit={sendQuestion}
                    className="flex min-h-[150px] flex-col gap-2 border-t border-primary/20 bg-muted/70 p-3 focus-within:ring-2 focus-within:ring-ring/30"
                  >
                    {selectedTopic && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate text-primary">
                          {selectedTopic}
                        </span>
                        <button
                          type="button"
                          className="text-muted-foreground"
                          onClick={() => setSelectedTopic(null)}
                        >
                          Clear topic
                        </button>
                      </div>
                    )}
                    {chatContext && (
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Badge
                          variant="outline"
                          className="h-5 px-1.5 text-[10px] font-normal"
                        >
                          Prepared brief
                        </Badge>
                        {chatContext.retrievalUsed
                          ? 'Indexed source lookup used'
                          : 'No indexed lookup needed'}
                      </div>
                    )}
                    <label htmlFor="live-question" className="sr-only">
                      Ask the live negotiation agent
                    </label>
                    <textarea
                      id="live-question"
                      rows={3}
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      placeholder="Ask about the current move, risk, or evidence…"
                      className="min-h-24 w-full flex-1 resize-none rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-sm outline-none placeholder:text-muted-foreground"
                    />
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10px] text-muted-foreground">
                        Enter to send · Shift + Enter for a new line
                      </span>
                      <Button
                        type="submit"
                        size="icon-sm"
                        aria-label="Send question"
                        disabled={!question.trim() || chatLoading}
                      >
                        {chatLoading ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Send className="size-3.5" />
                        )}
                      </Button>
                    </div>
                  </form>
                </Card>
                <GoalResults
                  key={snapshot.preparationRun?.runId}
                  goals={goalNodes}
                />
              </aside>
            </div>
          </div>
        )}
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Live agent API settings</DialogTitle>
            <DialogDescription>
              Enter a key to use these page settings. With a blank key, the
              server supplies the endpoint, model and key from .dev.vars.
              Restart the web service after editing that file.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="live-api-url">API endpoint</Label>
              <Input
                id="live-api-url"
                disabled={testingConnection}
                value={modelSettings.apiUrl}
                onChange={(event) => {
                  setConnectionResult(null);
                  setModelSettings((current) => ({
                    ...current,
                    apiUrl: event.target.value,
                  }));
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="live-model">Model</Label>
              <Input
                id="live-model"
                disabled={testingConnection}
                value={modelSettings.model}
                onChange={(event) => {
                  setConnectionResult(null);
                  setModelSettings((current) => ({
                    ...current,
                    model: event.target.value,
                  }));
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="live-api-key">API key</Label>
              <Input
                id="live-api-key"
                type="password"
                disabled={testingConnection}
                value={modelSettings.apiKey}
                onChange={(event) => {
                  setConnectionResult(null);
                  setModelSettings((current) => ({
                    ...current,
                    apiKey: event.target.value,
                  }));
                }}
                placeholder="Leave blank to use server configuration"
                autoComplete="off"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Testing uses {modelSettings.apiKey ? 'page' : 'server'} settings
              and sends no documents. Page keys are cleared on reload.
            </p>
            <Button
              variant="outline"
              disabled={testingConnection}
              onClick={() => void testConnection()}
            >
              {testingConnection && <Loader2 className="size-4 animate-spin" />}
              {testingConnection ? 'Testing connection…' : 'Test connection'}
            </Button>
            {connectionResult && (
              <output
                className={`block rounded-md border p-3 text-sm ${connectionResult.ok ? 'border-border' : 'border-destructive text-destructive'}`}
                aria-live="polite"
              >
                {connectionResult.message}
              </output>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                window.localStorage.setItem(
                  API_URL_STORAGE_KEY,
                  modelSettings.apiUrl,
                );
                window.localStorage.setItem(
                  MODEL_STORAGE_KEY,
                  modelSettings.model,
                );
                setSettingsOpen(false);
                setNotice({
                  title: 'API settings applied',
                  detail: modelSettings.apiKey
                    ? `New preparation runs and Smart-mode questions will use ${modelSettings.model}.`
                    : 'The server-managed model will be used for preparation and Smart-mode questions.',
                });
              }}
            >
              Apply settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedSource)}
        onOpenChange={(open) => !open && setSelectedSource(null)}
      >
        <DialogContent className="max-h-[80vh] overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {selectedSource?.documentName || 'Source'}
            </DialogTitle>
            <DialogDescription>
              Chunk {(selectedSource?.position ?? 0) + 1} ·{' '}
              {selectedSource?.visibility === 'public' ? 'Public' : 'Only me'}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[55vh] rounded-xl border border-border bg-muted/35 p-4">
            <p className="whitespace-pre-wrap text-sm leading-7">
              {selectedSource?.content}
            </p>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelectedSource(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
