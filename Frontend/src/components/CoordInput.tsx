import { useEffect, useId, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { GeoPoint } from '@/api/rides';

type CoordInputProps = {
  label: string;
  value: GeoPoint;
  onChange: (next: GeoPoint) => void;
  disabled?: boolean;
};

function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function CoordInput({ label, value, onChange, disabled }: CoordInputProps) {
  const latId = useId();
  const lngId = useId();
  const [latText, setLatText] = useState(() => String(value.latitude));
  const [lngText, setLngText] = useState(() => String(value.longitude));
  // why: only sync draft text when `value` changes from the outside (preset picker, etc.).
  // Depending on the draft text would reset mid-typing (e.g. "-" would be wiped before "-4").
  const lastExtLatRef = useRef(value.latitude);
  const lastExtLngRef = useRef(value.longitude);

  useEffect(() => {
    if (lastExtLatRef.current !== value.latitude) {
      lastExtLatRef.current = value.latitude;
      setLatText(String(value.latitude));
    }
  }, [value.latitude]);

  useEffect(() => {
    if (lastExtLngRef.current !== value.longitude) {
      lastExtLngRef.current = value.longitude;
      setLngText(String(value.longitude));
    }
  }, [value.longitude]);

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
            value={latText}
            onChange={(e) => {
              const raw = e.currentTarget.value;
              setLatText(raw);
              const parsed = parseFiniteNumber(raw);
              if (parsed !== null) onChange({ ...value, latitude: parsed });
            }}
            onBlur={() => {
              if (parseFiniteNumber(latText) === null) setLatText(String(value.latitude));
            }}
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
            value={lngText}
            onChange={(e) => {
              const raw = e.currentTarget.value;
              setLngText(raw);
              const parsed = parseFiniteNumber(raw);
              if (parsed !== null) onChange({ ...value, longitude: parsed });
            }}
            onBlur={() => {
              if (parseFiniteNumber(lngText) === null) setLngText(String(value.longitude));
            }}
          />
        </div>
      </div>
    </fieldset>
  );
}
