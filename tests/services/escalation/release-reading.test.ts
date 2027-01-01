import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client as Postgres } from 'pg';
import { Durable } from '@hotmeshio/hotmesh';

import { postgres_options } from '../../setup';
import { connectTelemetry, disconnectTelemetry } from '../../setup/telemetry';
import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import * as escalationService from '../../../services/escalation';

const { Connection } = Durable;
const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';
const READING = { payload: { decision: 'approve' }, evidence: [{ page: 2, quote: 'signed' }], note: 'unsure of date' };

// The release with a reading gives back only the live assignee's claim and
// keeps the reading on the row, in one statement.
describe('releaseWithReading against real rows', () => {
  const ids: string[] = [];
  let row: string;

  beforeAll(async () => {
    await connectTelemetry();
    await Connection.connect({ class: Postgres, options: postgres_options });
    await migrate();
    const created = await escalationService.createEscalation({
      type: 'review', subtype: 'doc', role: 'reviewing', priority: 2, metadata: { orderId: `R-${Date.now()}` },
    } as any);
    row = created.id;
    ids.push(row);
    await escalationService.claimEscalation(row, USER_A, 30);
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_escalations WHERE id = ANY($1::uuid[])', [ids]);
    await Durable.shutdown();
    await disconnectTelemetry();
  }, 10_000);

  it('refuses someone who does not hold the claim, and writes nothing', async () => {
    expect(await escalationService.releaseWithReading(row, USER_B, READING)).toBeNull();
    const unchanged = await escalationService.getEscalation(row);
    expect(unchanged!.assigned_to).toBe(USER_A);
    expect((unchanged!.metadata as any).reading).toBeUndefined();
  });

  it('releases the holder\'s claim and keeps the reading beside the row\'s facets', async () => {
    const released = await escalationService.releaseWithReading(row, USER_A, READING);
    expect(released!.assigned_to).toBeNull();
    expect(released!.status).toBe('pending');
    expect(released!.metadata).toMatchObject({ orderId: expect.any(String), reading: { ...READING, by: USER_A } });
    expect(typeof (released!.metadata as any).reading.at).toBe('string');
  });

  it('refuses a row no one holds, and a non-uuid id', async () => {
    expect(await escalationService.releaseWithReading(row, USER_A, READING)).toBeNull();
    expect(await escalationService.releaseWithReading('not-a-uuid', USER_A, READING)).toBeNull();
  });
});
