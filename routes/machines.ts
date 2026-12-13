import { Router } from '../lib/http';

import * as escalationsApi from '../api/escalations';
import { requireAdmin, requireRoleManager } from '../modules/auth';
import { getMachineSurface } from '../modules/machines';
import { commandRow, commandTarget } from '../services/machines/commands';
import { argsRefusal } from '../services/machines/command-args';
import { LineVersionConflict, getLineWithHealth, listLines, listSites, type LineListQuery } from '../services/machines/registry';
import { declareLine, retireLine } from '../services/machines/registry-sync';
import { FleetOwnedByCode, MachineHoldsWork, NoSuchFleet, putMachine, removeMachine } from '../services/machines/fleet-machines';
import { machineHistory } from '../services/machines/history';
import { BadMachineTag, MACHINE_SORT, isMachineSort, listDeclaredFacets, listMachineTags, listMachines, type MachineSort } from '../services/machines/machine-index';
import { emptyLineHealth, governorsByFleet, lineSummaryOf, toLineIndexRow, wirePayloadOf } from '../services/machines/line-index';
import { isTopicLevel } from '../lib/machines/protocol/topics';
import { fleetLine } from '../lib/machines/line-roles';
import { viewerFor } from '../lib/events/browser-view';
import { isWireDirection, isWireKind } from '../services/machines/gateway/wire-window';
import type { LineIndex, LineViewResponse, LineWireResponse, WireEvent, WireWindowQuery } from '../types/machines-view';

const router = Router();

/**
 * The machine surface for the dashboard's Lines view. Reads and the dry run
 * take the ops tier (superadmin, admin type, or engineer); declaring and
 * retiring a line takes an administrator. A command is a row parked on the
 * machine's role as the caller, so that role's write access decides, exactly
 * as it does for any row created through the API.
 */

const NO_LINES = 'no machine lines are declared';
const NOT_LEADING = 'this replica is not leading the line';

function lineOf(req: { params: Record<string, string | string[]> }) {
  const surface = getMachineSurface();
  const siteId = String(req.params.siteId);
  const lineId = String(req.params.lineId);
  const line = surface?.findLine(siteId, lineId);
  return { surface, siteId, lineId, line };
}

const SORTS = new Set(['attention', 'site', 'updated']);
/** The longest search a person types; anything past it is cut, never an error. */
const QUERY_MAX_CHARS = 200;

/** `tags` as a JSON object of tag names to text values; undefined when absent, null when malformed. */
function queryTags(v: unknown): Record<string, string> | undefined | null {
  if (v === undefined || v === '') return undefined;
  try {
    const parsed = JSON.parse(String(v));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Object.values(parsed).every((value) => ['string', 'number', 'boolean'].includes(typeof value))) return null;
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)]));
  } catch {
    return null;
  }
}

function queryString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, QUERY_MAX_CHARS) : undefined;
}

/** The line a path names, when both tokens could name a line at all. */
function pathLine(req: { params: Record<string, string | string[]> }): { siteId: string; lineId: string } | null {
  const siteId = req.params.siteId;
  const lineId = req.params.lineId;
  return isTopicLevel(siteId) && isTopicLevel(lineId) ? { siteId, lineId } : null;
}

function queryBoolean(v: unknown): boolean | undefined {
  return v === 'true' ? true : v === 'false' ? false : undefined;
}

function queryInt(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}


router.get('/lines', requireRoleManager, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const sort = queryString(req.query.sort);
  if (sort && !SORTS.has(sort)) {
    res.status(400).json({ error: `sort must be one of ${[...SORTS].join(', ')}` });
    return;
  }
  const query: LineListQuery = {
    q: queryString(req.query.q), site: queryString(req.query.site), line: queryString(req.query.fleet), attention: queryBoolean(req.query.attention),
    machineLine: queryString(req.query.machineLine),
    sort: sort as LineListQuery['sort'], limit: queryInt(req.query.limit), offset: queryInt(req.query.offset),
  };
  // One fleet asked for by id needs no site summaries: each costs a pass over the pending rows.
  const [page, sites, governors] = await Promise.all([listLines(query), query.line ? Promise.resolve([]) : listSites(), governorsByFleet()]);
  const body: LineIndex = {
    lines: page.lines.map((record) => toLineIndexRow(surface, record, governors.get(`${record.siteId}/${record.lineId}`))),
    total: page.total, sites, limit: page.limit, offset: page.offset,
  };
  res.status(200).json(body);
});


router.get('/machines', requireRoleManager, async (req, res) => {
  if (!getMachineSurface()) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const sort = queryString(req.query.sort);
  if (sort && !isMachineSort(sort)) {
    res.status(400).json({ error: `sort must be one of ${Object.values(MACHINE_SORT).join(', ')}, or tag:<name>` });
    return;
  }
  const tags = queryTags(req.query.tags);
  if (tags === null) {
    res.status(400).json({ error: 'tags must be a JSON object of tag names to text values' });
    return;
  }
  try {
    res.status(200).json(await listMachines({
      tags,
      site: queryString(req.query.site), fleet: queryString(req.query.fleet), line: queryString(req.query.line), process: queryString(req.query.process),
      state: queryString(req.query.state), attention: queryBoolean(req.query.attention), q: queryString(req.query.q),
      sort: sort as MachineSort | undefined, limit: queryInt(req.query.limit), offset: queryInt(req.query.offset),
    }));
  } catch (err) {
    if (!(err instanceof BadMachineTag)) throw err;
    res.status(400).json({ error: err.message });
  }
});

/** Every tag the machines carry, each with its values: what the Machines page's tag filter suggests. */
router.get('/machines/tags', requireRoleManager, async (_req, res) => {
  if (!getMachineSurface()) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const [tags, facets] = await Promise.all([listMachineTags(), listDeclaredFacets()]);
  res.status(200).json({ tags, facets });
});

router.put('/lines/:siteId/:lineId', requireAdmin, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const named = pathLine(req);
  if (!named) {
    res.status(400).json({ error: 'siteId and lineId must be topic levels' });
    return;
  }
  const { siteId, lineId } = named;
  const given = req.body?.definition;
  if (!given || typeof given !== 'object' || Array.isArray(given)) {
    res.status(400).json({ error: 'definition is required' });
    return;
  }
  const definition = fleetLine(given);
  if (definition.siteId !== siteId || definition.lineId !== lineId) {
    res.status(400).json({ error: `definition must be for ${siteId}/${lineId}` });
    return;
  }
  const version = req.body?.version;
  if (version !== undefined && !(Number.isInteger(version) && version >= 1)) {
    res.status(400).json({ error: 'version must be a whole number of at least 1' });
    return;
  }
  try {
    const record = await declareLine(surface, definition, version);
    const stored = (await getLineWithHealth(siteId, lineId)) ?? { ...record, health: emptyLineHealth(record.definition.machines.length) };
    res.status(200).json({ line: toLineIndexRow(surface, stored) });
  } catch (err) {
    if (err instanceof LineVersionConflict) {
      res.status(409).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.delete('/lines/:siteId/:lineId', requireAdmin, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const named = pathLine(req);
  if (!named) {
    res.status(404).json({ error: 'no such line' });
    return;
  }
  const { siteId, lineId } = named;
  const record = await retireLine(surface, siteId, lineId);
  if (!record) {
    res.status(404).json({ error: `no line ${siteId}/${lineId}` });
    return;
  }
  res.status(204).end();
});

/** The registry's answer to a refused machine change, as a status and a message. */
function machineChangeFailure(res: { status(code: number): { json(body: unknown): void } }, err: unknown): void {
  if (err instanceof NoSuchFleet) return res.status(404).json({ error: err.message });
  if (err instanceof LineVersionConflict || err instanceof FleetOwnedByCode || err instanceof MachineHoldsWork) return res.status(409).json({ error: err.message });
  res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
}

function versionOf(v: unknown): number | undefined | null {
  if (v === undefined) return undefined;
  return Number.isInteger(v) && (v as number) >= 1 ? (v as number) : null;
}

router.put('/lines/:siteId/:lineId/machines/:machineId', requireAdmin, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const named = pathLine(req);
  const machineId = String(req.params.machineId);
  if (!named || !isTopicLevel(machineId)) {
    res.status(400).json({ error: 'siteId, lineId and machineId must be topic levels' });
    return;
  }
  const machine = req.body?.machine;
  if (!machine || typeof machine !== 'object' || Array.isArray(machine) || machine.machineId !== machineId) {
    res.status(400).json({ error: `machine is required, with machineId ${machineId}` });
    return;
  }
  const version = versionOf(req.body?.version);
  if (version === null) {
    res.status(400).json({ error: 'version must be a whole number of at least 1' });
    return;
  }
  try {
    const record = await putMachine(surface, named.siteId, named.lineId, machine, version);
    const stored = (await getLineWithHealth(named.siteId, named.lineId)) ?? { ...record, health: emptyLineHealth(record.definition.machines.length) };
    res.status(200).json({ line: toLineIndexRow(surface, stored) });
  } catch (err) {
    machineChangeFailure(res, err);
  }
});

router.delete('/lines/:siteId/:lineId/machines/:machineId', requireAdmin, async (req, res) => {
  const surface = getMachineSurface();
  if (!surface) {
    res.status(404).json({ error: NO_LINES });
    return;
  }
  const named = pathLine(req);
  const machineId = String(req.params.machineId);
  if (!named || !isTopicLevel(machineId)) {
    res.status(404).json({ error: 'no such machine' });
    return;
  }
  try {
    const record = await removeMachine(surface, named.siteId, named.lineId, machineId);
    if (!record) {
      res.status(404).json({ error: `no machine ${machineId} in ${named.siteId}/${named.lineId}` });
      return;
    }
    res.status(204).end();
  } catch (err) {
    machineChangeFailure(res, err);
  }
});

router.get('/lines/:siteId/:lineId/machines/:machineId/history', requireRoleManager, async (req, res) => {
  const named = pathLine(req);
  const machineId = String(req.params.machineId);
  if (!named || !isTopicLevel(machineId)) {
    res.status(404).json({ error: 'no such machine' });
    return;
  }
  const page = await machineHistory(req.auth!.userId, {
    siteId: named.siteId, fleetId: named.lineId, machineId, status: queryString(req.query.status),
    type: queryString(req.query.type), limit: queryInt(req.query.limit), offset: queryInt(req.query.offset),
  });
  res.status(200).json(page);
});

router.get('/lines/:siteId/:lineId', requireRoleManager, (req, res) => {
  const { surface, siteId, lineId, line } = lineOf(req);
  if (!surface || !line) {
    res.status(404).json({ error: surface ? `no line ${siteId}/${lineId}` : NO_LINES });
    return;
  }
  const body: LineViewResponse = {
    ...(surface.describeLine(siteId, lineId) ?? { siteId, lineId, leading: false }),
    summary: lineSummaryOf(surface, siteId, lineId, line),
  };
  res.status(200).json(body);
});

/** The event as this viewer reads it: builders see the payload, everyone else the record without it. */
function wireForViewer(event: WireEvent, builder: boolean): WireEvent {
  if (builder) return event;
  const { payload: _payload, ...rest } = event;
  return rest;
}

router.get('/lines/:siteId/:lineId/wire', requireRoleManager, async (req, res) => {
  const { surface, siteId, lineId, line } = lineOf(req);
  if (!surface || !line) {
    res.status(404).json({ error: surface ? `no line ${siteId}/${lineId}` : NO_LINES });
    return;
  }
  const { direction, kind } = req.query;
  if (direction !== undefined && !isWireDirection(direction)) {
    res.status(400).json({ error: 'direction must be in or out' });
    return;
  }
  if (kind !== undefined && !isWireKind(kind)) {
    res.status(400).json({ error: 'kind is not a wire kind' });
    return;
  }
  const query: WireWindowQuery = {
    limit: queryInt(req.query.limit), machine: queryString(req.query.machine), since: queryString(req.query.since),
    ...(direction !== undefined ? { direction } : {}), ...(kind !== undefined ? { kind } : {}),
  };
  const events = surface.wire(siteId, lineId, query);
  const viewer = await viewerFor(req.auth?.userId);
  const body: LineWireResponse = { siteId, lineId, leading: events !== null, events: (events ?? []).map((e) => wireForViewer(e, viewer.builder)) };
  res.status(200).json(body);
});

router.post('/lines/:siteId/:lineId/inspect', requireRoleManager, (req, res) => {
  const { surface, siteId, lineId, line } = lineOf(req);
  if (!surface || !line) {
    res.status(404).json({ error: surface ? `no line ${siteId}/${lineId}` : NO_LINES });
    return;
  }
  const topic = req.body?.topic;
  if (typeof topic !== 'string' || !topic) {
    res.status(400).json({ error: 'topic is required' });
    return;
  }
  const result = surface.inspect(siteId, lineId, { topic, payload: wirePayloadOf(req.body?.payload), retained: req.body?.retained === true });
  if (!result) {
    res.status(409).json({ error: NOT_LEADING });
    return;
  }
  res.status(200).json(result);
});

router.post('/lines/:siteId/:lineId/machines/:machineId/commands', async (req, res) => {
  const { surface, siteId, lineId, line } = lineOf(req);
  if (!surface || !line) {
    res.status(404).json({ error: surface ? `no line ${siteId}/${lineId}` : NO_LINES });
    return;
  }
  const machineId = String(req.params.machineId);
  if (!line.machines.some((m) => m.machineId === machineId)) {
    res.status(404).json({ error: `no machine ${machineId} on ${siteId}/${lineId}` });
    return;
  }
  const op = req.body?.op;
  const ops = surface.commandOps(siteId, lineId);
  if (typeof op !== 'string' || !ops.includes(op)) {
    res.status(400).json({ error: `op must be one of ${ops.join(', ')}` });
    return;
  }
  const args = req.body?.args;
  if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) {
    res.status(400).json({ error: 'args must be an object' });
    return;
  }
  const refusal = argsRefusal(op, surface.commandArgs(siteId, lineId)[op], args ?? {});
  if (refusal) {
    res.status(422).json({ error: refusal });
    return;
  }
  const result = await escalationsApi.createEscalation(commandRow(commandTarget(line, machineId), op, args ?? {}), req.auth!);
  if (result.status !== 201) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json({ rowId: result.data.id });
});

export default router;
