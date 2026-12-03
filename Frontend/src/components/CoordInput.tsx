import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { GeoPoint } from '@/api/rides';

type CoordInputProps = {
  label: string;
  value: GeoPoint;
  onChange: (next: GeoPoint) => void;
  disabled?: boolean;
};

function parseCoord(raw: string, fallback: number): number {
  if (raw === '' || raw === '-') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function CoordInput({ label, value, onChange, disabled }: CoordInputProps) {
  const latId = useId();
  const lngId = useId();

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={latId} className="text-xs text-muted-foreground">
            Latitud
          </Label>
          <Input
            id={latId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={String(value.latitude)}
            onChange={(e) =>
              onChange({ ...value, latitude: parseCoord(e.currentTarget.value, value.latitude) })
            }
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={lngId} className="text-xs text-muted-foreground">
            Longitud
          </Label>
          <Input
            id={lngId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={String(value.longitude)}
            onChange={(e) =>
              onChange({ ...value, longitude: parseCoord(e.currentTarget.value, value.longitude) })
            }
          />
        </div>
      </div>
    </fieldset>
  );
}
