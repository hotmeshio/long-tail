import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Client as Postgres } from 'pg';
import { Durable } from '@hotmeshio/hotmesh';

import { postgres_options } from '../../setup';
import { migrate } from '../../../lib/db/migrate';
import { getPool } from '../../../lib/db';
import { eventRegistry } from '../../../lib/events';
import { InMemoryEventAdapter } from '../../../lib/events/memory';
import { openWait } from '../../../services/durable-provider';

const { Connection } = Durable;
const PROVIDER = 'waits-handoff-test';
const CREATOR = '00000000-0000-4000-8000-0000000000aa';
const WALKER = '00000000-0000-4000-8000-0000000000bb';
const PARENT = '00000000-0000-4000-8000-0000000000cc';

const waitInput = (workflowId: string, assigned: boolean) => ({
  workflowId,
  runScope: '',
  workflowType: 'manualOrder',
  waitKey: 'walk',
  role: 'batch-harvesting',
  type: 'rollup',
  ...(assigned ? { assignee: WALKER, durationMinutes: 30, parentId: PARENT } : {}),
});

/** The provider-wait path of a born-assigned hand-off: the event the dashboard follows to the new row. */
describe('durable provider waits, born assigned', () => {
  const runId = `wh-${Date.now()}`;
  let adapter: InMemoryEventAdapter;

  beforeAll(async () => {
    await Connection.connect({ class: Postgres, options: postgres_options });
    await migrate();
  }, 30_000);

  beforeEach(async () => {
    adapter = new InMemoryEventAdapter();
    (eventRegistry as any).adapters = [];
    eventRegistry.register(adapter);
    await eventRegistry.connect();
  });

  afterAll(async () => {
    await eventRegistry.disconnect();
    (eventRegistry as any).adapters = [];
    const pool = getPool();
    await pool.query(`DELETE FROM public.hmsh_escalations WHERE id IN (SELECT escalation_id FROM lt_durable_waits WHERE provider = $1)`, [PROVIDER]);
    await pool.query('DELETE FROM lt_durable_waits WHERE provider = $1', [PROVIDER]);
    await Durable.shutdown();
  });

  const eventsOf = (id: string) => adapter.events.filter((event) => event.escalationId === id);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  it('announces a row opened already assigned as a hand-off to its assignee, under its parent', async () => {
    const { escalation } = await openWait(PROVIDER, waitInput(`${runId}-a`, true), CREATOR);
    await settle();
    const claimed = eventsOf(escalation.id).find((event) => event.type.endsWith('.claimed'));
    expect(claimed).toMatchObject({
      type: `system.escalation.batch-harvesting.${escalation.id}.claimed`,
      status: 'claimed',
      assignedAtCreation: true,
      data: { assigned_to: WALKER, parent_id: PARENT },
    });
    expect(eventsOf(escalation.id).map((event) => event.status)).toEqual(['pending', 'claimed']);
  });

  it('announces only the creation of a row opened unassigned', async () => {
    const { escalation } = await openWait(PROVIDER, waitInput(`${runId}-b`, false), CREATOR);
    await settle();
    expect(eventsOf(escalation.id).map((event) => event.status)).toEqual(['pending']);
  });

  it('announces nothing again when the same wait is opened again', async () => {
    const first = await openWait(PROVIDER, waitInput(`${runId}-c`, true), CREATOR);
    await openWait(PROVIDER, waitInput(`${runId}-c`, true), CREATOR);
    await settle();
    expect(eventsOf(first.escalation.id)).toHaveLength(2);
  });
});
