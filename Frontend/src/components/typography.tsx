import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

type HeadingProps = HTMLAttributes<HTMLHeadingElement> & { children: ReactNode };

export function H1({ className, ...props }: HeadingProps) {
  return <h1 className={cn('text-2xl font-semibold tracking-tight', className)} {...props} />;
}

export function H2({ className, ...props }: HeadingProps) {
  return <h2 className={cn('text-xl font-semibold tracking-tight', className)} {...props} />;
}

export function H3({ className, ...props }: HeadingProps) {
  return <h3 className={cn('text-base font-semibold', className)} {...props} />;
}

export function Muted({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-sm text-muted-foreground', className)} {...props} />;
}
