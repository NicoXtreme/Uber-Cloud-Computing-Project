import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { EventCard } from '@/components/EventCard';
import { EventFilters, type EventScope } from '@/components/EventFilters';
import { EmptyState } from '@/components/EmptyState';
import { listEvents, type JournalEvent } from '@/api/events';
import { useRecentCorrelationIds } from '@/hooks/useRecentCorrelationIds';

export function EventDrawer() {
  const [params] = useSearchParams();
  const { ids: recentIds } = useRecentCorrelationIds();
  const currentCid = params.get('cid');

  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<EventScope>(currentCid ? 'current' : 'recent');
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (currentCid) {
      setScope('current');
    } else {
      setScope((prev) => (prev === 'current' ? 'recent' : prev));
    }
  }, [currentCid]);

  const correlationIds = useMemo(() => {
    if (scope === 'all') return undefined;
    if (scope === 'current') return currentCid ? [currentCid] : [];
    return recentIds;
  }, [scope, currentCid, recentIds]);

  const shouldQuery = scope === 'all' || (correlationIds && correlationIds.length > 0);

  const query = useQuery({
    queryKey: ['journal-events', scope, correlationIds?.join(',') ?? 'all'],
    queryFn: ({ signal }) => listEvents({ correlationIds, limit: 100, signal }),
    enabled: open && !!shouldQuery,
    refetchInterval: open && !paused && shouldQuery ? 2000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  const events = useMemo<JournalEvent[]>(() => {
    const raw = query.data?.events ?? [];
    const seen = new Set<string>();
    const deduped: JournalEvent[] = [];
    for (const event of raw) {
      if (seen.has(event.eventId)) continue;
      seen.add(event.eventId);
      deduped.push(event);
    }
    return deduped.sort(
      (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
    );
  }, [query.data]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            className="fixed bottom-6 right-6 shadow-lg"
            aria-label="Abrir stream de eventos"
          >
            <span aria-hidden="true">⚡</span> Events
          </Button>
        }
      />
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Event stream</SheetTitle>
          <SheetDescription>Diario en vivo desde svc-08.</SheetDescription>
        </SheetHeader>
        <EventFilters
          scope={scope}
          onScopeChange={setScope}
          paused={paused}
          onPausedChange={setPaused}
          currentCorrelationId={currentCid}
          recentCount={recentIds.length}
        />
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 pb-6">
          {events.length === 0 && !query.isFetching && (
            <EmptyState
              illustration="events"
              title="Sin eventos todavía"
              description="Cuando corras un flujo rider+driver los eventos aparecerán aquí."
            />
          )}
          {events.map((event) => (
            <EventCard key={event.eventId} event={event} />
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
