import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client as Postgres } from 'pg';
import { Durable } from '@hotmeshio/hotmesh';

import { postgres_options } from '../../setup';
import { connectTelemetry, disconnectTelemetry } from '../../setup/telemetry';
import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import * as escalationService from '../../../services/escalation';

const { Connection } = Durable;
const MARK = `need-${Date.now()}`;
const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';

describe('claimAssertedById against real rows', () => {
  const ids: string[] = [];
  const make = async (role = 'print-need') => {
    const row = await escalationService.createEscalation({
      type: 'need', subtype: 'print', role, priority: 2, metadata: { mark: MARK, part: 'p-1' },
    } as any);
    ids.push(row.id);
    return row.id as string;
  };
  const lapse = (id: string) => getPool().query(
    `UPDATE public.hmsh_escalations SET assigned_until = NOW() - INTERVAL '1 minute', claim_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id],
  );

  beforeAll(async () => {
    await connectTelemetry();
    await Connection.connect({ class: Postgres, options: postgres_options });
    await migrate();
  }, 30_000);

  afterAll(async () => {
    await getPool().query('DELETE FROM lt_escalations WHERE id = ANY($1::uuid[])', [ids]);
    await Durable.shutdown();
    await disconnectTelemetry();
  }, 10_000);

  it('claims the row for the assignee and merges the metadata in the same write', async () => {
    const id = await make();
    const result = await escalationService.claimAssertedById(id, USER_A, 5, { printer: 'P-7' }, ['print-need']);
    expect(result).toMatchObject({ escalation: { id, assigned_to: USER_A, status: 'pending' }, isExtension: false });
    expect(result!.escalation.metadata).toMatchObject({ mark: MARK, part: 'p-1', printer: 'P-7' });
    const until = new Date(result!.escalation.assigned_until as any).getTime();
    expect(until - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(until - Date.now()).toBeLessThan(6 * 60_000);
  });

  it('leaves the metadata as it was when none is given', async () => {
    const id = await make();
    const result = await escalationService.claimAssertedById(id, USER_A);
    expect(result!.escalation.metadata).toEqual({ mark: MARK, part: 'p-1' });
  });

  it('extends a live hold for the same assignee and refuses another', async () => {
    const id = await make();
    await escalationService.claimAssertedById(id, USER_A, 5);
    expect((await escalationService.claimAssertedById(id, USER_A, 5))?.isExtension).toBe(true);
    expect(await escalationService.claimAssertedById(id, USER_B, 5, { printer: 'P-9' })).toBeNull();
    const row = await escalationService.getEscalation(id);
    expect(row!.assigned_to).toBe(USER_A);
    expect(row!.metadata).not.toHaveProperty('printer');
  });

  it('claims a lapsed hold as a new claim, for the same assignee or another', async () => {
    const same = await make();
    await escalationService.claimAssertedById(same, USER_A, 5);
    await lapse(same);
    expect((await escalationService.claimAssertedById(same, USER_A, 5))?.isExtension).toBe(false);

    const other = await make();
    await escalationService.claimAssertedById(other, USER_A, 5);
    await lapse(other);
    expect(await escalationService.claimAssertedById(other, USER_B, 5)).toMatchObject({
      escalation: { assigned_to: USER_B }, isExtension: false,
    });
  });

  it('lets exactly one of many concurrent assignees win', async () => {
    const id = await make();
    const users = Array.from({ length: 12 }, (_, n) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`);
    const results = await Promise.all(users.map((u) => escalationService.claimAssertedById(id, u, 5, { winner: u })));
    const winners = results.filter(Boolean);
    expect(winners).toHaveLength(1);
    const row = await escalationService.getEscalation(id);
    expect(row!.assigned_to).toBe(winners[0]!.escalation.assigned_to);
    expect(row!.metadata!.winner).toBe(row!.assigned_to);
  });

  it('refuses a row outside the allowed roles', async () => {
    const id = await make('audit-need');
    expect(await escalationService.claimAssertedById(id, USER_A, 5, undefined, ['print-need'])).toBeNull();
    expect(await escalationService.claimAssertedById(id, USER_A, 5, undefined, [])).toBeNull();
    expect((await escalationService.getEscalation(id))!.assigned_to).toBeNull();
    expect(await escalationService.claimAssertedById(id, USER_A, 5, undefined, null)).not.toBeNull();
  });

  it('refuses a row that left pending, and a non-uuid id', async () => {
    const id = await make();
    await escalationService.cancelEscalation(id);
    expect(await escalationService.claimAssertedById(id, USER_A)).toBeNull();
    expect(await escalationService.claimAssertedById('not-a-uuid', USER_A)).toBeNull();
    expect(await escalationService.claimAssertedById('55555555-5555-4555-8555-555555555555', USER_A)).toBeNull();
  });
});
