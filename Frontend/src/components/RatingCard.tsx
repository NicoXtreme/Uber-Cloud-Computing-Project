import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StarPicker } from '@/components/StarPicker';
import { ApiError } from '@/api/client';
import { postTripRating, type RatingScore } from '@/api/feedback';

type RatingCardProps = {
  tripId: string;
  token: string;
  correlationId: string | null;
};

export function RatingCard({ tripId, token, correlationId }: RatingCardProps) {
  const queryClient = useQueryClient();
  const [score, setScore] = useState<RatingScore | 0>(0);
  const [comment, setComment] = useState('');
  const [submitted, setSubmitted] = useState<RatingScore | null>(null);
  const [duplicated, setDuplicated] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (submitted) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>¡Gracias por tu calificación!</CardTitle>
          <CardDescription>
            {'★'.repeat(submitted)}
            {'☆'.repeat(5 - submitted)}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (duplicated) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Ya calificaste este viaje</CardTitle>
          <CardDescription>Gracias por tu retroalimentación.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || score === 0) return;
    setSubmitting(true);
    try {
      await postTripRating({
        tripId,
        token,
        correlationId: correlationId ?? crypto.randomUUID(),
        score,
        comment: comment.trim() ? comment.trim() : undefined,
      });
      toast.success('Calificación enviada. ¡Gracias!');
      setSubmitted(score);
      void queryClient.invalidateQueries({ queryKey: ['rating-summary'] });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setDuplicated(true);
      } else {
        toast.error('No pudimos enviar la calificación');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Califica tu viaje</CardTitle>
        <CardDescription>¿Cómo estuvo el servicio?</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={onSubmit}>
          <StarPicker value={score} onChange={setScore} disabled={submitting} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rating-comment" className="text-sm font-medium">
              Comentario (opcional)
            </label>
            <textarea
              id="rating-comment"
              name="comment"
              rows={3}
              maxLength={1000}
              className="w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              value={comment}
              onChange={(e) => setComment(e.currentTarget.value)}
              placeholder="Cuéntanos qué tal estuvo"
            />
          </div>
          <Button type="submit" disabled={submitting || score === 0}>
            {submitting ? 'Enviando…' : 'Enviar calificación'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
