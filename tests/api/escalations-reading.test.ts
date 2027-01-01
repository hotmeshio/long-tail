import { describe, it, expect } from 'vitest';

import { readingError, readingOutcome } from '../../api/escalations/reading';
import { RELEASE_READING_MAX_BYTES } from '../../modules/defaults';

describe('release reading shape', () => {
  it('accepts a payload, evidence or a note', () => {
    expect(readingError({ payload: { ok: true } })).toBeNull();
    expect(readingError({ evidence: [{ quote: 'x' }] })).toBeNull();
    expect(readingError({ note: 'handed back' })).toBeNull();
  });

  it('names the problem', () => {
    expect(readingError('x')).toBe('reading must be an object');
    expect(readingError({})).toBe('reading needs a payload, evidence or a note');
    expect(readingError({ note: 'x', score: 1 })).toBe('reading has unknown key(s): score');
    expect(readingError({ payload: [1] })).toBe('reading.payload must be an object');
    expect(readingError({ note: 3 })).toBe('reading.note must be text');
    expect(readingError({ note: 'x'.repeat(RELEASE_READING_MAX_BYTES) })).toMatch(/exceeds/);
  });
});

describe('reading_outcome at resolve', () => {
  const metadata = { reading: { payload: { decision: 'approve', code: 'A1' } } };

  it('agreed when the resolution carries every proposed value', () => {
    expect(readingOutcome(metadata, { decision: 'approve', code: 'A1', extra: 1 })).toEqual({ reading_outcome: 'agreed' });
  });

  it('overridden when any proposed value differs or is missing', () => {
    expect(readingOutcome(metadata, { decision: 'reject', code: 'A1' })).toEqual({ reading_outcome: 'overridden' });
    expect(readingOutcome(metadata, { decision: 'approve' })).toEqual({ reading_outcome: 'overridden' });
  });

  it('nothing is stamped without a reading payload', () => {
    expect(readingOutcome(null, { decision: 'approve' })).toEqual({});
    expect(readingOutcome({ orderId: 'x' }, {})).toEqual({});
    expect(readingOutcome({ reading: { note: 'no answer' } }, {})).toEqual({});
  });
});
