import { describe, it, expect, afterAll } from 'vitest';

import { setupRouteTest, authHeaders } from './setup';
import { getPool } from '../../lib/db';
import { registerMachineSurface } from '../../modules/machines';
import { declareApiLine } from '../../services/machines/registry';
import { DEMO_FLEET } from '../../examples/workflows/machine-line/fleet';
import { fakeLineSurface } from '../helpers/fake-line-surface';

const ctx = setupRouteTest(4675);

// One machine's facts over HTTP: read it, and change its line, description or
// attributes in place, each refusal with its own status.

const SITE = `mfr-${Date.now().toString(36)}`;
const [press, cut] = DEMO_FLEET.machines;
const path = (machineId: string, fleetId = 'cell') => `${ctx.BASE}/machines/lines/${SITE}/${fleetId}/machines/${machineId}`;
const patch = (token: string, machineId: string, body: unknown, fleetId?: string) =>
  fetch(path(machineId, fleetId), { method: 'PATCH', headers: authHeaders(token), body: JSON.stringify(body) });

describe('a machine\'s facts over HTTP', () => {
  afterAll(async () => {
    registerMachineSurface(null);
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('reads the machine with its tags and the fleet version', async () => {
    registerMachineSurface(fakeLineSurface());
    await declareApiLine({
      ...DEMO_FLEET, siteId: SITE, lineId: 'cell', unique: [['line', 'position']],
      machines: [{ ...press, line: 'line-01', attributes: { position: 1 } }, { ...cut, line: 'line-01', attributes: { position: 2 } }],
    });
    const res = await fetch(path('press-01'), { headers: authHeaders(ctx.builderToken) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ fleetId: 'cell', version: 1, tags: { line: 'line-01', position: '1' } });
    expect((await fetch(path('nope'), { headers: authHeaders(ctx.builderToken) })).status).toBe(404);
  });

  it('changes the machine and answers with it, the new version and whether it changed', async () => {
    const res = await patch(ctx.builderToken, 'press-01', { change: { line: 'line-02', attributes: { set: { cell: 'addon' } } } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ machine: { line: 'line-02', attributes: { position: 1, cell: 'addon' } }, version: 2, changed: true });
    const again = await patch(ctx.builderToken, 'press-01', { change: { line: 'line-02' } });
    expect(await again.json()).toMatchObject({ version: 2, changed: false });
  });

  it('answers 404, 400, 409 and 422 for a missing machine, a bad change, a stale version and a broken rule', async () => {
    expect((await patch(ctx.builderToken, 'nope', { change: { line: 'x' } })).status).toBe(404);
    expect((await patch(ctx.builderToken, 'press-01', { change: { address: 'x' } })).status).toBe(400);
    expect((await patch(ctx.builderToken, 'press-01', { change: { description: 'x' }, version: 1 })).status).toBe(409);
    const taken = await patch(ctx.builderToken, 'cut-01', { change: { line: 'line-02', attributes: { set: { position: 1 } } } });
    expect(taken.status).toBe(422);
    expect((await taken.json()).error).toMatch(/share line=line-02, position=1/);
  });

  it('is changed only by an administrator', async () => {
    expect((await patch(ctx.memberToken, 'press-01', { change: { description: 'x' } })).status).toBe(403);
  });
});
