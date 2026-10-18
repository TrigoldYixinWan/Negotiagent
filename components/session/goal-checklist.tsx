'use client';

import { useEffect, useRef, useState } from 'react';
import { ClipboardList, Loader2 } from 'lucide-react';
import type { InteractionNode } from '@/lib/live-session';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function goalLabel(goal: InteractionNode, index: number) {
  return typeof goal.metadata.shortLabel === 'string' &&
    goal.metadata.shortLabel.trim()
    ? goal.metadata.shortLabel
    : `Goal ${index + 1}`;
}
function isComplete(goal: InteractionNode) {
  return (
    goal.metadata.checked === true &&
    typeof goal.metadata.outcome === 'string' &&
    Boolean(goal.metadata.outcome.trim())
  );
}

export function GoalChecklist({
  goals,
  selectedGoalId,
  onSelectGoal,
  onLink,
  onSave,
}: {
  goals: InteractionNode[];
  selectedGoalId: string | null;
  onSelectGoal: (id: string | null) => void;
  onLink: () => Promise<void>;
  onSave: (nodeId: string, outcome: string, checked: boolean) => Promise<void>;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');
  const [saving, setSaving] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const attempted = useRef(false);
  const active = goals.find((goal) => goal.id === activeId);
  const needsLinks = goals.some(
    (goal) =>
      !Array.isArray(goal.metadata.topicIds) ||
      typeof goal.metadata.shortLabel !== 'string' ||
      !goal.metadata.shortLabel.trim() ||
      goal.metadata.shortLabel.length > 32,
  );

  async function analyze() {
    setLinking(true);
    setLinkError(null);
    try {
      await onLink();
    } catch (reason) {
      setLinkError(
        reason instanceof Error
          ? reason.message
          : 'Could not analyze goals. Please retry.',
      );
    } finally {
      setLinking(false);
    }
  }
  useEffect(() => {
    if (!needsLinks || attempted.current) return;
    attempted.current = true;
    void analyze();
  });
  async function save(checked: boolean) {
    if (!active || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(active.id, checked ? outcome : '', checked);
      setActiveId(null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Could not save the result. Please retry.',
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      aria-label="Goal filters"
      className="min-w-0 rounded-xl border bg-card"
    >
      <TooltipProvider delay={250}>
        <nav
          aria-label="Filter topics by goal"
          className="flex items-center overflow-x-auto p-2"
        >
          <button
            type="button"
            aria-pressed={!selectedGoalId}
            onClick={() => onSelectGoal(null)}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm ${!selectedGoalId ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
          >
            All Topics
          </button>
          <span className="ml-3 shrink-0 border-l py-2 pl-4 text-xs font-medium text-muted-foreground">
            Sub-Goals:
          </span>
          {goals.map((goal, index) => {
            const label = goalLabel(goal, index);
            const completed = isComplete(goal);
            return (
              <div
                key={goal.id}
                className={`flex shrink-0 items-center gap-2 pr-2 ${index === 0 ? 'ml-1' : 'ml-2 border-l pl-2'}`}
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={label}
                        aria-pressed={selectedGoalId === goal.id}
                        onClick={() => onSelectGoal(goal.id)}
                        className={`rounded-lg px-3 py-2 text-sm ${completed ? 'font-normal' : 'font-semibold'} ${selectedGoalId === goal.id ? 'bg-primary text-primary-foreground' : completed ? 'text-muted-foreground hover:bg-muted' : 'hover:bg-muted'}`}
                      />
                    }
                  >
                    {label}
                  </TooltipTrigger>
                  <TooltipContent className="max-w-sm text-sm leading-6">
                    {goal.content}
                  </TooltipContent>
                </Tooltip>
                <input
                  type="checkbox"
                  checked={completed}
                  aria-label={`Record result for ${label}`}
                  className="size-3.5 cursor-pointer accent-primary"
                  onChange={() => {
                    setActiveId(goal.id);
                    setOutcome(
                      typeof goal.metadata.outcome === 'string'
                        ? goal.metadata.outcome
                        : '',
                    );
                    setError(null);
                  }}
                />
              </div>
            );
          })}
          {linking && (
            <Loader2
              className="mx-3 size-4 shrink-0 animate-spin"
              aria-label="Summarizing goals"
            />
          )}
          {needsLinks && !linking && (
            <Button size="sm" variant="ghost" onClick={() => void analyze()}>
              Retry analysis
            </Button>
          )}
        </nav>
      </TooltipProvider>
      {linkError && (
        <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {linkError}
        </p>
      )}
      <Dialog
        open={Boolean(active)}
        onOpenChange={(open) => {
          if (!open && !saving) setActiveId(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Record negotiation result</DialogTitle>
            <DialogDescription>{active?.content}</DialogDescription>
          </DialogHeader>
          <label className="space-y-2 text-sm">
            Negotiation result
            <textarea
              value={outcome}
              onChange={(event) => setOutcome(event.target.value)}
              maxLength={4000}
              disabled={saving}
              rows={4}
              placeholder="Record agreements, unresolved issues, or next steps…"
              className="mt-2 w-full resize-y rounded-lg border bg-background p-3 outline-none focus:border-primary"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            {active && isComplete(active) && (
              <Button
                variant="outline"
                disabled={saving}
                onClick={() => void save(false)}
              >
                Mark unfinished
              </Button>
            )}
            <Button
              disabled={saving || !outcome.trim()}
              onClick={() => void save(true)}
            >
              {saving && <Loader2 className="size-4 animate-spin" />}Save result
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function GoalResults({ goals }: { goals: InteractionNode[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="mt-2 text-xs text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <ClipboardList className="size-3.5" />
        Negotiation results
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Negotiation results</DialogTitle>
            <DialogDescription>
              Results recorded so far for each goal.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            {goals.map((goal, index) => (
              <section key={goal.id} className="rounded-lg border p-3">
                <h3 className="text-sm font-medium">
                  {goalLabel(goal, index)}
                </h3>
                <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
                  {isComplete(goal)
                    ? String(goal.metadata.outcome)
                    : 'No result recorded yet.'}
                </p>
              </section>
            ))}
            {!goals.length && (
              <p className="text-sm text-muted-foreground">
                No goals prepared yet.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
