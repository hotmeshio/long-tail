import { describe, it, expect } from 'vitest';
import type { LineIndexRow } from '../../../api/machines';
import { definitionOf, parseDefinition } from '../line-index';

function row(siteId: string, lineId: string, patch: Partial<LineIndexRow['health']> = {}, leading = false): LineIndexRow {
  return {
    siteId, lineId, leading, source: 'code', version: 1, enabled: true, updatedAt: '2026-10-31T10:00:00.000Z',
    machines: [{ machineId: 'm1', process: 'print', role: 'line-print', address: 'm1', addressing: 'declared' }],
    health: { machines: 1, offline: 0, quiet: 0, alarms: 0, people: 0, handoff: 0, command: 0, attention: false, ...patch },
  };
}

describe('parseDefinition', () => {
  it('names what a definition is missing', () => {
    expect(parseDefinition('{')).toMatchObject({ ok: false });
    expect(parseDefinition('[]')).toMatchObject({ ok: false, message: 'The definition must be an object.' });
    expect(parseDefinition('{"lineId":"l"}')).toMatchObject({ ok: false, message: 'siteId is required.' });
    expect(parseDefinition('{"siteId":"s","lineId":"l","machines":[]}')).toMatchObject({ ok: false });
    expect(parseDefinition('{"siteId":"s","lineId":"l","machines":[{"machineId":"m"}]}')).toMatchObject({ ok: false });
  });

  it('accepts a line with machines that name a process', () => {
    const parsed = parseDefinition('{"siteId":"s","lineId":"l","machines":[{"machineId":"m","process":"print","cycleSec":3}]}');
    expect(parsed.ok).toBe(true);
  });

  it('rebuilds a definition from a row, keeping declared addresses', () => {
    const def = definitionOf({ ...row('s', 'l'), machines: [{ machineId: 'm1', process: 'print', role: 'r', address: 'addr-1', addressing: 'declared' }] });
    expect(def).toEqual({ siteId: 's', fleetId: 'l', machines: [{ machineId: 'm1', process: 'print', address: 'addr-1' }] });
  });
});
