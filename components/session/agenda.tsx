import type { AgendaItem } from '@/lib/negotiation-graph';

export function Agenda({
  items,
  selectedTopic,
  onSelect,
}: {
  items: AgendaItem[];
  selectedTopic?: string | null;
  onSelect?: (topic: string) => void;
}) {
  return (
    <section
      className="min-w-0 rounded-2xl border border-border bg-card"
      aria-label="Negotiation agenda"
    >
      <div className="border-b px-5 py-4">
        <h2 className="font-semibold">Agenda</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Topics and argument outlines
        </p>
      </div>
      {items.length ? (
        <ol className="divide-y divide-border">
          {items.map((item, index) => (
            <li key={item.id} className="px-5 py-5">
              <div className="flex items-baseline gap-3">
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {String(index + 1).padStart(2, '0')}
                </span>
                {onSelect ? (
                  <button
                    type="button"
                    className={`text-left text-base font-semibold hover:text-primary ${selectedTopic === item.topic ? 'text-primary' : ''}`}
                    aria-pressed={selectedTopic === item.topic}
                    onClick={() => onSelect(item.topic)}
                  >
                    {item.topic}
                  </button>
                ) : (
                  <h3 className="text-base font-semibold">{item.topic}</h3>
                )}
              </div>
              <ul className="ml-9 mt-3 list-disc space-y-2 pl-4 text-sm leading-6 text-foreground/80">
                {item.arguments.map((argument) => (
                  <li key={argument.id}>{argument.outline}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : (
        <div className="px-5 py-12 text-center text-sm text-muted-foreground">
          Prepare a negotiation to build its agenda.
        </div>
      )}
    </section>
  );
}
