import { describe, it, expect, vi } from 'vitest';

import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { routingOf } from '../../../lib/machines/line';
import { genericCodec } from '../../../lib/machines/protocol/codec';
import { MachineSurface } from '../../../services/machines/surface';

vi.mock('../../../services/machines/leadership', () => ({
  LineLeadership: class {
    run(): Promise<void> { return Promise.resolve(); }
    stop(): Promise<void> { return Promise.resolve(); }
  },
}));

// A change to a fleet's facts alone (attributes, descriptions, production
// lines, stage, tag rules) is taken in place: the gateway keeps running.

const ENV = { MACHINE_TRANSPORT: 'mqtt', MACHINE_MQTT_URL: 'mqtt://b' };
const withFacts = {
  ...DEMO_FLEET,
  stage: 2,
  facets: ['line', 'cell'],
  machines: DEMO_FLEET.machines.map((m, i) => ({ ...m, line: 'line-02', description: `moved ${i}`, attributes: { cell: 'addon' } })),
};

describe('a fleet whose facts change', () => {
  it('routes the same: its routing drops attributes, descriptions, lines, stage and tag rules', () => {
    expect(routingOf(withFacts)).toEqual(routingOf(DEMO_FLEET));
    expect(routingOf({ ...DEMO_FLEET, machines: DEMO_FLEET.machines.slice(1) })).not.toEqual(routingOf(DEMO_FLEET));
  });

  it('is refreshed in place, and the surface describes the new facts', async () => {
    const surface = MachineSurface.start({ lines: [DEMO_FLEET], env: ENV });
    expect(await surface.declare(withFacts)).toBe('refreshed');
    expect(surface.findLine(DEMO_FLEET.siteId, DEMO_FLEET.lineId)).toEqual(withFacts);
    await surface.stop();
  });

  it('runs again when anything the gateway reads changes', async () => {
    const surface = MachineSurface.start({ lines: [DEMO_FLEET], env: ENV });
    const moved = { ...DEMO_FLEET, machines: DEMO_FLEET.machines.map((m) => ({ ...m, address: `${m.machineId}-addr` })) };
    expect(await surface.declare(moved)).toBe('replaced');
    await surface.stop();
  });

  it('runs again under a codec made from the fleet, which may read any fact', async () => {
    const surface = MachineSurface.start({ lines: [DEMO_FLEET], env: ENV, codec: () => genericCodec({ root: 'line/v1' }) });
    expect(await surface.declare(withFacts)).toBe('replaced');
    await surface.stop();
  });
});
