import { describe, it, expect, vi } from 'vitest';

import { DEFAULT_LINE } from '../../../examples/workflows/machine-line/line';
import { genericCodec, type LineCodec } from '../../../lib/machines/protocol/codec';
import { MachineSurface, codecFor, surfaceConfig } from '../../../services/machines/surface';

vi.mock('../../../services/machines/leadership', () => ({
  LineLeadership: class {
    run(): Promise<void> { return Promise.resolve(); }
    stop(): Promise<void> { return Promise.resolve(); }
  },
}));

const ENV = { MACHINE_TRANSPORT: 'mqtt', MACHINE_MQTT_URL: 'mqtt://b', MACHINE_TOPIC_ROOT: 'line/v1' };
const second = { ...DEFAULT_LINE, lineId: 'line-2' };
const own: LineCodec = { ...genericCodec({ root: 'cell/v2' }), rowOps: ['probe'] };
const shared: LineCodec = { ...genericCodec({ root: 'shared/v1' }), rowOps: ['sweep'] };

describe('the codec a line runs on', () => {
  const config = surfaceConfig(ENV);

  it('is the line\'s own, then the surface\'s, then the generic line protocol', () => {
    expect(codecFor({ codecs: { 'site-1/line-2': own }, codec: shared }, config, second)).toBe(own);
    expect(codecFor({ codecs: { 'site-1/line-2': own }, codec: shared }, config, DEFAULT_LINE)).toBe(shared);
    expect(codecFor({ codecs: { 'site-1/line-2': own } }, config, DEFAULT_LINE).root).toBe('line/v1');
  });

  it('is resolved per line on the surface, for code and API declared lines alike', async () => {
    const surface = MachineSurface.start({ lines: [DEFAULT_LINE, second], env: ENV, codecs: { 'site-1/line-2': own } });
    expect(surface.commandOps('site-1', 'line-2')).toContain('probe');
    expect(surface.commandOps('site-1', 'line-1')).not.toContain('probe');
    expect(surface.describeLines().map((l) => l.machines[0].rowOps)).toEqual([undefined, ['probe']]);
    expect(await surface.declare({ ...DEFAULT_LINE, lineId: 'line-3' })).toBe('started');
    expect(surface.commandOps('site-1', 'line-3')).not.toContain('probe');
    await surface.stop();
  });

  it('calls a codec factory with the fleet, again each time the fleet changes', async () => {
    const seen: string[][] = [];
    const factory = (fleet: { fleetId: string; machines: { machineId: string }[] }) => {
      seen.push(fleet.machines.map((m) => m.machineId));
      return { ...genericCodec({ root: 'cell/v2' }), rowOps: [fleet.fleetId] };
    };
    const surface = MachineSurface.start({ lines: [second], env: ENV, codecs: { 'site-1/line-2': factory } });
    expect(surface.commandOps('site-1', 'line-2')).toContain('line-2');
    const grown = { ...second, machines: [...second.machines, { ...second.machines[0], machineId: 'press-09', address: 'press-09' }] };
    expect(await surface.declare(grown)).toBe('replaced');
    expect(seen).toEqual([second.machines.map((m) => m.machineId), grown.machines.map((m) => m.machineId)]);
    await surface.stop();
  });

  it('runs only machines in service, and stops a fleet with none', async () => {
    const surface = MachineSurface.start({ lines: [second], env: ENV });
    const offFirst = { ...second, machines: second.machines.map((m, i) => (i === 0 ? { ...m, enabled: false } : m)) };
    expect(await surface.declare(offFirst)).toBe('replaced');
    expect(surface.findLine('site-1', 'line-2')!.machines.map((m) => m.machineId)).toEqual(second.machines.slice(1).map((m) => m.machineId));
    expect(await surface.declare({ ...second, machines: second.machines.map((m) => ({ ...m, enabled: false })) })).toBe('stopped');
    expect(surface.findLine('site-1', 'line-2')).toBeUndefined();
    await surface.stop();
  });

  it('knows every codec a site runs, so the site streams keep all their subjects', async () => {
    const elsewhere = { ...DEFAULT_LINE, siteId: 'site-2', lineId: 'line-1' };
    const surface = MachineSurface.start({ lines: [DEFAULT_LINE, second, elsewhere], env: ENV, codecs: { 'site-1/line-2': own, 'site-2/line-1': shared } });
    expect(surface.codecsOnSite('site-1').map((c) => c.root)).toEqual(['line/v1', 'cell/v2']);
    expect(surface.codecsOnSite('site-2').map((c) => c.root)).toEqual(['shared/v1']);
    expect(surface.codecsOnSite('site-3')).toEqual([]);
    await surface.stop();
  });
});
