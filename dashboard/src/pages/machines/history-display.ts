import type { LTEscalationRecord } from '../../api/types';
import { watchValuesOf } from './watch-row';

/** The resolver payload as an object; list rows carry it as JSON text. */
export function payloadOf(record: Pick<LTEscalationRecord, 'resolver_payload'>): Record<string, unknown> {
  const raw = record.resolver_payload;
  if (!raw) return {};
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** How an escalation ended, in a few words: what woke a watch, a handoff's receipt, a command's reply. */
export function outcomeOf(record: Pick<LTEscalationRecord, 'status' | 'resolver_payload'>): string {
  if (record.status === 'pending') return 'open';
  if (record.status !== 'resolved') return record.status;
  const p = payloadOf(record);
  if (typeof p.matched === 'string') return p.matched;
  if (p.received === true) return 'received';
  if (typeof p.errorCode === 'string') return p.errorCode;
  if (typeof p.status === 'string') return p.status;
  return 'resolved';
}

/** What an escalation is, by its type and subtype: `machine-watch · printing`. */
export function kindOf(record: Pick<LTEscalationRecord, 'type' | 'subtype'>): string {
  return record.subtype && record.subtype !== record.type ? `${record.type} · ${record.subtype}` : record.type;
}

/** The values a watch keeps, from its resolution or its items, on one line. */
export function aggregateLine(record: Pick<LTEscalationRecord, 'metadata' | 'resolver_payload'> & { envelope?: unknown }): string {
  const fromPayload = payloadOf(record).aggregate;
  const aggregate = (fromPayload && typeof fromPayload === 'object' ? fromPayload : watchValuesOf(record)) as Record<string, unknown> | undefined;
  if (!aggregate) return '';
  return Object.entries(aggregate).map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
}

export const escalationPath = (id: string) => `/escalations/detail/${encodeURIComponent(id)}`;
