import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';
import { useEventSubscription } from '../hooks/useEventContext';
import { NATS_SUBJECT_PREFIX } from '../lib/nats/config';
import { getInvalidationScheduler } from '../lib/realtime-refresh';
import type {
  RetentionOverviewResponse,
  RetentionPlanRequest,
  RetentionPlanResponse,
  RetentionPolicy,
  RetentionSchedule,
  RetentionSchedulePatch,
  RetentionSchedulePreview,
  RetentionScheduleRequest,
  RetentionSchedulesResponse,
  RetentionSession,
  RetentionSessionCommand,
  RetentionSessionRequest,
  RetentionSessionStatus,
  RetentionSessionsQuery,
  RetentionSessionsResponse,
} from './types/retention';

export type * from './types/retention';

// ── Paths and keys ───────────────────────────────────────────────────────────

const RETENTION_PATH = '/maintenance/retention';

/** Every app's overview query. */
const RETENTION_OVERVIEW_PREFIX = ['retention', 'overview'] as const;

export const RETENTION_QUERY_KEYS = {
  all: ['retention'] as const,
  policy: ['retention', 'policy'] as const,
  overview: (appId: string) => ['retention', 'overview', appId] as const,
  sessions: ['retention', 'sessions'] as const,
  session: (id: string) => ['retention', 'session', id] as const,
  schedules: ['retention', 'schedules'] as const,
  preview: (body: unknown) => ['retention', 'schedule-preview', body] as const,
};

/** Every retention event: system.maintenance.retention.{session|schedule}.{id}.{verb}. */
export const RETENTION_EVENT_PATTERN = `${NATS_SUBJECT_PREFIX}.system.maintenance.>`;

const SESSION_SUBJECT = '.retention.session.';
const SCHEDULE_SUBJECT = '.retention.schedule.';

const ACTIVE_STATUSES: ReadonlySet<RetentionSessionStatus> = new Set(['running', 'paused', 'cancelling']);

/** Running, paused, or cancelling: the statuses that hold the one-at-a-time slot. */
export function isActiveSessionStatus(status: RetentionSessionStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

const json = (body: unknown) => ({ body: JSON.stringify(body) });

// ── Reads ────────────────────────────────────────────────────────────────────

export function useRetentionPolicy() {
  return useQuery<RetentionPolicy>({
    queryKey: RETENTION_QUERY_KEYS.policy,
    queryFn: () => apiFetch(`${RETENTION_PATH}/policy`),
  });
}

export function useRetentionOverview(appId: string | null) {
  return useQuery<RetentionOverviewResponse>({
    queryKey: RETENTION_QUERY_KEYS.overview(appId ?? ''),
    queryFn: () => apiFetch(`${RETENTION_PATH}/overview?appId=${encodeURIComponent(appId ?? '')}`),
    enabled: !!appId,
  });
}

/** One page of sessions, newest first, with the total the filters match. */
export function useRetentionSessions(query: RetentionSessionsQuery = {}) {
  return useQuery<RetentionSessionsResponse>({
    queryKey: [...RETENTION_QUERY_KEYS.sessions, query],
    queryFn: () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') params.set(key, String(value));
      }
      return apiFetch(`${RETENTION_PATH}/sessions?${params}`);
    },
    placeholderData: (previous) => previous,
  });
}

export function useRetentionSession(id: string | null) {
  return useQuery<{ session: RetentionSession }>({
    queryKey: RETENTION_QUERY_KEYS.session(id ?? ''),
    queryFn: () => apiFetch(`${RETENTION_PATH}/sessions/${encodeURIComponent(id ?? '')}`),
    enabled: !!id,
  });
}

export function useRetentionSchedules() {
  return useQuery<RetentionSchedulesResponse>({
    queryKey: RETENTION_QUERY_KEYS.schedules,
    queryFn: () => apiFetch(`${RETENTION_PATH}/schedules`),
  });
}

/** The server's reading of a draft schedule: cadence, next runs, phrase, problems. */
export function useRetentionSchedulePreview(body: Omit<RetentionScheduleRequest, 'confirm'> | null) {
  return useQuery<RetentionSchedulePreview>({
    queryKey: RETENTION_QUERY_KEYS.preview(body),
    queryFn: () => apiFetch(`${RETENTION_PATH}/schedules/preview`, { method: 'POST', ...json(body) }),
    enabled: !!body,
    staleTime: Infinity,
  });
}

// ── Writes ───────────────────────────────────────────────────────────────────

function useInvalidateRetention() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: RETENTION_QUERY_KEYS.all });
}

export function useCreateRetentionPlan() {
  return useMutation<RetentionPlanResponse, Error, RetentionPlanRequest>({
    mutationFn: (body) => apiFetch(`${RETENTION_PATH}/plans`, { method: 'POST', ...json(body) }),
  });
}

export function useStartRetentionSession() {
  const invalidate = useInvalidateRetention();
  return useMutation<{ session: RetentionSession }, Error, RetentionSessionRequest>({
    mutationFn: (body) => apiFetch(`${RETENTION_PATH}/sessions`, { method: 'POST', ...json(body) }),
    onSuccess: invalidate,
  });
}

export function useRetentionSessionCommand() {
  const invalidate = useInvalidateRetention();
  return useMutation<{ session: RetentionSession }, Error, { id: string; command: RetentionSessionCommand }>({
    mutationFn: ({ id, command }) =>
      apiFetch(`${RETENTION_PATH}/sessions/${encodeURIComponent(id)}/${command}`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

export function useCreateRetentionSchedule() {
  const invalidate = useInvalidateRetention();
  return useMutation<{ schedule: RetentionSchedule }, Error, RetentionScheduleRequest>({
    mutationFn: (body) => apiFetch(`${RETENTION_PATH}/schedules`, { method: 'POST', ...json(body) }),
    onSuccess: invalidate,
  });
}

export function useUpdateRetentionSchedule() {
  const invalidate = useInvalidateRetention();
  return useMutation<{ schedule: RetentionSchedule }, Error, { id: string; patch: RetentionSchedulePatch }>({
    mutationFn: ({ id, patch }) =>
      apiFetch(`${RETENTION_PATH}/schedules/${encodeURIComponent(id)}`, { method: 'PATCH', ...json(patch) }),
    onSuccess: invalidate,
  });
}

export function useDeleteRetentionSchedule() {
  const invalidate = useInvalidateRetention();
  return useMutation<unknown, Error, string>({
    // A 204 carries no body; only a parse failure on an ok response is swallowed.
    mutationFn: (id) =>
      apiFetch(`${RETENTION_PATH}/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' })
        .catch((err) => { if (err instanceof SyntaxError) return null; throw err; }),
    onSuccess: invalidate,
  });
}

export function useRunRetentionSchedule() {
  const invalidate = useInvalidateRetention();
  return useMutation<{ session: RetentionSession }, Error, string>({
    mutationFn: (id) => apiFetch(`${RETENTION_PATH}/schedules/${encodeURIComponent(id)}/run`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

// ── Events ───────────────────────────────────────────────────────────────────

function isSession(value: unknown): value is RetentionSession {
  const v = value as Partial<RetentionSession> | null;
  return !!v && typeof v.id === 'string' && typeof v.status === 'string' && Array.isArray(v.targets);
}

/** The overview's live session after a session event: shown while active, cleared once it ends. */
export function withActiveSession(
  overview: RetentionOverviewResponse | undefined,
  session: RetentionSession,
): RetentionOverviewResponse | undefined {
  if (!overview) return overview;
  if (isActiveSessionStatus(session.status)) return { ...overview, active: session };
  return overview.active?.id === session.id ? { ...overview, active: null } : overview;
}

/**
 * Keeps every retention query current from events. A session event paints its
 * snapshot into the session's own query and the overview's live session, so
 * progress needs no round trip. The lists and overview figures refetch through
 * the shared refresh scheduler, bounded per tier however fast events arrive.
 */
export function useRetentionEvents() {
  const queryClient = useQueryClient();
  useEventSubscription(RETENTION_EVENT_PATTERN, (event) => {
    const type = String(event.type ?? '');
    const data = (event as { data?: unknown }).data;
    if (type.includes(SESSION_SUBJECT) && isSession(data)) {
      queryClient.setQueryData(RETENTION_QUERY_KEYS.session(data.id), { session: data });
      queryClient.setQueriesData<RetentionOverviewResponse>(
        { queryKey: RETENTION_OVERVIEW_PREFIX },
        (overview) => withActiveSession(overview, data),
      );
    }
    const scheduler = getInvalidationScheduler(queryClient);
    scheduler.request('LIST', type.includes(SCHEDULE_SUBJECT)
      ? [RETENTION_QUERY_KEYS.sessions, RETENTION_QUERY_KEYS.schedules]
      : [RETENTION_QUERY_KEYS.sessions]);
    scheduler.request('SUMMARY', [RETENTION_OVERVIEW_PREFIX]);
  });
}
