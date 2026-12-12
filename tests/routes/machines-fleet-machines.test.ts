import { describe, it, expect, afterAll } from 'vitest';

import { setupRouteTest, authHeaders } from './setup';
import { getPool } from '../../lib/db';
import { registerMachineSurface } from '../../modules/machines';
import { summarizeLine, type LineSurface } from '../../services/machines/surface';
import { syncDeclaredLines } from '../../services/machines/registry-sync';
import * as escalationService from '../../services/escalation';
import { DEMO_FLEET } from '../../examples/workflows/machine-line/fleet';
import type { LineDef } from '../../lib/machines/line';

const ctx = setupRouteTest(4674);

// One machine at a time: add, change, take out of service and remove a
// machine in a running fleet through the registry, without a restart.

const SITE = `fm-${Date.now().toString(36)}`;
const FLEET = 'cell';
const { lineId: _lineId, ...base } = DEMO_FLEET;
const fleet = { ...base, siteId: SITE, fleetId: FLEET };
const press = DEMO_FLEET.machines[0];
const declared: LineDef[] = [];

const surface: LineSurface = {
  describeLines: () => declared.length ? [summarizeLine(declared[declared.length - 1], {})] : [],
  describeLine: () => null, inspect: () => null, wire: () => null,
  findLine: (s, l) => declared.filter((d) => d.siteId === s && d.lineId === l).at(-1),
  commandOps: () => [], commandArgs: () => ({}),
  declare: async (line: LineDef) => { declared.push(line); return 'replaced'; },
  retire: async () => true,
};

const call = (method: string, path: string, token: string, body?: unknown) =>
  fetch(`${ctx.BASE}/machines/lines/${path}`, { method, headers: authHeaders(token), ...(body ? { body: JSON.stringify(body) } : {}) });
const machinePath = (machineId: string, site = SITE, fleetId = FLEET) => `${site}/${fleetId}/machines/${machineId}`;
const lastMachines = () => declared.at(-1)!.machines;

describe('machines in a running fleet', () => {
  afterAll(async () => {
    registerMachineSurface(null);
    await syncDeclaredLines([], false);
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
    await getPool().query("DELETE FROM public.hmsh_escalations WHERE metadata->>'siteId' = $1", [SITE]);
  });

  it('declares a fleet that names its fleetId', async () => {
    registerMachineSurface(surface);
    const made = await call('PUT', `${SITE}/${FLEET}`, ctx.builderToken, { definition: fleet });
    expect(made.status).toBe(200);
    expect((await made.json()).line).toMatchObject({ siteId: SITE, lineId: FLEET, version: 1 });
  });

  it('adds a machine with attributes, one version later, and runs the fleet on it', async () => {
    const machine = { ...press, machineId: 'press-09', address: 'PRS-009', attributes: { model: 'bond-x', bay: 3, heated: true } };
    const res = await call('PUT', machinePath('press-09'), ctx.builderToken, { machine });
    expect(res.status).toBe(200);
    expect((await res.json()).line.version).toBe(2);
    expect(lastMachines().find((m) => m.machineId === 'press-09')).toMatchObject({ attributes: { model: 'bond-x', bay: 3, heated: true } });
  });

  it('changes a machine in place and takes it out of service', async () => {
    const res = await call('PUT', machinePath('press-09'), ctx.builderToken, { machine: { ...press, machineId: 'press-09', enabled: false }, version: 2 });
    expect(res.status).toBe(200);
    expect(lastMachines().filter((m) => m.machineId === 'press-09')).toEqual([expect.objectContaining({ enabled: false })]);
  });

  it('refuses a stale version, a body for another machine, bad attributes, a member, and an unknown fleet', async () => {
    const machine = { ...press, machineId: 'press-09' };
    expect((await call('PUT', machinePath('press-09'), ctx.builderToken, { machine, version: 1 })).status).toBe(409);
    expect((await call('PUT', machinePath('press-10'), ctx.builderToken, { machine })).status).toBe(400);
    const bad = await call('PUT', machinePath('press-09'), ctx.builderToken, { machine: { ...machine, attributes: { nested: { no: 1 } } } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/attributes/);
    expect((await call('PUT', machinePath('press-09'), ctx.memberToken, { machine })).status).toBe(403);
    expect((await call('PUT', machinePath('press-09', SITE, 'nowhere'), ctx.builderToken, { machine })).status).toBe(404);
  });

  it('removes a machine only when it holds no open escalation, and never the last one', async () => {
    const held = await escalationService.createEscalation({
      type: 'handoff', role: 'line-bond', envelope: '{}', description: 'held',
      metadata: { siteId: SITE, fleetId: FLEET, toMachine: 'press-09', jobId: 'J1', units: [{ unitId: 'U1' }] },
    });
    const refused = await call('DELETE', machinePath('press-09'), ctx.builderToken);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatch(/holds 1 open escalation/);
    await getPool().query('DELETE FROM public.hmsh_escalations WHERE id = $1', [held.id]);

    expect((await call('DELETE', machinePath('press-09'), ctx.builderToken)).status).toBe(204);
    expect(lastMachines().map((m) => m.machineId)).not.toContain('press-09');
    expect((await call('DELETE', machinePath('press-09'), ctx.builderToken)).status).toBe(404);
  });

  it('refuses removing the last machine', async () => {
    const one = { ...fleet, fleetId: 'solo', machines: [press] };
    expect((await call('PUT', `${SITE}/solo`, ctx.builderToken, { definition: one })).status).toBe(200);
    const res = await call('DELETE', machinePath(press.machineId, SITE, 'solo'), ctx.builderToken);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/last machine/);
  });

  it('reads a machine\'s history across every facet that names it, newest first, paged', async () => {
    const make = (description: string, metadata: Record<string, unknown>, type = 'history-case') => escalationService.createEscalation({
      type, role: 'line-bond', envelope: '{}', description, metadata: { siteId: SITE, ...metadata },
    });
    await make('into', { lineId: FLEET, toMachine: 'press-01' });
    await make('out of', { fleetId: FLEET, fromMachine: 'press-01' });
    await make('asked', { lineId: FLEET, machineId: 'press-01' });
    await make('watched', { fleetId: FLEET, machineId: 'press-01' }, 'machine-watch');
    await make('another machine', { fleetId: FLEET, machineId: 'cut-01' });
    await make('another fleet', { fleetId: 'solo', machineId: 'press-01' });

    const read = async (query = '') => (await call('GET', `${machinePath('press-01')}/history${query}`, ctx.builderToken)).json();
    const all = await read();
    expect(all.total).toBe(4);
    expect(all.escalations.map((e: any) => e.description)).toEqual(['watched', 'asked', 'out of', 'into']);
    const page = await read('?limit=2&offset=2');
    expect(page.escalations.map((e: any) => e.description)).toEqual(['out of', 'into']);
    expect((await call('GET', `${machinePath('press-01')}/history`, ctx.memberToken)).status).toBe(403);
    expect((await read('?status=resolved')).total).toBe(0);
    expect((await read('?status=pending')).total).toBe(4);
    expect((await read('?type=machine-watch')).escalations.map((e: any) => e.description)).toEqual(['watched']);
  });

  it('lists machines across fleets for the ops tier', async () => {
    const res = await call('GET', '', ctx.builderToken);
    expect(res.status).toBe(200);
    const index = await (await fetch(`${ctx.BASE}/machines/machines?site=${SITE}`, { headers: authHeaders(ctx.builderToken) })).json();
    expect(index.machines.length).toBeGreaterThan(0);
    expect(index.counts.total).toBe(index.total);
    expect((await fetch(`${ctx.BASE}/machines/machines`, { headers: authHeaders(ctx.memberToken) })).status).toBe(403);
    expect((await fetch(`${ctx.BASE}/machines/machines?sort=nope`, { headers: authHeaders(ctx.builderToken) })).status).toBe(400);
  });

  it('filters machines by tags, refuses a malformed or unnamed tag, and lists every tag', async () => {
    const get = (query: string) => fetch(`${ctx.BASE}/machines/machines${query}`, { headers: authHeaders(ctx.builderToken) });
    const bySite = await (await get(`?tags=${encodeURIComponent(JSON.stringify({ site: SITE }))}`)).json();
    expect(bySite.machines.length).toBeGreaterThan(0);
    expect(bySite.machines.every((m: any) => m.tags.site === SITE)).toBe(true);
    expect((await get('?tags=[1]')).status).toBe(400);
    expect((await get(`?tags=${encodeURIComponent(JSON.stringify({ 'a b': 'x' }))}`)).status).toBe(400);
    const { tags } = await (await get('/tags')).json();
    expect(tags.site).toContain(SITE);
  });

  it('refuses a change to a fleet that code declares and owns', async () => {
    await syncDeclaredLines([{ ...DEMO_FLEET, siteId: SITE, lineId: 'coded' }], true);
    const res = await call('PUT', machinePath('press-11', SITE, 'coded'), ctx.builderToken, { machine: { ...press, machineId: 'press-11' } });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/owned by it/);
    await syncDeclaredLines([], false);
  });

  it('lets machines join a fleet code seeds and the registry owns, under configSource code', async () => {
    await syncDeclaredLines([{ ...DEMO_FLEET, siteId: SITE, lineId: 'seeded' }], true, { [`${SITE}/seeded`]: false });
    const res = await call('PUT', machinePath('press-12', SITE, 'seeded'), ctx.builderToken, { machine: { ...press, machineId: 'press-12' } });
    expect(res.status).toBe(200);
    expect((await res.json()).line.machines.map((m: { machineId: string }) => m.machineId)).toContain('press-12');
    await syncDeclaredLines([], false);
  });
});
