import { describe, it, expect } from 'vitest';

import { fleetConfigPaths, loadMachineLineConfig } from '../../../services/machines/config';
import { clientIds, stationRole, validateLine } from '../../../lib/machines/line';
import { DEMO_FLEET, readFleet } from '../../../examples/workflows/machine-line/fleet';

describe('machine line config', () => {
  it('defaults to the memory transport and memory feed', () => {
    expect(loadMachineLineConfig({})).toMatchObject({ transport: 'memory', feed: 'memory', topicRoot: 'line/v1', replyTimeoutMs: 5000, quietMs: 90_000, dispatchTtlMs: 600_000 });
  });

  it('reads the site broker login and the gateway timings', () => {
    const c = loadMachineLineConfig({
      MACHINE_TRANSPORT: 'nats', MACHINE_SITE_NATS_URL: 'nats://site:4222', MACHINE_MQTT_URL: 'mqtts://site:8883', NATS_URL: 'nats://lt:4222',
      MACHINE_SITE_NATS_USER: 'gw', MACHINE_SITE_NATS_PASSWORD: 'pw', MACHINE_QUIET_MS: '0', MACHINE_DISPATCH_TTL_MS: '1000',
    });
    expect(c).toMatchObject({ siteNatsUser: 'gw', siteNatsPassword: 'pw', quietMs: 0, dispatchTtlMs: 1000 });
  });

  it('nats needs the machine broker; a site NATS of its own is optional, and the feed defaults to core on MQTT 5', () => {
    expect(() => loadMachineLineConfig({ MACHINE_TRANSPORT: 'nats' })).toThrow(/MACHINE_MQTT_URL/);
    const shared = loadMachineLineConfig({ MACHINE_TRANSPORT: 'nats', MACHINE_MQTT_URL: 'mqtts://site:8883' });
    expect(shared).toMatchObject({ feed: 'core', siteNatsUrl: undefined });
    const site = loadMachineLineConfig({ MACHINE_TRANSPORT: 'nats', MACHINE_SITE_NATS_URL: 'nats://site:4222', MACHINE_MQTT_URL: 'mqtts://site:8883', NATS_URL: 'nats://lt:4222' });
    expect(site).toMatchObject({ feed: 'core', siteNatsUrl: 'nats://site:4222', ltNatsUrl: 'nats://lt:4222' });
    expect(site.mqtt?.protocolVersion).toBe(5);
  });

  it('mqtt defaults to MQTT 5 and the core feed', () => {
    const c = loadMachineLineConfig({ MACHINE_TRANSPORT: 'mqtt', MACHINE_MQTT_URL: 'mqtts://b:8883', NATS_URL: 'nats://lt:4222' });
    expect(c).toMatchObject({ feed: 'core', ltNatsUrl: 'nats://lt:4222' });
    expect(c.mqtt?.protocolVersion).toBe(5);
  });

  it('throws on unknown selections instead of falling back', () => {
    expect(() => loadMachineLineConfig({ MACHINE_TRANSPORT: 'carrier-pigeon' })).toThrow(/MACHINE_TRANSPORT/);
    expect(() => loadMachineLineConfig({ MACHINE_ESCALATION_FEED: 'jetstream' })).toThrow(/jetstream/);
    expect(() => loadMachineLineConfig({ MACHINE_REPLY_TIMEOUT_MS: '-1' })).toThrow();
  });
});

describe('fleet files', () => {
  it('reads MACHINE_FLEET_CONFIG first, then MACHINE_LINE_CONFIG', () => {
    expect(fleetConfigPaths({ MACHINE_FLEET_CONFIG: 'a.json', MACHINE_LINE_CONFIG: 'b.json' })).toBe('a.json');
    expect(fleetConfigPaths({ MACHINE_LINE_CONFIG: 'b.json' })).toBe('b.json');
    expect(fleetConfigPaths({ MACHINE_FLEET_CONFIG: '' })).toBeUndefined();
    expect(loadMachineLineConfig({ MACHINE_FLEET_CONFIG: 'a.json' }).lineConfigPath).toBe('a.json');
  });
});

describe('gateway timings', () => {
  it('reads the receipt delay, and leaves handoff timeouts to the workflow input', () => {
    expect(loadMachineLineConfig({})).toMatchObject({ receiptDelayMs: 250 });
    expect(loadMachineLineConfig({ MACHINE_RECEIPT_DELAY_MS: '40' })).toMatchObject({ receiptDelayMs: 40 });
    expect(loadMachineLineConfig({ MACHINE_HANDOFF_TIMEOUT: '10m' })).not.toHaveProperty('handoffTimeout');
  });

  it('gives a request or notice handler 5 s unless MACHINE_HANDLER_TIMEOUT_MS says otherwise', () => {
    expect(loadMachineLineConfig({})).toMatchObject({ handlerTimeoutMs: 5_000 });
    expect(loadMachineLineConfig({ MACHINE_HANDLER_TIMEOUT_MS: '1500' })).toMatchObject({ handlerTimeoutMs: 1_500 });
  });
});

describe('wire telemetry', () => {
  it('is off unless MACHINE_WIRE_TELEMETRY is on', () => {
    expect(loadMachineLineConfig({}).wireTelemetry).toBe(false);
    expect(loadMachineLineConfig({ MACHINE_WIRE_TELEMETRY: 'on' }).wireTelemetry).toBe(true);
    expect(loadMachineLineConfig({ MACHINE_WIRE_TELEMETRY: 'off' }).wireTelemetry).toBe(false);
    expect(() => loadMachineLineConfig({ MACHINE_WIRE_TELEMETRY: 'yes' })).toThrow(/MACHINE_WIRE_TELEMETRY/);
  });
});

describe('lifecycle notes', () => {
  it('are off unless MACHINE_LIFECYCLE is on, with progress noted every 25 percent', () => {
    expect(loadMachineLineConfig({})).toMatchObject({ lifecycle: false, progressStep: 25 });
    expect(loadMachineLineConfig({ MACHINE_LIFECYCLE: 'on', MACHINE_PROGRESS_STEP: '10' })).toMatchObject({ lifecycle: true, progressStep: 10 });
    expect(() => loadMachineLineConfig({ MACHINE_LIFECYCLE: 'yes' })).toThrow(/MACHINE_LIFECYCLE/);
    expect(() => loadMachineLineConfig({ MACHINE_PROGRESS_STEP: '120' })).toThrow(/at most 100/);
  });
});

describe('line definition', () => {
  it('loads the default line in route order', () => {
    const line = readFleet();
    expect(line.machines.map((m) => m.machineId)).toEqual(['press-01', 'cut-01', 'inspect-01']);
    expect(clientIds(line)).toEqual(['site-1-line-1-press-01', 'site-1-line-1-cut-01', 'site-1-line-1-inspect-01']);
  });

  it('rejects ids that break topics, duplicates and empty lines', () => {
    expect(() => validateLine({ ...DEMO_FLEET, siteId: 'site.1' })).toThrow();
    expect(() => validateLine({ ...DEMO_FLEET, machines: [] })).toThrow(/no machines/);
    expect(() => validateLine({ ...DEMO_FLEET, machines: [DEMO_FLEET.machines[0], DEMO_FLEET.machines[0]] })).toThrow(/duplicate/);
  });

  it('names each machine on the wire by its address when it has one, and keeps addresses unique', () => {
    const [press, ...rest] = DEMO_FLEET.machines;
    const line = { ...DEMO_FLEET, machines: [{ ...press, address: '8f77e321' }, ...rest] };
    expect(clientIds(validateLine(line))[0]).toBe('site-1-line-1-8f77e321');
    expect(() => validateLine({ ...line, machines: [line.machines[0], { ...rest[0], address: '8f77e321' }] })).toThrow(/duplicate address/);
    expect(() => validateLine({ ...line, machines: [{ ...press, address: 'a/b' }] })).toThrow();
  });

  it('a line that learns addresses needs none declared, names no broker user for those stations, and rejects an unknown mode', () => {
    const learned = validateLine({ ...DEMO_FLEET, addressing: 'learned' });
    expect(clientIds(learned)).toEqual([]);
    const [press, ...rest] = DEMO_FLEET.machines;
    expect(clientIds(validateLine({ ...learned, machines: [{ ...press, address: '8f77e321' }, ...rest] }))).toEqual(['site-1-line-1-8f77e321']);
    expect(() => validateLine({ ...DEMO_FLEET, addressing: 'guessed' as any })).toThrow(/addressing must be one of/);
  });

  it('accepts a whole queue depth of at least 1 and rejects anything else', () => {
    const withDepth = (queueDepth: unknown) => ({ ...DEMO_FLEET, machines: [{ ...DEMO_FLEET.machines[0], queueDepth: queueDepth as number }] });
    expect(validateLine(withDepth(3)).machines[0].queueDepth).toBe(3);
    for (const bad of [0, -1, 1.5, '2']) expect(() => validateLine(withDepth(bad))).toThrow(/queueDepth/);
  });

  it('names one Long Tail role per process', () => {
    expect(stationRole('trim')).toBe('line-trim');
    expect(stationRole('final_check')).toBe('line-final-check');
  });
});
