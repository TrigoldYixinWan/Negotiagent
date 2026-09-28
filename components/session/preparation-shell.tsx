'use client';

import {
  Bot,
  Clock3,
  FileStack,
  GitBranch,
  Lightbulb,
  Loader2,
  Settings2,
  Target,
  WandSparkles,
} from 'lucide-react';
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
import { Skeleton } from '@/components/ui/skeleton';

type PreparationShellProps = {
  preparing: boolean;
  error: string | null;
  segmentId: string;
  runId: string | null;
  onPrepare: () => void;
  onOpenSettings: () => void;
};

function ModuleSkeleton({
  title,
  icon: Icon,
  rows = 4,
}: {
  title: string;
  icon: typeof GitBranch;
  rows?: number;
}) {
  return (
    <Card aria-busy="true">
      <CardHeader className="border-b">
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Icon className="size-4" />
          </div>
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>Waiting for preparation output</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pt-1">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="rounded-xl border border-border p-3">
            <div className="flex items-center gap-3">
              <Skeleton className="size-4 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3 w-2/5" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function PreparationShell({
  preparing,
  error,
  segmentId,
  runId,
  onPrepare,
  onOpenSettings,
}: PreparationShellProps) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_370px] 2xl:grid-cols-[minmax(0,1fr)_390px]">
      <div className="min-w-0 space-y-4">
        <Card className="overflow-hidden border-primary/25 bg-[linear-gradient(135deg,var(--card),color-mix(in_oklch,var(--primary)_8%,var(--card)))]">
          <CardContent className="grid gap-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="flex min-w-0 items-start gap-4">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
                {preparing ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <WandSparkles className="size-5" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-lg">Negotiation preparation</CardTitle>
                  <Badge variant={error ? 'destructive' : preparing ? 'secondary' : 'outline'}>
                    {error
                      ? 'Preparation failed'
                      : preparing
                        ? 'Preparation in progress'
                        : 'Not prepared'}
                  </Badge>
                </div>
                <CardDescription className="mt-1 max-w-2xl leading-5">
                  Batch-analyze every enabled Public or Only me document, then build a coordinated process, agenda, goals, techniques, and agent context
                </CardDescription>
                <div className="mt-3 flex flex-wrap gap-2 font-mono text-[10px] text-muted-foreground">
                  <span className="rounded-md border border-border bg-card/80 px-2 py-1">
                    Segment {segmentId}
                  </span>
                  <span className="rounded-md border border-border bg-card/80 px-2 py-1">
                    Run {runId || 'pending'}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <Button
                variant="outline"
                className="h-11"
                onClick={onOpenSettings}
                disabled={preparing}
              >
                <Settings2 className="size-4" />
                API settings
              </Button>
              <Button
                size="lg"
                className="h-11 px-5 text-sm shadow-sm"
                onClick={onPrepare}
                disabled={preparing}
              >
                {preparing ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <WandSparkles className="size-4" />
                )}
                {preparing ? 'Preparing Negotiation…' : 'Prepare for Negotiation'}
              </Button>
            </div>
          </CardContent>
          {preparing && (
            <div className="h-1 overflow-hidden bg-primary/10" aria-label="Preparation in progress">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
            </div>
          )}
        </Card>

        {error && (
          <Alert variant="destructive">
            <FileStack className="size-4" />
            <AlertTitle>Preparation failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <ModuleSkeleton title="Negotiation process" icon={GitBranch} rows={5} />
        <div className="grid gap-4 lg:grid-cols-2">
          <ModuleSkeleton title="Agenda and navigation" icon={Clock3} />
          <ModuleSkeleton title="Session goals" icon={Target} rows={5} />
        </div>
        <ModuleSkeleton title="Technique guidance" icon={Lightbulb} />
      </div>

      <aside className="min-w-0 lg:sticky lg:top-4">
        <Card className="gap-0 overflow-hidden py-0" aria-busy="true">
          <div className="flex min-h-16 items-center gap-3 border-b border-border px-4 py-3">
            <div className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Bot className="size-4" />
            </div>
            <div className="space-y-2">
              <CardTitle>Live negotiation agent</CardTitle>
              <Skeleton className="h-2.5 w-36" />
            </div>
          </div>
          <div className="flex h-[520px] items-center justify-center p-6 text-center lg:h-[calc(100vh-15.75rem)] lg:min-h-[520px]">
            <div className="w-full max-w-[240px] space-y-3">
              <Skeleton className="mx-auto size-10 rounded-full" />
              <Skeleton className="mx-auto h-3 w-3/5" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="mx-auto h-3 w-4/5" />
            </div>
          </div>
          <div className="border-t border-border p-3">
            <div className="rounded-xl border border-input bg-muted/30 p-3">
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="mt-3 h-7 w-full" />
            </div>
          </div>
        </Card>
      </aside>
    </div>
  );
}
