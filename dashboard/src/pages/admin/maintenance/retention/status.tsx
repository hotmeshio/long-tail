import type { RetentionSessionStatus } from '../../../../api/retention';

export type BandTone = 'accent' | 'warning' | 'error' | 'success';

export const SESSION_STATUS_STYLE: Record<RetentionSessionStatus, { label: string; dot: string; tone: BandTone }> = {
  running: { label: 'Running', dot: 'bg-status-active animate-pulse', tone: 'accent' },
  paused: { label: 'Paused', dot: 'bg-status-pending-graphic', tone: 'warning' },
  cancelling: { label: 'Cancelling', dot: 'bg-status-pending-graphic', tone: 'warning' },
  completed: { label: 'Completed', dot: 'bg-status-success-graphic', tone: 'success' },
  cancelled: { label: 'Cancelled', dot: 'bg-text-tertiary', tone: 'accent' },
  failed: { label: 'Failed', dot: 'bg-status-error', tone: 'error' },
  interrupted: { label: 'Interrupted', dot: 'bg-status-error', tone: 'error' },
  skipped: { label: 'Skipped', dot: 'bg-text-tertiary', tone: 'accent' },
};

/** A status dot and word. `reason` rides the title for hover and screen readers. */
export function SessionStatusChip({ status, reason }: { status: RetentionSessionStatus; reason?: string | null }) {
  const s = SESSION_STATUS_STYLE[status];
  const title = reason ? `${s.label}: ${reason}` : s.label;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary max-w-full" title={title}>
      <span className={`w-2.5 h-2.5 rounded-full dot-ring shrink-0 ${s.dot}`} aria-hidden />
      <span className="truncate">{s.label}</span>
      {reason && <span className="sr-only">: {reason}</span>}
    </span>
  );
}

/** Words for a pause reason: the operator, or the guardrail that tripped. */
export function describePauseReason(reason: string | null): string | null {
  if (!reason) return null;
  return reason === 'operator' ? 'paused by an operator' : reason;
}
