import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

export type EventScope = 'recent' | 'current' | 'all';

type EventFiltersProps = {
  scope: EventScope;
  onScopeChange: (next: EventScope) => void;
  paused: boolean;
  onPausedChange: (next: boolean) => void;
  currentCorrelationId: string | null;
  recentCount: number;
};

export function EventFilters({
  scope,
  onScopeChange,
  paused,
  onPausedChange,
  currentCorrelationId,
  recentCount,
}: EventFiltersProps) {
  async function copyCurrent() {
    if (!currentCorrelationId) return;
    try {
      await navigator.clipboard.writeText(currentCorrelationId);
      toast.message('Correlation id copiado');
    } catch {
      toast.error('No pudimos copiar al portapapeles');
    }
  }

  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 pb-3 text-xs">
      <div className="flex items-center gap-2 font-mono">
        <span className="text-muted-foreground">cid actual:</span>
        <span className="truncate">{currentCorrelationId ?? '—'}</span>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={copyCurrent}
          disabled={!currentCorrelationId}
          aria-label="Copiar correlation id"
          title="Copiar"
        >
          ⧉
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant={scope === 'current' ? 'default' : 'outline'}
          onClick={() => onScopeChange('current')}
          disabled={!currentCorrelationId}
        >
          Este viaje
        </Button>
        <Button
          size="xs"
          variant={scope === 'recent' ? 'default' : 'outline'}
          onClick={() => onScopeChange('recent')}
        >
          Mis últimos {recentCount || 0}
        </Button>
        <Button size="xs" variant={scope === 'all' ? 'default' : 'outline'} onClick={() => onScopeChange('all')}>
          Sin filtro
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor="event-pause" className="text-xs">
          Pausar polling
        </Label>
        <Switch id="event-pause" checked={paused} onCheckedChange={onPausedChange} />
      </div>
    </div>
  );
}
