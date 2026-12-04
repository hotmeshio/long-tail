import type { ReactNode } from 'react';
import { SectionLabel } from './SectionLabel';

/** A section on a barely sunken band with an accent left rule. */
export function Band({ title, aside, children, tone = 'accent' }: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  tone?: 'accent' | 'warning' | 'error' | 'success';
}) {
  const rule = {
    accent: 'border-accent/30',
    warning: 'border-status-warning/70',
    error: 'border-status-error/70',
    success: 'border-status-success/50',
  }[tone];
  return (
    <section className={`border-l-2 ${rule} bg-surface-sunken/40 px-4 py-4 @container`}>
      {(title || aside) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          {title && <h3 className="section-h2">{title}</h3>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** One label over one value. */
export function Fact({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <SectionLabel className="mb-1">{label}</SectionLabel>
      <div className="text-sm text-text-primary tabular-nums break-words">{children}</div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** Facts that pair up as the container widens. */
export function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 @dict-inline:grid-cols-2 @dict-pairs:grid-cols-4 gap-x-6 gap-y-4">
        {children}
      </div>
    </div>
  );
}
