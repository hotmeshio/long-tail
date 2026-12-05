import { describe, it, expect } from 'vitest';
import { countsLine, failuresLine, holdersOf, isBackingOff } from '../broker-display';
import { broker } from './fixtures';

describe('broker-display', () => {
  it('writes the last counts on one line', () => {
    expect(countsLine({ matched: 3, skipped: 1 })).toBe('matched 3 · skipped 1');
    expect(countsLine({})).toBe('');
  });

  it('words failed passes and stays empty after a good pass', () => {
    expect(failuresLine(broker('a'))).toBe('');
    expect(failuresLine(broker('a', { consecutive_failures: 1 }))).toBe('1 failed pass');
    expect(failuresLine(broker('a', { consecutive_failures: 4 }))).toBe('4 failed passes');
  });

  it('reads backing off from the state', () => {
    expect(isBackingOff(broker('a', { state: 'backing-off' }))).toBe(true);
    expect(isBackingOff(broker('a', { state: 'running' }))).toBe(false);
  });

  it('names each holder once, sorted', () => {
    const brokers = [broker('a', { holder: 'app-2' }), broker('b'), broker('c', { holder: 'app-2' })];
    expect(holdersOf(brokers)).toEqual(['app-1', 'app-2']);
  });
});
