import { useState } from 'react';
import type { JournalEvent } from '@/api/events';

const SOURCE_COLORS: Record<string, string> = {
  'svc-02': 'bg-sky-400',
  'svc-03': 'bg-violet-400',
  'svc-04': 'bg-emerald-400',
  'svc-06': 'bg-amber-400',
  'svc-07': 'bg-pink-400',
  'svc-08': 'bg-muted-foreground',
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function EventCard({ event }: { event: JournalEvent }) {
  const [open, setOpen] = useState(false);
  const barClass = SOURCE_COLORS[event.source] ?? 'bg-muted-foreground';
  return (
    <article className="flex gap-3 rounded-lg border border-border bg-card px-3 py-2 animate-in slide-in-from-top-2">
      <span aria-hidden="true" className={`w-1 shrink-0 rounded-full ${barClass}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <header className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatTime(event.occurredAt)}</span>
          <span className="font-mono">{event.source}</span>
        </header>
        <h3 className="text-sm font-semibold">{event.type}</h3>
        <p className="truncate font-mono text-xs text-muted-foreground">
          cid {event.correlationId.slice(0, 8)}
        </p>
        <button
          type="button"
          className="self-start text-xs text-primary underline"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Ocultar detalles' : 'Ver detalles'}
        </button>
        {open && (
          <pre className="max-h-48 overflow-auto rounded-md bg-muted/40 p-2 text-xs">
            {JSON.stringify(event.data, null, 2)}
          </pre>
        )}
      </div>
    </article>
  );
}
