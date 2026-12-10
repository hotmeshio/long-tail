import { afterEach, describe, it, expect } from 'vitest';

import { loadMachineLineConfig } from '../../../services/machines/config';
import { genericCodec } from '../../../lib/machines/protocol';
import { DEMO_FLEET } from '../../../examples/workflows/machine-line/fleet';
import { CoreEscalationFeed, MqttMachineBus, MqttMachineLink, NatsMachineBus, PubSubEscalationFeed, StreamMachineBus } from '../../../lib/machines/transport';
import { MemoryMessagingProvider, messagingRegistry } from '../../../lib/messaging';
import { createEscalationFeed, createLinkFactory, createMachineBus } from '../../../services/machines/select';

const NATS = { MACHINE_TRANSPORT: 'nats', MACHINE_SITE_NATS_URL: 'nats://site:4222', MACHINE_MQTT_URL: 'mqtts://site:8883', NATS_URL: 'nats://lt:4222' };
const MQTT = { MACHINE_TRANSPORT: 'mqtt', MACHINE_MQTT_URL: 'mqtts://broker:8883', NATS_URL: 'nats://lt:4222' };

describe('transport selection', () => {
  it('nats: JetStream bus on the site broker, Long Tail NATS core feed, MQTT links for machines', () => {
    const config = loadMachineLineConfig(NATS);
    expect(createMachineBus(config, DEMO_FLEET)).toBeInstanceOf(NatsMachineBus);
    expect(createEscalationFeed(config, DEMO_FLEET)).toBeInstanceOf(CoreEscalationFeed);
    expect(createLinkFactory(config)()).toBeInstanceOf(MqttMachineLink);
  });

  it('mqtt: a plain MQTT bus and Long Tail NATS core feed', () => {
    const config = loadMachineLineConfig(MQTT);
    expect(createMachineBus(config, DEMO_FLEET)).toBeInstanceOf(MqttMachineBus);
    expect(createEscalationFeed(config, DEMO_FLEET)).toBeInstanceOf(CoreEscalationFeed);
  });

  it('mqtt: subscribes to the machines’ event and telemetry channels and retires the whole-line filter', () => {
    const bus = createMachineBus(loadMachineLineConfig(MQTT), DEMO_FLEET) as unknown as { filters: string[]; retired: string[] };
    expect(bus.filters).toContain('line/v1/site-1/line-1/+/job');
    expect(bus.filters.some((f) => f.endsWith('/cmd'))).toBe(false);
    expect(bus.retired).toEqual(['line/v1/site-1/line-1/#']);
  });

  it('hands the bus every codec on the site, so the streams keep all their subjects', () => {
    const config = loadMachineLineConfig(NATS);
    const codec = genericCodec({ root: 'line/v1' });
    const other = genericCodec({ root: 'acme/v2' });
    const bus = createMachineBus(config, DEMO_FLEET, codec, undefined, [codec, other]) as NatsMachineBus;
    expect(bus).toBeInstanceOf(NatsMachineBus);
    expect((bus as unknown as { opts: { siteCodecs: unknown[] } }).opts.siteCodecs).toEqual([codec, other]);
  });

  it('names the gateway durable after the line controller', () => {
    const bus = createMachineBus(loadMachineLineConfig(NATS), DEMO_FLEET) as NatsMachineBus;
    expect(bus.durableName).toBe('line-controller-site-1-line-1-events');
  });

  it('memory lives in one process, so selecting it throws', () => {
    const config = loadMachineLineConfig({});
    expect(() => createMachineBus(config, DEMO_FLEET)).toThrow(/one process/);
    expect(() => createEscalationFeed(config, DEMO_FLEET)).toThrow(/one process/);
    expect(() => createLinkFactory(config)).toThrow(/one process/);
  });

  it('a networked mode without an MQTT endpoint throws', () => {
    const config = { ...loadMachineLineConfig(MQTT), mqtt: undefined };
    expect(() => createMachineBus(config, DEMO_FLEET)).toThrow(/MACHINE_MQTT_URL/);
    expect(() => createLinkFactory(config)).toThrow(/MACHINE_MQTT_URL/);
  });

  describe('on Long Tail messaging', () => {
    const SHARED = { MACHINE_TRANSPORT: 'nats', MACHINE_MQTT_URL: 'mqtts://site:8883' };
    afterEach(() => messagingRegistry.clear());

    it('reads machine events from Long Tail\'s streams when the site has no NATS of its own', () => {
      messagingRegistry.register(new MemoryMessagingProvider());
      const bus = createMachineBus(loadMachineLineConfig(SHARED), DEMO_FLEET) as StreamMachineBus;
      expect(bus).toBeInstanceOf(StreamMachineBus);
      expect(bus.durableName).toBe('line-controller-site-1-line-1-events');
      expect(createEscalationFeed(loadMachineLineConfig(SHARED), DEMO_FLEET)).toBeInstanceOf(PubSubEscalationFeed);
    });

    it('fails loudly when neither Long Tail messaging nor a site NATS is configured', () => {
      expect(() => createMachineBus(loadMachineLineConfig(SHARED), DEMO_FLEET)).toThrow(/LT_MESSAGING=nats/);
      expect(() => createEscalationFeed(loadMachineLineConfig(SHARED), DEMO_FLEET)).toThrow(/LT_MESSAGING=nats/);
    });
  });
});
