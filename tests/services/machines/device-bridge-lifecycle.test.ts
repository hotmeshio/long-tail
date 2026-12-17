import { describe, it, expect, afterEach } from 'vitest';

import { DEVICE_BRIDGE_LOG } from '../../../services/machines/device-bridge';
import { sleep, until } from '../../../services/machines/testing/wait';
import { PRINTER, SITE, bridgeHarness, fakeBrokers, fakeLeadership, presence, printer, recordingLog } from '../../helpers/device-bridge-fakes';

const { bridge, stopAll } = bridgeHarness();
afterEach(stopAll);

const REQUEST = 'line/v1/site-1/printer/PRN-001/request';
const REPORT = 'device/PRN-001/report';

describe('DeviceBridge lifecycle', () => {
  it('wires the device again from nothing after a subscribe fails, and reports it up only once subscribed', async () => {
    const brokers = fakeBrokers();
    const { events, log } = recordingLog();
    brokers.refused.add(REPORT);
    bridge(brokers, [printer()], { log });
    await until(() => events.includes(DEVICE_BRIDGE_LOG.LINK_FAILED));
    expect(brokers.sessions.flatMap((s) => presence(s) ?? [])).not.toContain('1');
    expect(events).not.toContain(DEVICE_BRIDGE_LOG.DEVICE_UP);

    brokers.refused.delete(REPORT);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'), 1_000);
    brokers.at(PRINTER.url)!.deliver(REPORT, '{}');
    expect(brokers.at(SITE.url)!.published).toContainEqual({ topic: 'line/v1/site-1/printer/PRN-001/report', payload: '{}', qos: 1, retain: false });
  });

  it('publishes no presence when a site subscribe fails, so a reachable device is not called down by a slow site broker', async () => {
    const brokers = fakeBrokers();
    const { events, log } = recordingLog();
    brokers.refused.add(REQUEST);
    bridge(brokers, [printer()], { log });
    await until(() => events.filter((e) => e === DEVICE_BRIDGE_LOG.LINK_FAILED).length >= 2);
    expect(brokers.sessions.flatMap((s) => presence(s) ?? [])).toEqual([]);

    brokers.refused.delete(REQUEST);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'), 1_000);
    expect(brokers.sessions.flatMap((s) => presence(s) ?? [])).not.toContain('0');
  });

  it('marks its devices down when it stops, since a graceful close drops the will', async () => {
    const brokers = fakeBrokers();
    const b = bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const site = brokers.at(SITE.url)!;
    await b.stop();
    expect(site.published.at(-1)).toEqual({ topic: 'line/v1/site-1/printer/PRN-001/bridge', payload: '0', qos: 1, retain: true });
    expect(site.closed).toBe(true);
  });

  it('leaves presence as it was when it hands off or loses the lead, so the next owner does not flap it', async () => {
    const brokers = fakeBrokers();
    const leadership = fakeLeadership();
    bridge(brokers, [printer()], { leadership });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const lost = brokers.at(SITE.url)!;
    await leadership.lose();
    expect(presence(lost)?.at(-1)).toBe('1');

    const b = bridge(brokers, [printer()]);
    await until(() => brokers.at(SITE.url) !== lost && presence(brokers.at(SITE.url))?.includes('1'));
    const handed = brokers.at(SITE.url)!;
    await b.handOff();
    expect(presence(handed)?.at(-1)).toBe('1');
    expect(handed.closed).toBe(true);
  });

  it('drops a device report while the site is away instead of queueing it', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const site = brokers.at(SITE.url)!;
    site.status(false);
    brokers.at(PRINTER.url)!.deliver(REPORT, '{"stale":true}');
    expect(site.published.filter((p) => p.topic.endsWith('/report'))).toEqual([]);
  });

  it('does not carry a retained site message to the device', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    brokers.at(SITE.url)!.deliver(REQUEST, '{"old":true}', true);
    brokers.at(SITE.url)!.deliver(REQUEST, '{"live":true}', false);
    expect(brokers.at(PRINTER.url)!.published.map((p) => p.payload)).toEqual(['{"live":true}']);
  });

  it('publishes nothing after a stop that lands while the device is still being reached', async () => {
    const brokers = fakeBrokers();
    brokers.down.add(PRINTER.url);
    const b = bridge(brokers, [printer()], { presenceEveryMs: 5 });
    await until(() => presence(brokers.at(SITE.url))?.length);
    const site = brokers.at(SITE.url)!;
    await b.stop();
    const count = site.published.length;
    brokers.down.delete(PRINTER.url);
    await sleep(40);
    expect(site.published).toHaveLength(count);
    expect(brokers.at(PRINTER.url)).toBeUndefined();
  });
});
