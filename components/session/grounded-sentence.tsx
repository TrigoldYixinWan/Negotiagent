'use client';

import { FileSearch } from 'lucide-react';
import {
  FeedbackSentence,
  type FeedbackGesture,
} from '@/components/session/feedback-sentence';
import type { RagSource } from '@/lib/document-types';
import type { InteractionNode, NodeAttitude } from '@/lib/live-session';

type GroundedSentenceProps = {
  node: InteractionNode;
  onFeedback: (
    node: InteractionNode,
    attitude: NodeAttitude,
    gesture: FeedbackGesture,
  ) => Promise<void>;
  onSource: (source: RagSource) => void;
};

function sourcesForNode(node: InteractionNode) {
  if (!Array.isArray(node.metadata.sources)) return [];
  return node.metadata.sources.filter((value): value is RagSource => {
    if (!value || typeof value !== 'object') return false;
    const source = value as Partial<RagSource>;
    return (
      typeof source.documentId === 'string' &&
      typeof source.documentName === 'string' &&
      typeof source.content === 'string' &&
      typeof source.position === 'number'
    );
  });
}

export function GroundedSentence({
  node,
  onFeedback,
  onSource,
}: GroundedSentenceProps) {
  const sources = sourcesForNode(node);

  return (
    <div>
      <FeedbackSentence node={node} onFeedback={onFeedback} />
      {sources.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Grounding sources">
          {sources.map((source, index) => (
            <button
              key={`${node.id}-${source.documentId}-${source.position}-${index}`}
              type="button"
              onClick={() => onSource(source)}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <FileSearch className="size-2.5" />
              Source {index + 1}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
