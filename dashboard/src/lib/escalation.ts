import type { LTEscalationRecord } from '../api/types';

export function isEffectivelyClaimed(esc: LTEscalationRecord): boolean {
  return !!(
    esc.assigned_to &&
    esc.assigned_until &&
    new Date(esc.assigned_until) > new Date()
  );
}

/**
 * An acknowledgement is a notification: no workflow and no signal key, so
 * resolving it wakes nothing. A keyed row wakes whatever waits on its key.
 */
export function isAckEscalation(esc: Pick<LTEscalationRecord, 'workflow_type' | 'signal_key'>): boolean {
  return !esc.workflow_type && !esc.signal_key;
}

export function isAvailable(esc: LTEscalationRecord): boolean {
  return (
    esc.status === 'pending' &&
    (!esc.assigned_to ||
      !esc.assigned_until ||
      new Date(esc.assigned_until) <= new Date())
  );
}
