import { describe, it, expect } from 'vitest';
import { DEFINITION_GROUPS, shownFields } from '../definition-fields';

const group = (title: string) => DEFINITION_GROUPS.find((g) => g.title === title)!;

describe('definition fields', () => {
  it('shows set fields with their values, and unset ones that carry a default', () => {
    const def = { machineId: 'p1', process: 'print', queueDepth: 2, cycleSec: 60, materials: [{ material: 'PLA', lot: 'L-1' }] };
    const heard = shownFields(group('Where it is heard'), def);
    expect(heard.map((f) => [f.key, f.value, f.fallback])).toEqual([
      ['machineId', 'p1', undefined],
      ['address', null, 'the station id'],
      ['role', null, 'line-print'],
      ['process', 'print', undefined],
      ['enabled', null, 'yes'],
    ]);
    expect(shownFields(group('How work reaches it'), def).find((f) => f.key === 'queueDepth')?.value).toBe('2');
    const runs = shownFields(group('What it runs'), def);
    expect(runs.map((f) => [f.key, f.value])).toEqual([['cycleSec', '60 s'], ['materials', 'PLA (lot L-1)']]);
  });

  it('gives every field a purpose', () => {
    for (const g of DEFINITION_GROUPS) for (const f of g.fields) expect(f.purpose.length).toBeGreaterThan(10);
  });

  it('reads booleans and lists in words', () => {
    const def = { requireArtifact: true, allowedSoftware: ['1.2', '1.3'], software: '1.3' };
    const work = shownFields(group('How work reaches it'), def);
    expect(work.find((f) => f.key === 'requireArtifact')?.value).toBe('yes');
    expect(work.find((f) => f.key === 'allowedSoftware')?.value).toBe('1.2, 1.3');
  });
});
