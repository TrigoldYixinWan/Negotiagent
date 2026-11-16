import {
  Archive,
  Files,
  MessageSquareText,
  RadioTower,
  FlaskConical,
  Network,
} from 'lucide-react';
import Link from 'next/link';

export function WorkspaceHeader({
  active,
}: {
  active: 'documents' | 'assistant' | 'session' | 'sandbox' | 'graph';
}) {
  return (
    <header className="flex min-h-16 flex-wrap items-center gap-3 border-b border-border bg-card px-4 py-3 lg:px-6">
      <Link
        href="/graph"
        className="flex min-w-0 items-center gap-3"
        aria-label="Accord Desk home"
      >
        <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <Archive className="size-4.5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="truncate font-semibold tracking-tight">Accord Desk</p>
          <p className="hidden text-xs text-muted-foreground sm:block">
            Negotiation intelligence
          </p>
        </div>
      </Link>

      <nav
        className="ml-auto flex max-w-full flex-wrap items-center rounded-xl bg-muted p-1"
        aria-label="Primary navigation"
      >
        <Link href="/graph" aria-current={active === 'graph' ? 'page' : undefined}
          className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium ${active === 'graph' ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
          <Network className="size-4" aria-hidden="true" /> Graph
        </Link>
        <Link
          href="/documents"
          aria-current={active === 'documents' ? 'page' : undefined}
          className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
            active === 'documents'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Files className="size-4" aria-hidden="true" />
          Documents
        </Link>
        <Link
          href="/assistant"
          aria-current={active === 'assistant' ? 'page' : undefined}
          className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
            active === 'assistant'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <MessageSquareText className="size-4" aria-hidden="true" />
          Assistant
        </Link>
        <Link
          href="/session"
          aria-current={active === 'session' ? 'page' : undefined}
          className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
            active === 'session'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <RadioTower className="size-4" aria-hidden="true" />
          Live Session
        </Link>
      </nav>
      <Link
        href="/sandbox"
        aria-label="Research Sandbox"
        aria-current={active === 'sandbox' ? 'page' : undefined}
        className={`rounded-lg p-2 ${active === 'sandbox' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
      >
        <FlaskConical className="size-4" />
      </Link>
    </header>
  );
}
