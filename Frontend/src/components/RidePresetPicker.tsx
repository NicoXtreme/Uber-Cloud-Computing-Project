import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RideMap, type MapRoute } from '@/components/RideMap';
import { RIDE_PRESETS, type RidePreset } from '@/lib/presets';

type RidePresetPickerProps = {
  selectedPresetId: string | null;
  onSelect: (preset: RidePreset) => void;
  disabled?: boolean;
};

export function RidePresetPicker({ selectedPresetId, onSelect, disabled }: RidePresetPickerProps) {
  const routes: MapRoute[] = RIDE_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.name,
    pickup: preset.pickup,
    destination: preset.destination,
    kind: preset.id === selectedPresetId ? 'selected' : 'preset',
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rutas sugeridas</CardTitle>
        <CardDescription>
          Toca cualquier sugerencia (o un trazo en el mapa) para usar esas coordenadas.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <RideMap
          routes={routes}
          className="h-72 overflow-hidden rounded-lg border border-border"
          onSelectRoute={(id) => {
            const preset = RIDE_PRESETS.find((p) => p.id === id);
            if (preset && !disabled) onSelect(preset);
          }}
        />
        <div className="flex flex-wrap gap-2">
          {RIDE_PRESETS.map((preset) => {
            const isSelected = preset.id === selectedPresetId;
            return (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={isSelected ? 'default' : 'outline'}
                onClick={() => onSelect(preset)}
                disabled={disabled}
                className="gap-2"
              >
                <Badge variant={isSelected ? 'secondary' : 'outline'} className="text-[10px]">
                  {preset.tag}
                </Badge>
                <span>{preset.name}</span>
              </Button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
