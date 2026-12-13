import { useQuery } from '@tanstack/react-query';
import { apiFetch, ApiError } from './client';
import type { LTEscalationRecord } from './types';

// ── Index ────────────────────────────────────────────────────────────────────

export interface MachineHealth {
  offline: boolean;
  quiet: boolean;
  alarms: number;
  /** Escalations waiting on a person about this machine. */
  people: number;
  /** Handoffs parked for it and not yet taken. */
  waiting: number;
  /** Handoffs it holds. */
  working: number;
  commands: number;
  watches: number;
  /** Open machine-hold escalations: while one stands the machine takes no work. */
  holds: number;
  /** The newest hold's reason. */
  heldFor: string | null;
  attention: boolean;
}

export type MachineAttributes = Record<string, string | number | boolean>;

export interface MachineIndexRow {
  siteId: string;
  fleetId: string;
  machineId: string;
  process: string;
  role: string;
  address: string | null;
  description: string;
  enabled: boolean;
  attributes: MachineAttributes;
  /** The production line the machine serves, when it names one; older servers leave it out. */
  line?: string | null;
  /** Its tags: site, line, process and every attribute, as text; older servers leave it out. */
  tags?: Record<string, string>;
  health: MachineHealth;
  /** Its twin's current state, when a twin runs for it. */
  state: string | null;
  /** The order of the handoff it holds. */
  job: string | null;
  /** The machine as the registry stores it, every field, to edit and save back. */
  definition: MachineDefinition;
}

export interface MachineCounts {
  total: number;
  /** Machines per twin state; `none` counts machines no twin watches. */
  states: Record<string, number>;
  offline: number;
  alarms: number;
  attention: number;
  disabled: number;
}

export interface MachineIndex {
  machines: MachineIndexRow[];
  total: number;
  counts: MachineCounts;
  limit: number;
  offset: number;
  /** False when the deployment has no machine surface. */
  declared: boolean;
}

export const MACHINE_SORTS = ['fleet', 'site', 'line', 'process', 'state', 'attention'] as const;
/** A named sort, or `tag:<key>`: grouped by a tag the fleets stamp on their rows. */
export type MachineSort = (typeof MACHINE_SORTS)[number] | `tag:${string}`;
const TAG_SORT_PREFIX = 'tag:';

/** The sort that groups by a tag. */
export const tagSort = (key: string): MachineSort => `${TAG_SORT_PREFIX}${key}`;
/** The tag a sort groups by, or null for a named sort. */
export const tagOfSort = (sort: string): string | null => (sort.startsWith(TAG_SORT_PREFIX) ? sort.slice(TAG_SORT_PREFIX.length) : null);

/** The state filter for machines no twin watches. */
export const NO_STATE = 'none';

export interface MachineIndexParams {
  q?: string;
  /** Machines carrying every one of these tags: site, fleet, line, process, or any attribute. */
  tags?: Record<string, string>;
  site?: string;
  fleet?: string;
  /** Machines on this production line. */
  line?: string;
  process?: string;
  state?: string;
  attention?: boolean;
  sort?: MachineSort;
  limit: number;
  offset: number;
}

export const MACHINE_INDEX_QUERY_KEY = 'machineIndex';
export const MACHINE_HISTORY_QUERY_KEY = 'machineHistory';

const MACHINES_PATH = '/machines/machines';
const LINES_PATH = '/machines/lines';

function machineApiPath(siteId: string, fleetId: string, machineId: string): string {
  return `${LINES_PATH}/${encodeURIComponent(siteId)}/${encodeURIComponent(fleetId)}/machines/${encodeURIComponent(machineId)}`;
}

function emptyIndex(params: MachineIndexParams, declared: boolean): MachineIndex {
  return {
    machines: [], total: 0, limit: params.limit, offset: params.offset, declared,
    counts: { total: 0, states: {}, offline: 0, alarms: 0, attention: 0, disabled: 0 },
  };
}

/** Every machine across every fleet; a deployment without a surface answers 404 and reads as undeclared. */
export async function fetchMachineIndex(params: MachineIndexParams): Promise<MachineIndex> {
  const query = new URLSearchParams();
  for (const key of ['q', 'site', 'fleet', 'line', 'process', 'state', 'sort'] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  if (params.tags && Object.keys(params.tags).length) query.set('tags', JSON.stringify(params.tags));
  if (params.attention) query.set('attention', 'true');
  query.set('limit', String(params.limit));
  query.set('offset', String(params.offset));
  try {
    const data = await apiFetch<Omit<MachineIndex, 'declared'>>(`${MACHINES_PATH}?${query.toString()}`);
    return { ...emptyIndex(params, true), ...data, declared: true };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return emptyIndex(params, false);
    throw err;
  }
}

export const MACHINE_TAGS_QUERY_KEY = 'machineTags';

interface MachineTagsReply {
  tags: Record<string, string[]>;
  /** The tags enabled fleets stamp on their machines' rows. */
  facets?: string[];
}

async function fetchMachineTags(): Promise<MachineTagsReply> {
  try {
    return await apiFetch<MachineTagsReply>(`${MACHINES_PATH}/tags`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { tags: {} };
    throw err;
  }
}

/** Every tag the machines carry, each with its values: what the tag filter suggests. */
export function useMachineTags() {
  return useQuery<MachineTagsReply, Error, Record<string, string[]>>({
    queryKey: [MACHINE_TAGS_QUERY_KEY], queryFn: fetchMachineTags, staleTime: 30_000, select: (reply) => reply.tags,
  });
}

/** The tags fleets stamp on their rows: what Machines can group by beyond its named sorts. */
export function useDeclaredFacets() {
  return useQuery<MachineTagsReply, Error, string[]>({
    queryKey: [MACHINE_TAGS_QUERY_KEY], queryFn: fetchMachineTags, staleTime: 30_000, select: (reply) => reply.facets ?? [],
  });
}

/** Tags in the URL: one JSON object, so any combination round-trips. */
export function parseTags(raw: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

export const tagsText = (tags: Record<string, string>): string => (Object.keys(tags).length ? JSON.stringify(tags) : '');

/** The Machines page filtered to one tag, as a link. */
export const machinesWithTag = (key: string, value: string): string => `/machines?tags=${encodeURIComponent(tagsText({ [key]: value }))}`;

export function useMachineIndex(params: MachineIndexParams) {
  return useQuery<MachineIndex>({
    queryKey: [MACHINE_INDEX_QUERY_KEY, params],
    queryFn: () => fetchMachineIndex(params),
    staleTime: 5_000,
    placeholderData: (previous) => previous,
  });
}

/** One machine's row in the index, looked up by its fleet and id. */
export function useMachine(siteId: string, fleetId: string, machineId: string) {
  return useQuery<MachineIndexRow | null>({
    queryKey: [MACHINE_INDEX_QUERY_KEY, 'one', siteId, fleetId, machineId],
    queryFn: async () => {
      const index = await fetchMachineIndex({ site: siteId, fleet: fleetId, q: machineId, limit: 500, offset: 0 });
      return index.machines.find((m) => m.machineId === machineId) ?? null;
    },
    enabled: !!siteId && !!fleetId && !!machineId,
    staleTime: 5_000,
  });
}

// ── History ──────────────────────────────────────────────────────────────────

export interface MachineHistoryPage {
  escalations: LTEscalationRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface MachineHistoryParams {
  status?: string;
  /** One escalation type, such as `machine-watch`. */
  type?: string;
  limit: number;
  offset: number;
}

export function fetchMachineHistory(siteId: string, fleetId: string, machineId: string, params: MachineHistoryParams): Promise<MachineHistoryPage> {
  const query = new URLSearchParams({ limit: String(params.limit), offset: String(params.offset) });
  if (params.status) query.set('status', params.status);
  if (params.type) query.set('type', params.type);
  return apiFetch<MachineHistoryPage>(`${machineApiPath(siteId, fleetId, machineId)}/history?${query.toString()}`);
}

export function useMachineHistory(siteId: string, fleetId: string, machineId: string, params: MachineHistoryParams) {
  return useQuery<MachineHistoryPage>({
    queryKey: [MACHINE_HISTORY_QUERY_KEY, siteId, fleetId, machineId, params],
    queryFn: () => fetchMachineHistory(siteId, fleetId, machineId, params),
    enabled: !!siteId && !!fleetId && !!machineId,
    staleTime: 5_000,
    placeholderData: (previous) => previous,
  });
}

// ── Changes ──────────────────────────────────────────────────────────────────

/** A machine as the registry stores it; the server validates the rest of the shape. */
export interface MachineDefinition {
  machineId: string;
  process: string;
  role?: string;
  address?: string;
  description: string;
  enabled?: boolean;
  attributes?: MachineAttributes;
  [key: string]: unknown;
}

/** Add a machine to a running fleet, or change one; the fleet runs again on it, with no restart. */
export function saveMachine(siteId: string, fleetId: string, machine: MachineDefinition, version?: number): Promise<unknown> {
  return apiFetch<unknown>(machineApiPath(siteId, fleetId, machine.machineId), {
    method: 'PUT',
    body: JSON.stringify(version === undefined ? { machine } : { machine, version }),
  });
}

/** A change to a machine's facts: its line, description, and attributes set or removed. */
export interface MachineFactChange {
  line?: string | null;
  description?: string;
  attributes?: { set?: MachineAttributes; remove?: string[] };
}

export interface MachineFactUpdate {
  machine: MachineDefinition;
  version: number;
  changed: boolean;
}

/** Change a machine's facts in place; its gateway keeps running. */
export function updateMachineFacts(siteId: string, fleetId: string, machineId: string, change: MachineFactChange): Promise<MachineFactUpdate> {
  return apiFetch<MachineFactUpdate>(machineApiPath(siteId, fleetId, machineId), { method: 'PATCH', body: JSON.stringify({ change }) });
}

/** Remove a machine that holds no open escalation. The reply carries no body. */
export async function removeMachine(siteId: string, fleetId: string, machineId: string): Promise<void> {
  try {
    await apiFetch<unknown>(machineApiPath(siteId, fleetId, machineId), { method: 'DELETE' });
  } catch (err) {
    if (err instanceof SyntaxError) return;
    throw err;
  }
}

/** The dashboard path of one machine. */
export function machinePath(row: Pick<MachineIndexRow, 'siteId' | 'fleetId' | 'machineId'>): string {
  return `/machines/${encodeURIComponent(row.siteId)}/${encodeURIComponent(row.fleetId)}/${encodeURIComponent(row.machineId)}`;
}

/** The dashboard path of one fleet. */
export function fleetPath(row: { siteId: string; fleetId: string }): string {
  return `/fleets/${encodeURIComponent(row.siteId)}/${encodeURIComponent(row.fleetId)}`;
}
