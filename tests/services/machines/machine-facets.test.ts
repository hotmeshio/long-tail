import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import * as escalationService from '../../../services/escalation';
import { ensureEscalationCompatView, ensureMachineFacetStamp } from '../../../services/escalation/client';
import { updateMachine } from '../../../services/machines/fleet-machines';
import { declareApiLine, deleteLine } from '../../../services/machines/registry';
import type { LineDef } from '../../../lib/machines/line';
import { fakeLineSurface } from '../../helpers/fake-line-surface';

// A fleet that names facets has every row for one of its machines carry them,
// from the registry: stamped as the row is written, kept current on its pending
// rows when the machine changes, and left as they were on closed rows.

const SITE = `mf-${Date.now().toString(36)}`;
const [press, cut] = DEMO_FLEET.machines;
const fleet = (lineId: string, patch: Partial<LineDef> = {}): LineDef => ({
  ...DEMO_FLEET, siteId: SITE, lineId, facets: ['line', 'cell', 'position'],
  machines: [{ ...press, line: 'line-01', attributes: { cell: 'print', position: 1, filament: 'PLA' } }, { ...cut, line: 'line-01' }],
  ...patch,
});
const row = (lineId: string, machineId: string, extra: Record<string, unknown> = {}) => escalationService.createEscalation({
  type: 'machine-watch', role: 'line-bond', envelope: '{}', description: 'watch', metadata: { siteId: SITE, fleetId: lineId, machineId, ...extra },
});
const metadataOf = async (id: string) => (await getPool().query('SELECT metadata FROM public.hmsh_escalations WHERE id = $1', [id])).rows[0].metadata;

describe('machine facets on rows', () => {
  const surface = fakeLineSurface();

  beforeAll(async () => {
    await migrate();
    await ensureEscalationCompatView();
  }, 30_000);

  afterAll(async () => {
    await getPool().query(`DELETE FROM public.hmsh_escalations WHERE metadata->>'siteId' = $1`, [SITE]);
    await getPool().query('DELETE FROM lt_machine_lines WHERE site_id = $1', [SITE]);
  });

  it('are stamped from the registry as a row is written, over what the writer passed', async () => {
    await declareApiLine(fleet('stamp'));
    const created = await row('stamp', 'press-01', { cell: 'stale', note: 'kept' });
    expect(await metadataOf(created.id)).toMatchObject({ line: 'line-01', cell: 'print', position: 1, note: 'kept' });
    expect((await metadataOf(created.id)).filament).toBeUndefined();
  });

  it('are stamped on a row written straight to the table, as every engine writes it', async () => {
    await declareApiLine(fleet('raw'));
    const { rows } = await getPool().query(`
      INSERT INTO public.hmsh_escalations (namespace, app_id, type, role, status, metadata)
      VALUES ('hmsh', 'hmsh', 'machine-watch', 'line-bond', 'pending', $1::jsonb) RETURNING metadata`,
    [JSON.stringify({ siteId: SITE, lineId: 'raw', machineId: 'press-01' })]);
    expect(rows[0].metadata).toMatchObject({ line: 'line-01', cell: 'print', position: 1 });
  });

  it('follow the machine onto its pending rows when it changes, and leave closed rows as they were', async () => {
    await declareApiLine(fleet('move'));
    const open = await row('move', 'press-01');
    const closed = await row('move', 'press-01');
    await getPool().query(`UPDATE public.hmsh_escalations SET status = 'resolved', resolved_at = NOW() WHERE id = $1`, [closed.id]);
    await updateMachine(surface, SITE, 'move', 'press-01', { line: 'line-02', attributes: { set: { cell: 'addon' }, remove: ['position'] } });
    const moved = await metadataOf(open.id);
    expect(moved).toMatchObject({ line: 'line-02', cell: 'addon' });
    expect(moved.position).toBeUndefined();
    expect(await metadataOf(closed.id)).toMatchObject({ line: 'line-01', cell: 'print', position: 1 });
  });

  it('touch no row of a fleet that names no facets, or of another machine', async () => {
    await declareApiLine(fleet('plain', { facets: undefined }));
    const plain = await row('plain', 'press-01');
    expect(await metadataOf(plain.id)).toEqual({ siteId: SITE, fleetId: 'plain', machineId: 'press-01' });
    await declareApiLine(fleet('other'));
    const other = await row('other', 'cut-01');
    await updateMachine(surface, SITE, 'other', 'press-01', { attributes: { set: { cell: 'addon' } } });
    expect((await metadataOf(other.id)).cell).toBeUndefined();
  });

  it('stop when the fleet is retired', async () => {
    await declareApiLine(fleet('gone'));
    await deleteLine(SITE, 'gone');
    const after = await row('gone', 'press-01');
    expect((await metadataOf(after.id)).line).toBeUndefined();
  });

  it('come back if the stamp is dropped from the table, and are not created twice', async () => {
    await getPool().query('DROP TRIGGER IF EXISTS lt_machine_facets_stamp ON public.hmsh_escalations');
    const client = await getPool().connect();
    try {
      await ensureMachineFacetStamp(client);
      await ensureMachineFacetStamp(client);
    } finally {
      client.release();
    }
    const { rows } = await getPool().query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'lt_machine_facets_stamp'`);
    expect(rows[0].n).toBe(1);
  });
});
