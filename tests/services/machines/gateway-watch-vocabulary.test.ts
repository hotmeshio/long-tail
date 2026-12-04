import { describe, expect, it } from 'vitest';

import { coreFields, fieldKnown } from '../../../services/machines/gateway/watch/vocabulary';

describe('the fields a watch may name', () => {
  it('reads the line protocol’s fields for each kind, with what the gateway adds', () => {
    expect(coreFields('progress')).toEqual(expect.arrayContaining(['percent', 'remainingSec', 'stage', 'detail', 'jobId', 'unitId', 'kind', 'at', 'machineId', 'step']));
    expect(coreFields('finished')).toEqual(expect.arrayContaining(['result', 'measurements', 'jobId']));
    expect(coreFields('finished')).not.toContain('step');
    expect(coreFields('alarm')).toEqual(expect.arrayContaining(['alarmId', 'code', 'level', 'state']));
    expect(coreFields('presence')).toEqual(expect.arrayContaining(['online', 'state']));
    expect(coreFields('printing')).toEqual([]);
  });

  it('knows nested paths under a field until the codec declares paths there', () => {
    expect(fieldKnown('progress', 'detail.anything')).toBe(true);
    expect(fieldKnown('progress', 'recipe.id')).toBe(true);
    expect(fieldKnown('progress', 'detail.layer', { progress: ['detail.bedC'] })).toBe(false);
    expect(fieldKnown('progress', 'detail.bedC', { progress: ['detail.bedC'] })).toBe(true);
    expect(fieldKnown('stage', 'detail.layer', { progress: ['detail.bedC'] })).toBe(true);
  });

  it('knows a field only the codec declares', () => {
    expect(fieldKnown('alarm', 'hms', { alarm: ['hms'] })).toBe(true);
    expect(fieldKnown('alarm', 'hms')).toBe(false);
  });
});
