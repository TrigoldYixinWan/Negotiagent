'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  FileSearch,
  Flag,
  GitBranch,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Target,
  ThumbsDown,
  ThumbsUp,
  UserRound,
  WandSparkles,
} from 'lucide-react';
import { WorkspaceHeader } from '@/components/workspace-header';
import {
  FeedbackSentence,
  type FeedbackGesture,
} from '@/components/session/feedback-sentence';
import { GroundedSentence } from '@/components/session/grounded-sentence';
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
import { Checkbox } from '@/components/ui/checkbox';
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
  type InteractionNode,
  type LiveChatMessage,
  type LiveSessionSnapshot,
  type NodeAttitude,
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

type ChatResult = {
  message: LiveChatMessage;
  contextStrategy: 'bulk' | 'prepared-brief';
  documentCount: number;
  retrievalUsed: boolean;
  sources: RagSource[];
  error?: string;
};

type PatchAction = {
  action: 'feedback' | 'goal' | 'stage' | 'mode' | 'technique' | 'prepare';
  nodeId?: string;
  attitude?: NodeAttitude;
  checked?: boolean;
  stageId?: string;
  mode?: SessionMode;
  techniqueId?: string;
  gesture?: FeedbackGesture;
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  workspaceMode?: WorkspaceMode;
  workspaceDocuments?: LocalPreparationDocument[];
};

type TechniqueGroup = {
  id: string;
  label: string;
  summary: InteractionNode;
  guidance: InteractionNode[];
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

function metadataString(node: InteractionNode, key: string) {
  const value = node.metadata[key];
  return typeof value === 'string' ? value : '';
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
  const [chatLoading, setChatLoading] = useState(false);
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
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeSessionIdRef = useRef<string | null>(null);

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

  const handleFeedback = useCallback(
    async (
      node: InteractionNode,
      attitude: NodeAttitude,
      gesture: FeedbackGesture,
    ) => {
      try {
        const next = await patchSession({
          action: 'feedback',
          nodeId: node.id,
          attitude,
          gesture,
        });
        setSnapshot(next);
      } catch (error) {
        setNotice({
          title: 'Feedback was not saved',
          detail: error instanceof Error ? error.message : 'Please try again.',
          error: true,
        });
        throw error;
      }
    },
    [patchSession],
  );

  const processNodes = useMemo(
    () =>
      (snapshot?.nodes ?? [])
        .filter((node) => node.kind === 'process')
        .sort((a, b) => a.position - b.position),
    [snapshot],
  );
  const agendaNodes = useMemo(
    () =>
      (snapshot?.nodes ?? [])
        .filter((node) => node.kind === 'agenda')
        .sort((a, b) => a.position - b.position),
    [snapshot],
  );
  const goalNodes = useMemo(
    () =>
      (snapshot?.nodes ?? [])
        .filter((node) => node.kind === 'goal')
        .sort((a, b) => a.position - b.position),
    [snapshot],
  );
  const techniques = useMemo<TechniqueGroup[]>(() => {
    const allNodes = snapshot?.nodes ?? [];
    return allNodes
      .filter((node) => node.kind === 'technique_summary')
      .sort((a, b) => a.position - b.position)
      .map((summary) => {
        const id = metadataString(summary, 'techniqueId');
        return {
          id,
          label: metadataString(summary, 'label') || id,
          summary,
          guidance: allNodes
            .filter(
              (node) =>
                node.kind === 'technique_guidance' &&
                metadataString(node, 'techniqueId') === id,
            )
            .sort((a, b) => a.position - b.position),
        };
      });
  }, [snapshot]);

  const checkedGoals = goalNodes.filter(
    (node) => node.metadata.checked === true,
  );
  const activeStage = snapshot?.session.activeStage || PROCESS_STAGES[0].id;
  const mode = snapshot?.session.mode || 'smart';
  const preparation = preparationInfo(snapshot);
  const preparationIsRunning = preparing || preparation.state === 'preparing';
  const preparationIsReady =
    (preparation.state === 'ready' || preparedFallback) &&
    !preparationIsRunning;
  const visiblePreparationError =
    preparationError ||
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

  async function changeStage(stageId: string) {
    if (!snapshot || stageId === activeStage) return;
    const previous = snapshot;
    setSnapshot({
      ...snapshot,
      session: { ...snapshot.session, activeStage: stageId },
    });
    try {
      setSnapshot(await patchSession({ action: 'stage', stageId }));
    } catch (error) {
      setSnapshot(previous);
      setNotice({
        title: 'Stage was not updated',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    }
  }

  async function toggleGoal(node: InteractionNode, checked: boolean) {
    if (!snapshot) return;
    const previous = snapshot;
    setSnapshot({
      ...snapshot,
      nodes: snapshot.nodes.map((item) =>
        item.id === node.id
          ? { ...item, metadata: { ...item.metadata, checked } }
          : item,
      ),
    });
    try {
      setSnapshot(
        await patchSession({
          action: 'goal',
          nodeId: node.id,
          checked,
        }),
      );
    } catch (error) {
      setSnapshot(previous);
      setNotice({
        title: 'Goal was not updated',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    }
  }

  async function toggleTechnique(techniqueId: string) {
    const nextTechnique = openTechnique === techniqueId ? null : techniqueId;
    const previous = openTechnique;
    setOpenTechnique(nextTechnique);
    try {
      const next = await patchSession({
        action: 'technique',
        techniqueId: nextTechnique || '',
      });
      setSnapshot(next);
    } catch (error) {
      setOpenTechnique(previous);
      setNotice({
        title: 'Technique state was not saved',
        detail: error instanceof Error ? error.message : 'Please try again.',
        error: true,
      });
    }
  }

  async function prepareNegotiation() {
    if (!snapshot || mode !== 'smart' || preparing) return;
    const preparedSessionId = snapshot.session.id;
    setPreparing(true);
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
      const response = await fetch('/api/live-session/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: questionSessionId,
          query,
          currentStage: activeStage,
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
              Live negotiation guidance, context tracking, and sentence-level
              feedback
            </p>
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
          <span className="flex items-center gap-1.5">
            <ThumbsUp className="size-3.5 text-primary" />
            Ctrl + left click to like
          </span>
          <span className="flex items-center gap-1.5">
            <ThumbsDown className="size-3.5 text-destructive" />
            Ctrl + right click to dislike
          </span>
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
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_370px] 2xl:grid-cols-[minmax(0,1fr)_390px]">
            <div className="min-w-0 space-y-4">
              <Card>
                <CardHeader className="border-b">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <GitBranch className="size-4" />
                    </div>
                    <div>
                      <CardTitle>Negotiation process</CardTitle>
                      <CardDescription>
                        Current location and next decision point
                      </CardDescription>
                    </div>
                    <Badge className="ml-auto" variant="secondary">
                      {PROCESS_STAGES.find((stage) => stage.id === activeStage)
                        ?.label || 'Prepare'}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="pt-1">
                  <div className="overflow-x-auto pb-2">
                    <div className="grid min-w-[820px] grid-cols-5 gap-2 pt-3">
                      {PROCESS_STAGES.map((stage, index) => {
                        const node = processNodes.find(
                          (item) =>
                            metadataString(item, 'stageId') === stage.id,
                        );
                        const active = activeStage === stage.id;
                        const activeIndex = PROCESS_STAGES.findIndex(
                          (item) => item.id === activeStage,
                        );
                        const complete = index < activeIndex;
                        return (
                          <div key={stage.id} className="relative min-w-0">
                            {index < PROCESS_STAGES.length - 1 && (
                              <div
                                className={cn(
                                  'absolute left-[58%] right-[-48%] top-5 h-px',
                                  complete ? 'bg-primary/55' : 'bg-border',
                                )}
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => void changeStage(stage.id)}
                              className="relative z-10 flex w-full flex-col items-center text-center"
                              aria-current={active ? 'step' : undefined}
                            >
                              <span
                                className={cn(
                                  'flex size-10 items-center justify-center rounded-full border text-sm font-semibold transition-colors',
                                  active
                                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                                    : complete
                                      ? 'border-primary/40 bg-primary/10 text-primary'
                                      : 'border-border bg-card text-muted-foreground',
                                )}
                              >
                                {complete ? (
                                  <CheckCircle2 className="size-4" />
                                ) : (
                                  index + 1
                                )}
                              </span>
                              <span
                                className={cn(
                                  'mt-2 text-sm font-medium',
                                  active && 'text-primary',
                                )}
                              >
                                {stage.label}
                              </span>
                              <span className="mt-0.5 text-[11px] text-muted-foreground">
                                {stage.short}
                              </span>
                            </button>
                            {node && (
                              <div className="mt-3 rounded-lg bg-muted/45 p-2.5 text-xs leading-5 text-foreground/80">
                                <GroundedSentence
                                  node={node}
                                  onFeedback={handleFeedback}
                                  onSource={setSelectedSource}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader className="border-b">
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Clock3 className="size-4" />
                      </div>
                      <div>
                        <CardTitle>Agenda and navigation</CardTitle>
                        <CardDescription>
                          Move the live context with the conversation
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-1">
                    {agendaNodes.map((node) => {
                      const stageId = metadataString(node, 'stageId');
                      const active = activeStage === stageId;
                      return (
                        <div
                          key={node.id}
                          className={cn(
                            'rounded-xl border p-3 transition-colors',
                            active
                              ? 'border-primary/35 bg-primary/[0.045]'
                              : 'border-border',
                          )}
                        >
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void changeStage(stageId)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {metadataString(node, 'time')}
                              </span>
                              <span className="truncate text-sm font-medium">
                                {metadataString(node, 'label')}
                              </span>
                            </button>
                            {active && (
                              <Flag className="size-3.5 text-primary" />
                            )}
                          </div>
                          <div className="mt-2 text-sm leading-6 text-foreground/80">
                            <GroundedSentence
                              node={node}
                              onFeedback={handleFeedback}
                              onSource={setSelectedSource}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="border-b">
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Target className="size-4" />
                      </div>
                      <div>
                        <CardTitle>Session goals</CardTitle>
                        <CardDescription>
                          {checkedGoals.length} of {goalNodes.length} completed
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-1">
                    {goalNodes.map((node) => {
                      const checked = node.metadata.checked === true;
                      return (
                        <div
                          key={node.id}
                          className={cn(
                            'flex items-start gap-3 rounded-xl border p-3 transition-colors',
                            checked
                              ? 'border-primary/25 bg-primary/[0.035]'
                              : 'border-border',
                          )}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(value) =>
                              void toggleGoal(node, value === true)
                            }
                            aria-label={
                              checked
                                ? 'Mark goal incomplete'
                                : 'Mark goal complete'
                            }
                            className="mt-1"
                          />
                          <div
                            className={cn(
                              'text-sm leading-6',
                              checked && 'text-foreground/70',
                            )}
                          >
                            <GroundedSentence
                              node={node}
                              onFeedback={handleFeedback}
                              onSource={setSelectedSource}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader className="border-b">
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Lightbulb className="size-4" />
                    </div>
                    <div>
                      <CardTitle>Technique guidance</CardTitle>
                      <CardDescription>
                        Open one coaching card for the current moment
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-3 pt-1 md:grid-cols-2">
                  {techniques.map((technique) => {
                    const open = openTechnique === technique.id;
                    return (
                      <div
                        key={technique.id}
                        className={cn(
                          'rounded-xl border transition-colors',
                          open
                            ? 'border-primary/35 bg-primary/[0.035]'
                            : 'border-border',
                        )}
                      >
                        <div className="p-3.5">
                          <Button
                            variant={open ? 'secondary' : 'outline'}
                            size="sm"
                            className="w-full justify-between"
                            aria-expanded={open}
                            onClick={() => void toggleTechnique(technique.id)}
                          >
                            {technique.label}
                            <ChevronDown
                              className={cn(
                                'size-4 transition-transform',
                                open && 'rotate-180',
                              )}
                            />
                          </Button>
                          <div className="mt-3 text-sm leading-6 text-foreground/80">
                            <GroundedSentence
                              node={technique.summary}
                              onFeedback={handleFeedback}
                              onSource={setSelectedSource}
                            />
                          </div>
                        </div>
                        {open && (
                          <div className="space-y-2 border-t border-border px-3.5 py-3 text-sm leading-6">
                            {technique.guidance.map((node) => (
                              <div
                                key={node.id}
                                className="rounded-lg bg-card p-2.5"
                              >
                                <GroundedSentence
                                  node={node}
                                  onFeedback={handleFeedback}
                                  onSource={setSelectedSource}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>

            <aside className="min-w-0 lg:sticky lg:top-4">
              <Card className="gap-0 overflow-hidden py-0">
                <div className="flex min-h-16 items-center gap-3 border-b border-border px-4 py-3">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                    <Bot className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      Live negotiation agent
                    </p>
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

                <ScrollArea className="h-[520px] lg:h-[calc(100vh-15.75rem)] lg:min-h-[520px]">
                  <div className="space-y-4 p-4">
                    {!snapshot.chatMessages.length && (
                      <div className="flex min-h-52 items-center justify-center text-center">
                        <div>
                          <MessageSquareText className="mx-auto size-6 text-muted-foreground" />
                          <p className="mt-3 text-sm font-medium">
                            Context-aware side channel
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Questions, tactical checks, and evidence lookup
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
                                  <p key={node.id}>
                                    <FeedbackSentence
                                      node={node}
                                      onFeedback={handleFeedback}
                                    />
                                  </p>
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

                <div className="border-t border-border p-3">
                  {chatContext && (
                    <div className="mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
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
                  <form
                    onSubmit={sendQuestion}
                    className="rounded-xl border border-input bg-background p-2 focus-within:ring-2 focus-within:ring-ring/30"
                  >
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
                      className="w-full resize-none bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground"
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
                </div>
              </Card>
            </aside>
          </div>
        )}
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Live agent API settings</DialogTitle>
            <DialogDescription>
              Optional request-level credentials override the server-managed
              model configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="live-api-url">API endpoint</Label>
              <Input
                id="live-api-url"
                value={modelSettings.apiUrl}
                onChange={(event) =>
                  setModelSettings((current) => ({
                    ...current,
                    apiUrl: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="live-model">Model</Label>
              <Input
                id="live-model"
                value={modelSettings.model}
                onChange={(event) =>
                  setModelSettings((current) => ({
                    ...current,
                    model: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="live-api-key">API key</Label>
              <Input
                id="live-api-key"
                type="password"
                value={modelSettings.apiKey}
                onChange={(event) =>
                  setModelSettings((current) => ({
                    ...current,
                    apiKey: event.target.value,
                  }))
                }
                placeholder="Leave blank to use server configuration"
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
