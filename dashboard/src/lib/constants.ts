/** Fallback claim durations (minutes) when settings haven't loaded yet. */
export const DEFAULT_CLAIM_DURATIONS = [15, 30, 60, 240];

/** Format a duration in minutes to a human-readable label. */
export function formatClaimDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return hours === 1 ? '1 hour' : `${hours} hours`;
  return `${minutes} min`;
}

export const PRIORITY_OPTIONS = [
  { value: '1', label: 'P1 — Critical' },
  { value: '2', label: 'P2 — High' },
  { value: '3', label: 'P3 — Normal' },
  { value: '4', label: 'P4 — Low' },
] as const;

export const ESCALATION_STATUS = {
  PENDING: 'pending',
  RESOLVED: 'resolved',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
} as const;
