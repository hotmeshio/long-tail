import { describe, it, expect } from 'vitest';
import { DEFAULT_CADENCE, cadenceToCron, cronToCadence, describeUtcAndLocal, type CadenceDraft } from '../cadence';

const CHICAGO = -360; // UTC-6
const TOKYO = 540; // UTC+9
const DELHI = 330; // UTC+5:30

const draft = (patch: Partial<CadenceDraft>): CadenceDraft => ({ ...DEFAULT_CADENCE, ...patch });

describe('cadenceToCron', () => {
  it('shifts a daily local time to UTC', () => {
    expect(cadenceToCron(draft({ kind: 'daily', time: '02:00' }), CHICAGO)).toEqual({ cron: '0 8 * * *', error: null });
    expect(cadenceToCron(draft({ kind: 'daily', time: '08:30' }), TOKYO)).toEqual({ cron: '30 23 * * *', error: null });
  });

  it('moves the weekday when the time crosses midnight in UTC', () => {
    // Sunday 20:00 in Chicago is Monday 02:00 UTC.
    expect(cadenceToCron(draft({ kind: 'weekly', weekday: 0, time: '20:00' }), CHICAGO).cron).toBe('0 2 * * 1');
    // Sunday 03:00 in Tokyo is Saturday 18:00 UTC.
    expect(cadenceToCron(draft({ kind: 'weekly', weekday: 0, time: '03:00' }), TOKYO).cron).toBe('0 18 * * 6');
  });

  it('keeps half-hour zones exact for hourly runs', () => {
    expect(cadenceToCron(draft({ kind: 'hourly', minute: 15 }), DELHI).cron).toBe('45 * * * *');
  });

  it('refuses a monthly time that lands on another month day in UTC', () => {
    const shifted = cadenceToCron(draft({ kind: 'monthly', monthDay: 1, time: '03:00' }), TOKYO);
    expect(shifted.cron).toBeNull();
    expect(shifted.error).toMatch(/different day/);
    expect(cadenceToCron(draft({ kind: 'monthly', monthDay: 15, time: '03:00' }), TOKYO).cron).toBe('0 18 14 * *');
  });

  it('validates custom cron fields', () => {
    expect(cadenceToCron(draft({ kind: 'custom', custom: ' */15  * * * 1-5 ' }), 0).cron).toBe('*/15 * * * 1-5');
    expect(cadenceToCron(draft({ kind: 'custom', custom: 'every night' }), 0).error).toMatch(/five cron fields/);
  });

  it('rejects an empty time and an out-of-range minute', () => {
    expect(cadenceToCron(draft({ kind: 'daily', time: '' }), 0).error).toMatch(/time/);
    expect(cadenceToCron(draft({ kind: 'hourly', minute: 75 }), 0).error).toMatch(/minute/);
  });
});

describe('cronToCadence', () => {
  it('round-trips every preset through UTC', () => {
    const cases: CadenceDraft[] = [
      draft({ kind: 'hourly', minute: 15 }),
      draft({ kind: 'daily', time: '02:00' }),
      draft({ kind: 'weekly', weekday: 0, time: '20:00' }),
      draft({ kind: 'monthly', monthDay: 10, time: '07:45' }),
    ];
    for (const offset of [CHICAGO, TOKYO, DELHI, 0]) {
      for (const c of cases) {
        const { cron } = cadenceToCron(c, offset);
        const back = cronToCadence(cron!, offset);
        expect(back.kind).toBe(c.kind);
        expect(cadenceToCron(back, offset).cron).toBe(cron);
      }
    }
  });

  it('opens anything else as custom', () => {
    expect(cronToCadence('*/5 * * * *', 0)).toMatchObject({ kind: 'custom', custom: '*/5 * * * *' });
    expect(cronToCadence('0 2 * 6 *', 0).kind).toBe('custom');
  });
});

describe('describeUtcAndLocal', () => {
  it('pairs the UTC time with the local one', () => {
    const text = describeUtcAndLocal('0 8 * * *', CHICAGO);
    expect(text).toMatch(/^08:00 UTC · /);
    expect(text).toMatch(/2:00/);
    expect(text).toMatch(/your time$/);
  });

  it('returns null for cron without a fixed time of day', () => {
    expect(describeUtcAndLocal('*/5 * * * *', 0)).toBeNull();
  });
});
