import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useSession } from '@/session/useSession';
import { postSupportTicket, type SupportCategory } from '@/api/feedback';

const CATEGORIES: { value: SupportCategory; label: string }[] = [
  { value: 'billing', label: 'Facturación' },
  { value: 'safety', label: 'Seguridad' },
  { value: 'app_issue', label: 'Problema con la app' },
  { value: 'other', label: 'Otro' },
];

type SupportDialogProps = {
  trigger: ReactNode;
  tripId?: string;
  defaultCategory?: SupportCategory;
};

export function SupportDialog({ trigger, tripId, defaultCategory = 'billing' }: SupportDialogProps) {
  const categoryId = useId();
  const descriptionId = useId();
  const tripFieldId = useId();
  const { session } = useSession();

  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<SupportCategory>(defaultCategory);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !session) return;
    if (description.trim().length === 0) {
      toast.error('Cuéntanos qué pasó');
      return;
    }
    setSubmitting(true);
    try {
      await postSupportTicket({
        token: session.accessToken,
        category,
        description: description.trim(),
        tripId,
      });
      toast.success('Ticket creado, te contactaremos pronto');
      setDescription('');
      setOpen(false);
    } catch {
      toast.error('No pudimos crear el ticket');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger as React.ReactElement} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reportar un problema</DialogTitle>
          <DialogDescription>
            Nuestro equipo recibirá un ticket y te contactará.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={onSubmit}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={categoryId}>Categoría</Label>
            <select
              id={categoryId}
              name="category"
              value={category}
              onChange={(e) => setCategory(e.currentTarget.value as SupportCategory)}
              className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value} className="bg-popover text-popover-foreground">
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={descriptionId}>Descripción</Label>
            <textarea
              id={descriptionId}
              name="description"
              rows={4}
              maxLength={1000}
              required
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
              className="w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              placeholder="Describe el problema"
            />
          </div>

          {tripId && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={tripFieldId}>Viaje relacionado</Label>
              <Input id={tripFieldId} name="tripId" value={tripId} readOnly className="font-mono text-xs" />
            </div>
          )}

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              Cancelar
            </DialogClose>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Enviando…' : 'Enviar ticket'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
