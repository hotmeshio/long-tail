import { afterEach, describe, expect, it } from 'vitest';

import { WATCH_SEED } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { keysOf, parkWatch, presence, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

const opened = async (r: WatchRig, id: string) => until(() => r.lt.rows.get(id)?.items.some((i) => i.itemKey === WATCH_SEED));

describe('presence reaches a watch only when it changes', () => {
  it('takes no item, counts nothing and fires nothing for a heartbeat that repeats online', async () => {
    rig = await startWatchRig();
    presence(rig, true);
    await sleep(30);
    const row = parkWatch(rig, {
      take: { presence: {} },
      aggregate: { changes: { from: 'presence', reduce: 'count' } },
      until: { on: 'presence' },
    });
    await opened(rig, row.id);
    for (let i = 0; i < 4; i++) presence(rig, true);
    await sleep(60);
    expect(keysOf(row)).toEqual([WATCH_SEED]);
    expect(row.status).toBe('pending');
    expect(row.items[0].payload).toMatchObject({ online: true });
  });

  it('takes the change to offline, and the change back', async () => {
    rig = await startWatchRig();
    presence(rig, true);
    await sleep(30);
    const row = parkWatch(rig, { take: { presence: { key: 'presence:{state}:{at}' } }, max: 2 });
    await opened(rig, row.id);
    presence(rig, true);
    presence(rig, false);
    presence(rig, false);
    presence(rig, true);
    const ended = await rig.lt.ended(row.id);
    expect(keysOf(ended).map((k) => k.split(':').slice(0, 2).join(':'))).toEqual([WATCH_SEED, 'presence:offline', 'presence:online']);
    expect(ended.resolver_payload).toMatchObject({ matched: 'max' });
  });

  it('still ends on is: presence offline', async () => {
    rig = await startWatchRig();
    presence(rig, true);
    await sleep(30);
    const row = parkWatch(rig, { until: { is: { presence: 'offline' } } });
    await opened(rig, row.id);
    presence(rig, true);
    presence(rig, false);
    expect((await rig.lt.ended(row.id)).resolver_payload).toMatchObject({ matched: 'is:presence=offline' });
  });
});
