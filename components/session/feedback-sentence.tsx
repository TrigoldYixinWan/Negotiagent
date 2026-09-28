'use client';

import { useEffect, useRef, useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { InteractionNode, NodeAttitude } from '@/lib/live-session';

export type FeedbackGesture = 'ctrl_left' | 'ctrl_right';

type FeedbackSentenceProps = {
  node: InteractionNode;
  className?: string;
  onFeedback: (
    node: InteractionNode,
    attitude: NodeAttitude,
    gesture: FeedbackGesture,
  ) => Promise<void>;
};

export function FeedbackSentence({
  node,
  className,
  onFeedback,
}: FeedbackSentenceProps) {
  const [attitude, setAttitude] = useState<NodeAttitude>(node.attitude);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!savingRef.current) setAttitude(node.attitude);
  }, [node.attitude]);

  async function applyFeedback(
    requested: Exclude<NodeAttitude, 'neutral'>,
    gesture: FeedbackGesture,
  ) {
    if (savingRef.current) return;
    const previous = attitude;
    const next: NodeAttitude = previous === requested ? 'neutral' : requested;

    savingRef.current = true;
    setSaving(true);
    setAttitude(next);
    try {
      await onFeedback(node, next, gesture);
    } catch {
      setAttitude(previous);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <button
      type="button"
      aria-label={`${node.content} Feedback: ${attitude}. Control plus left click likes; Control plus right click dislikes.`}
      aria-pressed={attitude !== 'neutral'}
      title="Ctrl + left click: like · Ctrl + right click: dislike"
      data-node-id={node.id}
      data-node-key={node.nodeKey}
      data-node-path={node.path}
      data-node-position={node.position}
      data-turn-index={node.turnIndex ?? ''}
      data-lane={node.lane}
      data-attitude={attitude}
      data-saving={saving ? 'true' : 'false'}
      onClick={(event) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        void applyFeedback('like', 'ctrl_left');
      }}
      onContextMenu={(event) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        void applyFeedback('dislike', 'ctrl_right');
      }}
      onKeyDown={(event) => {
        if (!event.ctrlKey) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          void applyFeedback('like', 'ctrl_left');
        }
        if (event.key === 'Delete') {
          event.preventDefault();
          void applyFeedback('dislike', 'ctrl_right');
        }
      }}
      className={cn(
        'group/sentence relative inline cursor-text appearance-none rounded-sm bg-transparent p-0 text-left text-inherit outline-none transition-[font-weight,text-decoration-color,opacity,background-color] duration-150',
        'hover:bg-primary/[0.045] focus-visible:bg-primary/[0.07] focus-visible:ring-2 focus-visible:ring-ring/40',
        attitude === 'like' && 'font-semibold',
        attitude === 'dislike' && 'text-foreground/55 line-through decoration-2 decoration-destructive/75',
        saving && 'opacity-70',
        className,
      )}
    >
      {node.content}
      {attitude !== 'neutral' && (
        <span
          aria-hidden="true"
          className={cn(
            'ml-1.5 inline-flex size-4 translate-y-0.5 items-center justify-center rounded-full align-baseline',
            attitude === 'like'
              ? 'bg-primary/12 text-primary'
              : 'bg-destructive/10 text-destructive',
          )}
        >
          {attitude === 'like' ? (
            <ThumbsUp className="size-2.5" />
          ) : (
            <ThumbsDown className="size-2.5" />
          )}
        </span>
      )}
    </button>
  );
}
