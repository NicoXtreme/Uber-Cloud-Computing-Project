type CountdownRingProps = {
  secondsRemaining: number;
  totalSeconds: number;
  label?: string;
};

const SIZE = 56;
const STROKE = 6;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function CountdownRing({ secondsRemaining, totalSeconds, label }: CountdownRingProps) {
  const clamped = Math.max(0, Math.min(totalSeconds, secondsRemaining));
  const progress = totalSeconds > 0 ? clamped / totalSeconds : 0;
  const offset = CIRCUMFERENCE * (1 - progress);
  const text = `${Math.ceil(clamped)}s`;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={totalSeconds}
      aria-valuenow={Math.ceil(clamped)}
      aria-label={label ?? 'Tiempo restante'}
      className="relative inline-flex items-center justify-center"
      style={{ width: SIZE, height: SIZE }}
    >
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          stroke="currentColor"
          strokeOpacity="0.15"
          strokeWidth={STROKE}
          fill="none"
        />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          stroke="currentColor"
          strokeWidth={STROKE}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          style={{ transition: 'stroke-dashoffset 500ms linear' }}
        />
      </svg>
      <span className="absolute text-xs font-medium tabular-nums">{text}</span>
    </div>
  );
}
