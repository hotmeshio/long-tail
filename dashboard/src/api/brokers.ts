import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './client';
import { NATS_SUBJECT_PREFIX } from '../lib/nats/config';

export const BROKER_STATES = ['running', 'waiting', 'backing-off'] as const;
export type BrokerState = (typeof BROKER_STATES)[number];

/** What the container holding the broker lock last reported for one broker. */
export interface BrokerStatus {
  name: string;
  holder: string;
  state: BrokerState;
  roles: string[];
  /** The fleet the broker governs, when it is a fleet's governor; older servers leave it out. */
  governs?: { siteId: string; fleetId: string } | null;
  last_pass_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
  counts: Record<string, number>;
  /** Why the last pass ran; older servers leave it out. */
  last_woken_by?: string | null;
  /** Where a broker over an outside source has read to, as stored; older servers leave it out. */
  position?: unknown;
  position_at?: string | null;
  updated_at: string;
}

export const BROKERS_QUERY_KEY = 'brokers';

const BROKERS_PATH = '/brokers';

/** Every broker status write: `lt.events.system.broker.>`. */
export function brokerPattern(): string {
  return `${NATS_SUBJECT_PREFIX}.system.broker.>`;
}

/** The queue a broker works, as a list of its open escalations. */
export function brokerRolePath(role: string): string {
  return `/escalations/available?role=${encodeURIComponent(role)}`;
}

export async function fetchBrokers(): Promise<BrokerStatus[]> {
  const data = await apiFetch<{ brokers: BrokerStatus[] }>(BROKERS_PATH);
  return data.brokers ?? [];
}

export function useBrokers() {
  return useQuery<BrokerStatus[]>({
    queryKey: [BROKERS_QUERY_KEY],
    queryFn: fetchBrokers,
    staleTime: 5_000,
    placeholderData: (previous) => previous,
  });
}
