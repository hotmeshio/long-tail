import { afterEach, describe, expect, it } from 'vitest';

import { lifecycleTake } from '../../../services/machines/watch';
import { sleep, until } from '../../../services/machines/testing/wait';
import { alarm, job, keysOf, runningHandoff, startWatchRig, type WatchRig } from '../../helpers/machine-watch-rig';

const JOB = 'U1-press-01';
let rig: WatchRig | undefined;
afterEach(async () => {
  await rig?.gateway.stop();
  rig = undefined;
});

/** The same print, reported the same way, against a fresh gateway. */
async function itemsFor(metadata: Record<string, unknown>, step: number) {
  rig = await startWatchRig({ pressAccepts: true, settings: { lifecycle: true, progressStep: step } });
  const row = await runningHandoff(rig, metadata);
  job(rig, 'started', { jobId: JOB });
  job(rig, 'progress', { jobId: JOB, stage: 'heating' });
  job(rig, 'progress', { jobId: JOB, stage: 'leveling' });
  for (let percent = 0; percent < 100; percent += 7) job(rig, 'progress', { jobId: JOB, percent, remainingSec: 100 - percent, detail: { layer: percent } });
  job(rig, 'progress', { jobId: JOB, percent: 80, stage: 'cooling' });
  await sleep(80);
  const items = rig.lt.rows.get(row.id)!.items.map((i) => ({ itemKey: i.itemKey, payload: normalize(i.payload) }));
  await rig.gateway.stop();
  rig = undefined;
  return items;
}

/** Absent and null read the same; `kind` is what a watch adds; `at` is each run's own message time. */
function normalize(payload: Record<string, unknown>): Record<string, unknown> {
  const kept = Object.entries(payload).filter(([k, v]) => k !== 'kind' && v !== null && v !== undefined);
  return Object.fromEntries(kept.map(([k, v]) => [k, k === 'at' ? typeof v === 'string' : v]));
}

describe('lifecycleTake', () => {
  it.each([25, 10])('takes the same items as the lifecycle notes, step %i', async (step) => {
    const notes = await itemsFor({}, step);
    const watched = await itemsFor({ watch: { take: lifecycleTake(step) } }, step);
    expect(notes.length).toBeGreaterThan(4);
    expect(watched).toEqual(notes);
  });

  it('takes each alarm raised and cleared while the job runs', async () => {
    rig = await startWatchRig({ pressAccepts: true });
    const row = await runningHandoff(rig, { watch: { take: lifecycleTake(25) } });
    alarm(rig, true, 'A-7', 'critical');
    alarm(rig, false, 'A-7', 'critical');
    await until(() => row.items.length === 2);
    expect(keysOf(row)).toEqual(['alarm:A-7:raised:2026-12-03T10:00:00.000Z', 'alarm:A-7:cleared:2026-12-03T10:00:00.000Z']);
    expect(row.items[0].payload).toMatchObject({ kind: 'alarm', code: 'F-7', level: 'critical', text: 'feed ran out' });
  });
});
