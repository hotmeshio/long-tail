/**
 * The machine index: every machine in every enabled fleet, with how it is now,
 * counted from its open escalations in one statement. A machine's twin state
 * comes from the newest open escalation that names it and says one: a watch's
 * subtype, which a twin sets to the state it watches in, or a `machineState`
 * facet, which a twin sets on an escalation it parks for a person.
 */

import { getPool } from '../../lib/db';
import { machineRole, type MachineDef } from '../../lib/machines/line';
import type { MachineCounts, MachineIndex, MachineIndexRow } from '../../types/machines-view';
import { MACHINE_TAG, TAG_KEY, machineTags } from '../../lib/machines/tags';
import { ROW_TYPE } from './contracts';

export const MACHINE_SORT = { FLEET: 'fleet', SITE: 'site', LINE: 'line', PROCESS: 'process', STATE: 'state', ATTENTION: 'attention' } as const;
/** A named sort, or `tag:<key>`: grouped by that tag's value, such as `tag:cell`. */
export type MachineSort = typeof MACHINE_SORT[keyof typeof MACHINE_SORT] | `tag:${string}`;
const TAG_SORT_PREFIX = 'tag:';

/** Whether `sort` is one the index orders by: a named sort, or `tag:` and a tag name. */
export function isMachineSort(sort: string): sort is MachineSort {
  if (sort.startsWith(TAG_SORT_PREFIX)) return TAG_KEY.test(sort.slice(TAG_SORT_PREFIX.length));
  return (Object.values(MACHINE_SORT) as string[]).includes(sort);
}

export { MACHINE_TAG, TAG_KEY, machineTags } from '../../lib/machines/tags';

/** A tag name a filter refused. */
export class BadMachineTag extends Error {
  constructor(readonly key: string) {
    super(`tag "${key}" is not a tag name: letters, digits and underscores`);
    this.name = 'BadMachineTag';
  }
}

export interface MachineIndexQuery {
  /** Machines carrying every one of these tags: site, fleet, line, process, or any attribute. */
  tags?: Record<string, string>;
  site?: string;
  fleet?: string;
  /** The production line the machine names. */
  line?: string;
  process?: string;
  /** A twin state, or `none` for machines no twin watches. */
  state?: string;
  attention?: boolean;
  q?: string;
  sort?: MachineSort;
  limit?: number;
  offset?: number;
}

export const DEFAULT_MACHINE_PAGE = 100;
export const MAX_MACHINE_PAGE = 500;
export const NO_STATE = 'none';
/** The facet a twin sets on an escalation it parks for a person, naming its machine's state meanwhile. */
export const MACHINE_STATE_FACET = 'machineState';

const PEOPLE = [ROW_TYPE.HANDOFF_ERROR, ROW_TYPE.CONTRACT_VIOLATION, ROW_TYPE.MACHINE_REGISTRATION];

const MACHINES_CTE = `
  machines AS (
    SELECT l.site_id, l.line_id, (l.definition->>'stage')::int AS stage, m.value AS def, m.ordinality AS ord
    FROM lt_machine_lines l, jsonb_array_elements(l.definition->'machines') WITH ORDINALITY m
    WHERE l.enabled
  ),
  pending AS (
    SELECT metadata->>'siteId' AS site_id, COALESCE(metadata->>'fleetId', metadata->>'lineId') AS line_id,
      COALESCE(metadata->>'toMachine', metadata->>'machineId') AS machine_id, type, subtype, assigned_to, created_at, metadata
    FROM public.lt_escalations
    WHERE status = 'pending' AND metadata ? 'siteId' AND (metadata ? 'toMachine' OR metadata ? 'machineId')
  ),
  health AS (
    SELECT site_id, line_id, machine_id,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_OFFLINE}')::int AS offline,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_QUIET}')::int AS quiet,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.ALARM}')::int AS alarms,
      COUNT(*) FILTER (WHERE type IN (${PEOPLE.map((t) => `'${t}'`).join(', ')}) OR metadata ? '${MACHINE_STATE_FACET}')::int AS people,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.HANDOFF}' AND assigned_to IS NULL)::int AS waiting,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.HANDOFF}' AND assigned_to IS NOT NULL)::int AS working,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_COMMAND}')::int AS commands,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_WATCH}')::int AS watches,
      COUNT(*) FILTER (WHERE type = '${ROW_TYPE.MACHINE_HOLD}')::int AS holds,
      (ARRAY_AGG(metadata->>'reason' ORDER BY created_at DESC) FILTER (WHERE type = '${ROW_TYPE.MACHINE_HOLD}'))[1] AS held_for,
      (ARRAY_AGG(COALESCE(metadata->>'${MACHINE_STATE_FACET}', subtype) ORDER BY created_at DESC)
        FILTER (WHERE metadata ? '${MACHINE_STATE_FACET}' OR (type = '${ROW_TYPE.MACHINE_WATCH}' AND subtype IS NOT NULL)))[1] AS state,
      (ARRAY_AGG(metadata->>'orderRef' ORDER BY created_at DESC) FILTER (WHERE type = '${ROW_TYPE.HANDOFF}' AND assigned_to IS NOT NULL))[1] AS job
    FROM pending GROUP BY 1, 2, 3
  ),
  rows AS (
    SELECT m.site_id, m.line_id, m.stage, m.def, m.ord, h.state, h.job,
      COALESCE(h.offline, 0) AS offline, COALESCE(h.quiet, 0) AS quiet, COALESCE(h.alarms, 0) AS alarms,
      COALESCE(h.people, 0) AS people, COALESCE(h.waiting, 0) AS waiting, COALESCE(h.working, 0) AS working,
      COALESCE(h.commands, 0) AS commands, COALESCE(h.watches, 0) AS watches, COALESCE(h.holds, 0) AS holds, h.held_for,
      (COALESCE(h.offline, 0) + COALESCE(h.alarms, 0) + COALESCE(h.people, 0) + COALESCE(h.holds, 0)) > 0 AS attention,
      COALESCE((m.def->>'enabled')::boolean, true) AS enabled
    FROM machines m
    LEFT JOIN health h ON h.site_id = m.site_id AND h.line_id = m.line_id AND h.machine_id = m.def->>'machineId'
  )`;

// Within each group, machines that need attention come first.
const ORDER: Record<typeof MACHINE_SORT[keyof typeof MACHINE_SORT], string> = {
  fleet: "site_id, def->>'line' NULLS LAST, stage NULLS LAST, line_id, attention DESC, ord",
  site: 'site_id, attention DESC, line_id, ord',
  line: "def->>'line' NULLS LAST, attention DESC, site_id, line_id, ord",
  process: "def->>'process', attention DESC, site_id, line_id, ord",
  state: 'state NULLS LAST, attention DESC, site_id, line_id, ord',
  attention: 'attention DESC, (offline + alarms + people + holds) DESC, site_id, line_id, ord',
};

function likePattern(q: string): string {
  return `%${q.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Where each tag lives on a machine's row: its fleet's site and id, its line and process, else its attributes. */
const TAG_COLUMN: Record<string, string> = {
  [MACHINE_TAG.SITE]: 'site_id',
  [MACHINE_TAG.FLEET]: 'line_id',
  [MACHINE_TAG.LINE]: "def->>'line'",
  [MACHINE_TAG.PROCESS]: "def->>'process'",
};

/** The ORDER BY for a sort: a tag sort groups by the tag's value, machines needing attention first in each. */
function orderOf(sort: MachineSort | undefined): string {
  if (sort?.startsWith(TAG_SORT_PREFIX)) {
    const key = sort.slice(TAG_SORT_PREFIX.length);
    if (!TAG_KEY.test(key)) throw new BadMachineTag(key);
    const column = TAG_COLUMN[key] ?? `def->'attributes'->>'${key}'`;
    return `${column} NULLS LAST, attention DESC, site_id, line_id, ord`;
  }
  return ORDER[(sort ?? MACHINE_SORT.FLEET) as keyof typeof ORDER] ?? ORDER.fleet;
}

/** Every tag a query asks for, the named params folded in. */
function tagsOf(query: MachineIndexQuery): Record<string, string> {
  const named = { [MACHINE_TAG.SITE]: query.site, [MACHINE_TAG.FLEET]: query.fleet, [MACHINE_TAG.LINE]: query.line, [MACHINE_TAG.PROCESS]: query.process };
  const tags: Record<string, string> = { ...query.tags };
  for (const [key, value] of Object.entries(named)) if (value) tags[key] = value;
  return tags;
}

/** The WHERE clauses over `rows`; the counts leave out the state filter so every state keeps its count. */
function filtersOf(query: MachineIndexQuery, params: unknown[], withState: boolean): string[] {
  const clauses: string[] = [];
  const add = (clause: (i: number) => string, value: unknown) => clauses.push(clause(params.push(value)));
  for (const [key, value] of Object.entries(tagsOf(query))) {
    if (!TAG_KEY.test(key)) throw new BadMachineTag(key);
    const column = TAG_COLUMN[key];
    if (column) add((i) => `${column} = $${i}`, String(value));
    else add((i) => `def->'attributes'->>$${params.push(key)} = $${i}`, String(value));
  }
  if (query.attention !== undefined) add((i) => `attention = $${i}`, query.attention);
  if (query.q) add((i) => `(lower(def::text) LIKE $${i} OR lower(line_id) LIKE $${i} OR lower(site_id) LIKE $${i})`, likePattern(query.q));
  if (withState && query.state === NO_STATE) clauses.push('state IS NULL');
  else if (withState && query.state) add((i) => `state = $${i}`, query.state);
  return clauses;
}

const where = (clauses: string[]) => (clauses.length ? `WHERE ${clauses.join(' AND ')}` : '');


const ENABLED_MACHINES = `
  SELECT l.site_id, l.line_id, m AS def
  FROM lt_machine_lines l, jsonb_array_elements(l.definition->'machines') AS m
  WHERE l.enabled`;

/** Every tag the enabled fleets' machines carry, each with its values, sorted: what a filter can ask for. */
export async function listMachineTags(): Promise<Record<string, string[]>> {
  const { rows } = await getPool().query(ENABLED_MACHINES);
  const values = new Map<string, Set<string>>();
  const note = (key: string, value: string) => values.set(key, (values.get(key) ?? new Set()).add(value));
  for (const r of rows) {
    note(MACHINE_TAG.FLEET, r.line_id);
    for (const [key, value] of Object.entries(machineTags(r.site_id, r.def as MachineDef))) note(key, value);
  }
  return Object.fromEntries([...values.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, set]) => [key, [...set].sort()]));
}

const DECLARED_FACETS = `
  SELECT DISTINCT f AS key
  FROM lt_machine_lines l, jsonb_array_elements_text(CASE WHEN jsonb_typeof(l.definition->'facets') = 'array' THEN l.definition->'facets' ELSE '[]'::jsonb END) AS f
  WHERE l.enabled
  ORDER BY 1`;

/** The tags enabled fleets stamp on their machines' rows: what the Machines page can group by beyond its named sorts. */
export async function listDeclaredFacets(): Promise<string[]> {
  const { rows } = await getPool().query(DECLARED_FACETS);
  return rows.map((r: { key: string }) => r.key);
}

function toRow(r: any): MachineIndexRow {
  const def = r.def as MachineDef;
  return {
    siteId: r.site_id, fleetId: r.line_id, machineId: def.machineId, process: def.process, role: machineRole(def),
    address: def.address ?? null, description: def.description ?? '', enabled: r.enabled, attributes: def.attributes ?? {},
    line: def.line ?? null,
    tags: machineTags(r.site_id, def),
    state: r.state ?? null, job: r.job ?? null, definition: r.def,
    health: {
      offline: r.offline > 0, quiet: r.quiet > 0, alarms: r.alarms, people: r.people, waiting: r.waiting, working: r.working,
      commands: r.commands, watches: r.watches, holds: r.holds, heldFor: r.held_for ?? null, attention: r.attention,
    },
  };
}

export async function listMachines(query: MachineIndexQuery = {}): Promise<MachineIndex> {
  const limit = Math.min(Math.max(1, query.limit ?? DEFAULT_MACHINE_PAGE), MAX_MACHINE_PAGE);
  const offset = Math.max(0, query.offset ?? 0);
  const order = orderOf(query.sort);
  const params: unknown[] = [];
  const clauses = filtersOf(query, params, true);
  const countParams: unknown[] = [];
  const countClauses = filtersOf(query, countParams, false);
  const li = params.push(limit);
  const oi = params.push(offset);
  const page = `WITH ${MACHINES_CTE}
    SELECT *, COUNT(*) OVER()::int AS total FROM rows ${where(clauses)} ORDER BY ${order} LIMIT $${li} OFFSET $${oi}`;
  const counts = `WITH ${MACHINES_CTE}
    SELECT COALESCE(state, '${NO_STATE}') AS state, COUNT(*)::int AS n,
      COUNT(*) FILTER (WHERE offline > 0)::int AS offline, COUNT(*) FILTER (WHERE alarms > 0)::int AS alarms,
      COUNT(*) FILTER (WHERE attention)::int AS attention, COUNT(*) FILTER (WHERE NOT enabled)::int AS disabled
    FROM rows ${where(countClauses)} GROUP BY 1`;
  const [pageRows, countRows] = await Promise.all([getPool().query(page, params), getPool().query(counts, countParams)]);
  const tally: MachineCounts = { total: 0, states: {}, offline: 0, alarms: 0, attention: 0, disabled: 0 };
  for (const c of countRows.rows) {
    tally.total += c.n;
    tally.states[c.state] = c.n;
    tally.offline += c.offline;
    tally.alarms += c.alarms;
    tally.attention += c.attention;
    tally.disabled += c.disabled;
  }
  return { machines: pageRows.rows.map(toRow), total: pageRows.rows[0]?.total ?? 0, counts: tally, limit, offset };
}
