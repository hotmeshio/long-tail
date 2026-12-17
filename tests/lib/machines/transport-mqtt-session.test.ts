import { describe, it, expect, beforeAll } from 'vitest';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { mqttOptions, mqttServers, retainedFlag, subscribeOptions } from '../../../lib/machines/transport';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqtt-opts-'));
  writeFileSync(join(dir, 'ca.pem'), 'CA');
  writeFileSync(join(dir, 'site-1-line-1-press-01.pem'), 'PRESS-CERT');
  writeFileSync(join(dir, 'site-1-line-1-press-01.key'), 'PRESS-KEY');
});

describe('MQTT client options', () => {
  it('picks each identity\'s certificate through {clientId} and keeps the session across reconnects', () => {
    const o = mqttOptions({ url: 'mqtts://site:8883', protocolVersion: 4, caFile: join(dir, 'ca.pem'), certFile: join(dir, '{clientId}.pem'), keyFile: join(dir, '{clientId}.key') }, 'site-1-line-1-press-01');
    expect(String(o.ca)).toBe('CA');
    expect(String(o.cert)).toBe('PRESS-CERT');
    expect(String(o.key)).toBe('PRESS-KEY');
    expect(o).toMatchObject({ clientId: 'site-1-line-1-press-01', clean: false, protocolVersion: 4 });
    expect(o.properties).toBeUndefined();
  });

  it('MQTT 5 asks the broker to keep the session after a disconnect', () => {
    const o = mqttOptions({ url: 'mqtt://b', protocolVersion: 5 }, 'gw');
    expect(o.properties?.sessionExpiryInterval).toBeGreaterThan(0);
  });

  it('sends the will at QoS 1 and fills {clientId} in a username', () => {
    const o = mqttOptions({ url: 'mqtt://b', protocolVersion: 4, username: 'u-{clientId}', password: 'pw' }, 'm1', { topic: 't/presence', payload: '{"online":false}', retain: true });
    expect(o.username).toBe('u-m1');
    expect(o.will).toMatchObject({ topic: 't/presence', qos: 1, retain: true });
    expect(String(o.will?.payload)).toBe('{"online":false}');
  });

  it('fails over across every broker in a comma-separated URL list, with each scheme\'s default port', () => {
    expect(mqttServers('mqtt://node-a:1883, mqtt://node-b,mqtts://node-c:8884')).toEqual([
      { host: 'node-a', port: 1883, protocol: 'mqtt' },
      { host: 'node-b', port: 1883, protocol: 'mqtt' },
      { host: 'node-c', port: 8884, protocol: 'mqtts' },
    ]);
    expect(mqttServers('mqtt://only:1883')).toBeUndefined();
    expect(mqttOptions({ url: 'mqtt://a,mqtt://b', protocolVersion: 4 }, 'x').servers).toHaveLength(2);
  });

  it('reads tcp, ssl and websocket schemes, and an IPv6 host without its brackets', () => {
    expect(mqttServers('tcp://a,ssl://b,wss://c,ws://[::1]:8083')).toEqual([
      { host: 'a', port: 1883, protocol: 'tcp' },
      { host: 'b', port: 8883, protocol: 'ssl' },
      { host: 'c', port: 443, protocol: 'wss' },
      { host: '::1', port: 8083, protocol: 'ws' },
    ]);
  });

  it('refuses a broker list whose paths differ or whose scheme it cannot dial', () => {
    expect(() => mqttServers('wss://a/mqtt,wss://b/ws')).toThrow(/mixes paths \(\/mqtt and \/ws\)/);
    expect(() => mqttServers('mqtt://a,http://b')).toThrow(/unsupported scheme "http"/);
    expect(mqttServers('wss://a/mqtt,wss://b/mqtt')).toHaveLength(2);
  });

  it('checks a TLS broker in full by default, by its CA alone for `chain`, and not at all for `none`', () => {
    const base = { url: 'mqtts://printer:8883', protocolVersion: 4 } as const;
    const full = mqttOptions(base, 'x') as Record<string, unknown>;
    expect(full.checkServerIdentity).toBeUndefined();
    expect(full.rejectUnauthorized).toBeUndefined();
    const chain = mqttOptions({ ...base, verifyServer: 'chain' }, 'x') as Record<string, unknown>;
    expect((chain.checkServerIdentity as () => unknown)()).toBeUndefined();
    expect(chain.rejectUnauthorized).toBeUndefined();
    expect(mqttOptions({ ...base, verifyServer: 'none' }, 'x').rejectUnauthorized).toBe(false);
  });

  it('a clean endpoint starts a fresh session and asks MQTT 5 to keep nothing', () => {
    const o = mqttOptions({ url: 'mqtt://b', protocolVersion: 5, clean: true }, 'bridge');
    expect(o.clean).toBe(true);
    expect(o.properties).toBeUndefined();
  });

  it('a missing certificate file throws instead of connecting without it', () => {
    expect(() => mqttOptions({ url: 'mqtts://b', protocolVersion: 4, certFile: join(dir, 'nobody.pem') }, 'x')).toThrow(/ENOENT/);
  });
});

describe('MQTT retain flag', () => {
  it('MQTT 5 subscribes retain-as-published and trusts the flag either way', () => {
    expect(subscribeOptions(5)).toEqual({ qos: 1, rap: true });
    expect(retainedFlag(5, true)).toBe(true);
    expect(retainedFlag(5, false)).toBe(false);
  });

  it('MQTT 3.1.1 knows only that a message replayed on subscribe was retained', () => {
    expect(subscribeOptions(4)).toEqual({ qos: 1 });
    expect(retainedFlag(4, true)).toBe(true);
    expect(retainedFlag(4, false)).toBeUndefined();
  });
});
