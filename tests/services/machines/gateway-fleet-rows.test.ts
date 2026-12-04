import { afterEach, describe, expect, it } from 'vitest';

import { restoreSentJobs } from '../../../services/machines/gateway/reconcile';
import { GatewayState } from '../../../services/machines/gateway/state';
import { standardRows } from '../../../services/machines/rows';
import { ROW_TYPE } from '../../../services/machines/contracts';
import { FakeLongTail } from '../../../services/machines/testing/fake-long-tail';
import { MemoryBroker, MemoryEscalationFeed } from '../../../lib/machines/transport';
import { until } from '../../../services/machines/testing/wait';
import { DEFAULT_LINE } from '../../../examples/workflows/machine-line/line';
import { facetsFor } from '../../helpers/machine-line-gateway-harness';
import { PRESS, PRESS_ROLE, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

// A handoff row may name its fleet as fleetId; the gateway serves it the same way.

const byFleet = (units: string, to: string) => {
  const { lineId, ...facets } = facetsFor(units, null, to);
  return { ...facets, fleetId: lineId };
};

describe('a handoff that names its fleet', () => {
  let rig: WatchRig;
  afterEach(async () => rig?.gateway.stop());

  it('is dispatched to its machine and claimed as it', async () => {
    rig = await startWatchRig({ pressAccepts: true });
    const row = rig.lt.parkRow({ type: ROW_TYPE.HANDOFF, role: PRESS_ROLE, metadata: byFleet('U1', PRESS) });
    await until(() => rig.lt.rows.get(row.id)?.assigned_to === PRESS);
    expect(rig.lt.rows.get(row.id)!.status).toBe('pending');
  });

  it('is left alone when it names another fleet', async () => {
    rig = await startWatchRig({ pressAccepts: true });
    const row = rig.lt.parkRow({ type: ROW_TYPE.HANDOFF, role: PRESS_ROLE, metadata: { ...byFleet('U1', PRESS), fleetId: 'printers' } });
    const other = rig.lt.parkRow({ type: ROW_TYPE.HANDOFF, role: PRESS_ROLE, metadata: byFleet('U2', PRESS) });
    await until(() => rig.lt.rows.get(other.id)?.assigned_to === PRESS);
    expect(rig.lt.rows.get(row.id)!.assigned_to ?? null).toBeNull();
  });
});

describe('a takeover reading received handoffs back', () => {
  it('remembers the jobs of rows that name their fleet either way', async () => {
    const lt = new FakeLongTail(new MemoryEscalationFeed(new MemoryBroker()));
    const received = (metadata: Record<string, any>, at: string) => {
      const row = lt.parkRow({ type: ROW_TYPE.HANDOFF, role: PRESS_ROLE, metadata });
      Object.assign(row, { status: 'resolved', created_at: at, resolver_payload: { received: true, receiver: PRESS } });
    };
    received(facetsFor('U1', null, PRESS), '2026-12-04T10:00:00.000Z');
    received(byFleet('U2', PRESS), '2026-12-04T10:01:00.000Z');
    received({ ...byFleet('U3', PRESS), fleetId: 'printers' }, '2026-12-04T10:02:00.000Z');
    expect(await restoreSentJobs(new GatewayState(), lt, DEFAULT_LINE, standardRows)).toBe(2);
  });
});
