'use client';

import { useState } from 'react';
import { ArrowUpRight, LockKeyhole } from 'lucide-react';
import type { DocumentChunk, MappingGraph } from '@/lib/negotiation-graph';
import { evidenceExcerpt, locateEvidence } from '@/lib/graph-navigation';
import type { WorkspaceMode } from '@/lib/workspace-client';
import {
  SourceDocumentDialog,
  type SourceDocumentSelection,
} from './source-document-dialog';

export function GraphBrowser({
  graph,
  chunks = [],
  selectedTopic,
  onSelect,
  workspaceMode,
  emptyMessage = 'No issues have been prepared.',
}: {
  graph: MappingGraph;
  chunks?: DocumentChunk[];
  selectedTopic?: string | null;
  onSelect?: (topic: string) => void;
  workspaceMode?: WorkspaceMode;
  emptyMessage?: string;
}) {
  const [topicId, setTopicId] = useState(graph.topics[0]?.id ?? '');
  const [sourceDocument, setSourceDocument] =
    useState<SourceDocumentSelection | null>(null);
  const topic =
    graph.topics.find((t) => t.label === selectedTopic) ??
    graph.topics.find((t) => t.id === topicId) ??
    graph.topics[0];
  const argumentsList = graph.arguments.filter((a) =>
    a.topicIds.includes(topic?.id),
  );
  return (
    <section
      aria-label="Preparation browser"
      className="min-w-0 overflow-hidden rounded-2xl border bg-card"
    >
      <div className="border-b px-5 py-4">
        <h2 className="font-semibold">Topics</h2>
      </div>
      {!topic ? (
        <p className="p-6 text-sm text-muted-foreground">{emptyMessage}</p>
      ) : (
        <div className="grid md:grid-cols-[minmax(150px,1fr)_minmax(0,3fr)]">
          <nav
            aria-label="Issue directory"
            className="space-y-1 border-b bg-muted/30 p-3 md:border-b-0 md:border-r"
          >
            {graph.topics.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === topic.id}
                onClick={() => {
                  setTopicId(item.id);
                  onSelect?.(item.label);
                }}
                className={`w-full rounded-lg p-3 text-left text-sm leading-6 ${item.id === topic.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="min-w-0 space-y-4 p-5">
            <header>
              <h3 className="text-lg font-semibold">{topic.label}</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {topic.description}
              </p>
            </header>
            {!argumentsList.length && (
              <p className="text-sm text-muted-foreground">
                No argument prepared for this issue.
              </p>
            )}
            {argumentsList.map((argument) => {
              const evidence = graph.evidence.filter(
                (e) =>
                  e.targetArgumentId === argument.id &&
                  argument.evidenceIds.includes(e.id),
              );
              const linkedTopics = graph.topics.filter(
                (t) => t.id !== topic.id && argument.topicIds.includes(t.id),
              );
              const claim =
                argument.claim ===
                argument.outline.replace(/^Internal\s*—\s*/, '')
                  ? ''
                  : argument.claim;
              const qualifiers = argument.qualifiers.filter(
                (value) =>
                  !/^(private|public|internal|confidential)$/i.test(
                    value.trim(),
                  ),
              );
              const objections = graph.opponentScenarios.filter((o) =>
                argument.opponentScenarioIds.includes(o.id),
              );
              const hasDetails =
                claim ||
                argument.premises.length ||
                qualifiers.length ||
                argument.assumptions.length ||
                objections.length ||
                evidence.length ||
                linkedTopics.length;
              return (
                <article
                  key={argument.id}
                  className="space-y-4 rounded-xl border p-4"
                >
                  <p className="text-sm font-semibold leading-6">
                    {argument.outline}
                  </p>
                  {Boolean(hasDetails) && (
                    <details>
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        Argument details
                      </summary>
                      <div className="mt-3 space-y-2 text-sm leading-6">
                        {claim && <p>{claim}</p>}
                        {argument.premises.map((premise, i) => (
                          <p key={i}>{premise}</p>
                        ))}
                        {qualifiers.length > 0 && (
                          <p>
                            <strong>Limits: </strong>
                            {qualifiers.join(' · ')}
                          </p>
                        )}
                        {argument.assumptions.length > 0 && (
                          <p>
                            <strong>Assumptions: </strong>
                            {argument.assumptions.join(' · ')}
                          </p>
                        )}
                        {objections.map((o) => (
                          <p key={o.id}>
                            {o.position}
                            {o.assumptions.length
                              ? ` (${o.assumptions.join('; ')})`
                              : ''}
                          </p>
                        ))}
                        {linkedTopics.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Also under:{' '}
                            {linkedTopics.map((t) => t.label).join(' · ')}
                          </p>
                        )}
                        {evidence.length > 0 && (
                          <div
                            className="space-y-3 border-t pt-3"
                            aria-label="Sources"
                          >
                            {evidence.map((item) => {
                              const source = locateEvidence(
                                graph,
                                chunks,
                                item,
                              );
                              const excerpt = source.verified
                                ? evidenceExcerpt(
                                    item.quote,
                                    `${topic.label} ${argument.outline}`,
                                  )
                                : null;
                              return (
                                <div key={item.id} className="space-y-2">
                                  {excerpt?.text && (
                                    <blockquote className="border-l-2 border-primary/20 pl-3 text-sm leading-6 text-muted-foreground">
                                      {excerpt.leadingEllipsis ? '…' : ''}
                                      {excerpt.text}
                                      {excerpt.trailingEllipsis ? '…' : ''}
                                    </blockquote>
                                  )}
                                  <button
                                    type="button"
                                    aria-haspopup="dialog"
                                    className="inline-flex max-w-full items-center gap-1.5 text-left text-xs text-primary underline underline-offset-4"
                                    onClick={() =>
                                      setSourceDocument({
                                        documentId: item.documentId,
                                        name:
                                          source.document?.name ??
                                          'Source document',
                                        excerpt: excerpt?.text ?? '',
                                        snapshotText: chunks
                                          .filter(
                                            (chunk) =>
                                              chunk.documentId ===
                                              item.documentId,
                                          )
                                          .sort(
                                            (a, b) => a.position - b.position,
                                          )
                                          .map((chunk) => chunk.text)
                                          .join('\n\n'),
                                      })
                                    }
                                  >
                                    {source.document?.visibility ===
                                      'only_me' && (
                                      <LockKeyhole
                                        className="size-3 shrink-0"
                                        aria-label="Only me"
                                      />
                                    )}
                                    <span>
                                      {source.document?.name ??
                                        'Open source document'}
                                    </span>
                                    <ArrowUpRight className="size-3.5 shrink-0" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
      {sourceDocument && (
        <SourceDocumentDialog
          key={`${sourceDocument.documentId}:${sourceDocument.excerpt}`}
          source={sourceDocument}
          workspaceMode={workspaceMode}
          onClose={() => setSourceDocument(null)}
        />
      )}
    </section>
  );
}
