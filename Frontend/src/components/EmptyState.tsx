import type { ReactNode } from 'react';

type EmptyStateProps = {
  title: string;
  description?: string;
  illustration: 'events' | 'offers' | 'ride';
  action?: ReactNode;
};

function Illustration({ kind }: { kind: EmptyStateProps['illustration'] }) {
  const common = 'h-20 w-20 text-muted-foreground/60';
  if (kind === 'events') {
    return (
      <svg className={common} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="10" y="12" width="44" height="40" rx="4" />
        <path d="M18 24h28M18 32h28M18 40h18" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'offers') {
    return (
      <svg className={common} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="32" cy="32" r="20" />
        <path d="M32 20v12l8 6" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className={common} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 44l12-16 10 10 18-22" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="52" cy="16" r="3" fill="currentColor" />
    </svg>
  );
}

export function EmptyState({ title, description, illustration, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <Illustration kind={illustration} />
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}
