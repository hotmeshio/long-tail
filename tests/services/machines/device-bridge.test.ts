import { describe, it, expect, afterEach } from 'vitest';

import { DEVICE_BRIDGE_LOG, DeviceBridge } from '../../../services/machines/device-bridge';
import { sleep, until } from '../../../services/machines/testing/wait';
import { PRINTER, SITE, bridgeHarness, fakeBrokers, fakeLeadership, presence, printer, recordingLog } from '../../helpers/device-bridge-fakes';

const { bridge, stopAll } = bridgeHarness();
afterEach(stopAll);

describe('DeviceBridge', () => {
  it('copies the device report onto the site and site requests to the device, under the same session id on both brokers', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const site = brokers.at(SITE.url)!;
    const remote = brokers.at(PRINTER.url)!;
    expect(site.clientId).toBe('site-1-printer-bridge-PRN-001');
    expect(remote.clientId).toBe('site-1-printer-bridge-PRN-001');
    expect(remote.endpoint).toMatchObject({ username: 'bblp', password: 'code', clean: true });

    remote.deliver('device/PRN-001/report', '{"print":{"mc_percent":40}}');
    site.deliver('line/v1/site-1/printer/PRN-001/request', '{"pushing":{"command":"pushall"}}');
    expect(site.published).toContainEqual({ topic: 'line/v1/site-1/printer/PRN-001/report', payload: '{"print":{"mc_percent":40}}', qos: 1, retain: false });
    expect(remote.published).toContainEqual({ topic: 'device/PRN-001/request', payload: '{"pushing":{"command":"pushall"}}', qos: 0, retain: false });
  });

  it('keeps presence retained: 0 until the device answers, a will of 0, and 1 while it is up', async () => {
    const brokers = fakeBrokers();
    brokers.down.add(PRINTER.url);
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.length);
    const site = brokers.at(SITE.url)!;
    expect(site.will).toEqual({ topic: 'line/v1/site-1/printer/PRN-001/bridge', payload: '0', retain: true });
    expect(site.endpoint.clean).toBe(true);
    expect(presence(site)).toEqual(['0']);
    expect(site.published[0]).toMatchObject({ qos: 1, retain: true });

    brokers.down.delete(PRINTER.url);
    await until(() => presence(site)?.includes('1'), 1_000);
    brokers.at(PRINTER.url)!.status(false);
    expect(presence(site)?.at(-1)).toBe('0');
  });

  it('publishes no presence before its first try at the device, so a new owner never flaps a reachable device to 0', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()]);
    await until(() => presence(brokers.at(SITE.url))?.length);
    expect(presence(brokers.at(SITE.url))![0]).toBe('1');
  });

  it('drops a request while the device is down instead of queueing it', async () => {
    const brokers = fakeBrokers();
    const { events, log } = recordingLog();
    bridge(brokers, [printer()], { log });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    const remote = brokers.at(PRINTER.url)!;
    remote.status(false);
    brokers.at(SITE.url)!.deliver('line/v1/site-1/printer/PRN-001/request', '{}');
    expect(remote.published).toEqual([]);
    expect(events).toContain(DEVICE_BRIDGE_LOG.DROPPED);
  });

  it('runs the device hook each time its broker comes up, and its sends reach the device', async () => {
    const brokers = fakeBrokers();
    let ups = 0;
    bridge(brokers, [printer(async (send) => { ups++; await send('device/PRN-001/request', 'pushall'); })]);
    await until(() => ups === 1);
    const remote = brokers.at(PRINTER.url)!;
    remote.status(false);
    remote.status(true);
    await until(() => ups === 2);
    expect(remote.published.filter((p) => p.payload === 'pushall')).toHaveLength(2);
  });

  it('runs the device hook again when the site session returns, so a change made while the site was away is reported', async () => {
    const brokers = fakeBrokers();
    let ups = 0;
    bridge(brokers, [printer(async (send) => { ups++; await send('device/PRN-001/request', 'pushall'); })]);
    await until(() => ups === 1);
    const site = brokers.at(SITE.url)!;
    site.status(false);
    site.status(true);
    await until(() => ups === 2);
    expect(brokers.at(PRINTER.url)!.published.filter((p) => p.payload === 'pushall')).toHaveLength(2);
  });

  it('leaves the device hook alone when the site returns while the device is down', async () => {
    const brokers = fakeBrokers();
    let ups = 0;
    bridge(brokers, [printer(async () => { ups++; })]);
    await until(() => ups === 1);
    brokers.at(PRINTER.url)!.status(false);
    const site = brokers.at(SITE.url)!;
    site.status(false);
    site.status(true);
    await sleep(20);
    expect(ups).toBe(1);
  });

  it('republishes presence on an interval, so a late will from another node is corrected', async () => {
    const brokers = fakeBrokers();
    bridge(brokers, [printer()], { presenceEveryMs: 10 });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    await sleep(60);
    expect(presence(brokers.at(SITE.url))!.filter((p) => p === '1').length).toBeGreaterThan(2);
  });

  it('closes every session gracefully when it loses the lead, so the next owner takes the devices', async () => {
    const brokers = fakeBrokers();
    const leadership = fakeLeadership();
    bridge(brokers, [printer()], { leadership });
    await until(() => presence(brokers.at(SITE.url))?.includes('1'));
    await leadership.lose();
    expect(brokers.sessions.every((s) => s.closed === true)).toBe(true);
  });

  it('refuses two devices under one key', () => {
    expect(() => new DeviceBridge({ site: SITE, devices: [printer(), printer()], leadershipKey: 'k', clientIdPrefix: 'p', leadership: fakeLeadership() })).toThrow('device key PRN-001 is used twice');
  });
});
