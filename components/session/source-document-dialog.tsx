'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DocumentItem } from '@/lib/document-types';
import {
  getDocumentsEndpoint,
  type WorkspaceMode,
} from '@/lib/workspace-client';

export type SourceDocumentSelection = {
  documentId: string;
  name: string;
  excerpt: string;
  snapshotText: string;
};

export function SourceDocumentDialog({
  source,
  workspaceMode,
  onClose,
}: {
  source: SourceDocumentSelection;
  workspaceMode?: WorkspaceMode;
  onClose: () => void;
}) {
  const [document, setDocument] = useState<DocumentItem | null>(null);
  const [loading, setLoading] = useState(Boolean(workspaceMode));
  const [error, setError] = useState<string | null>(null);
  const endpoint = workspaceMode
    ? `${getDocumentsEndpoint(workspaceMode)}?id=${encodeURIComponent(source.documentId)}`
    : null;
  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint!, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const result = (await response.json()) as {
          document?: DocumentItem;
          error?: string;
        };
        if (!response.ok || !result.document)
          throw new Error(result.error || 'Unable to open this document.');
        if (!controller.signal.aborted) setDocument(result.document);
      } catch (reason) {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : 'Unable to open this document.',
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint]);
  const text = document?.extractedText ?? source.snapshotText;
  const offset = source.excerpt ? text.indexOf(source.excerpt) : -1;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="leading-6">{source.name}</DialogTitle>
          <DialogDescription>
            {document ? 'Document text' : 'Source snapshot'}
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center gap-2 p-8 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Opening document…
          </div>
        ) : (
          <>
            {error && (
              <p className="text-sm text-muted-foreground">
                {error} Showing the saved source text.
              </p>
            )}
            {document && offset < 0 && source.excerpt && (
              <p className="text-sm text-muted-foreground">
                This excerpt could not be located in the current file. The file
                may have changed since preparation.
              </p>
            )}
            <div
              className="max-h-[65vh] overflow-y-auto rounded-lg border bg-background p-5"
              aria-label="Document text"
              data-source-text
            >
              <p className="whitespace-pre-wrap break-words text-sm leading-7">
                {offset >= 0 ? (
                  <>
                    {text.slice(0, offset)}
                    <mark
                      ref={(node) => {
                        const viewport =
                          node?.closest<HTMLElement>('[data-source-text]');
                        if (node && viewport)
                          viewport.scrollTop +=
                            node.getBoundingClientRect().top -
                            viewport.getBoundingClientRect().top -
                            viewport.clientHeight / 3;
                      }}
                      className="rounded bg-amber-100 text-inherit"
                    >
                      {source.excerpt}
                    </mark>
                    {text.slice(offset + source.excerpt.length)}
                  </>
                ) : (
                  text || 'No document text is available.'
                )}
              </p>
            </div>
            {endpoint && document && (
              <a
                href={`${endpoint}&download=1`}
                className="inline-flex w-fit items-center gap-2 text-sm text-primary underline underline-offset-4"
              >
                <Download className="size-4" />
                Download original file
              </a>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
