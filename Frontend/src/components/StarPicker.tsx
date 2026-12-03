import { useId } from 'react';
import type { RatingScore } from '@/api/feedback';

type StarPickerProps = {
  value: RatingScore | 0;
  onChange: (next: RatingScore) => void;
  disabled?: boolean;
  label?: string;
};

const SCORES: RatingScore[] = [1, 2, 3, 4, 5];

export function StarPicker({ value, onChange, disabled, label = 'Calificación' }: StarPickerProps) {
  const groupId = useId();
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex items-center gap-1" role="radiogroup" aria-label={label}>
        {SCORES.map((score) => {
          const inputId = `${groupId}-${score}`;
          const filled = score <= value;
          return (
            <label
              key={score}
              htmlFor={inputId}
              className="cursor-pointer text-3xl leading-none transition-transform hover:scale-110 has-[input:focus-visible]:outline has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring"
              aria-label={`${score} ${score === 1 ? 'estrella' : 'estrellas'}`}
            >
              <input
                id={inputId}
                className="sr-only"
                type="radio"
                name={groupId}
                value={score}
                checked={value === score}
                onChange={() => onChange(score)}
              />
              <span aria-hidden="true" className={filled ? 'text-amber-400' : 'text-muted-foreground/50'}>
                {filled ? '★' : '☆'}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
