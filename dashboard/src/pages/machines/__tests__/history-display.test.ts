import { describe, it, expect } from 'vitest';
import { aggregateLine, kindOf, outcomeOf } from '../history-display';

const record = (patch: Record<string, unknown>) => ({ type: 'machine-watch', subtype: 'printing', status: 'resolved', resolver_payload: null, metadata: null, ...patch }) as any;

describe('history display', () => {
  it('says how an escalation ended: what woke a watch, a receipt, a reply, or its status', () => {
    expect(outcomeOf(record({ resolver_payload: JSON.stringify({ matched: 'on:finished' }) }))).toBe('on:finished');
    expect(outcomeOf(record({ resolver_payload: { received: true } }))).toBe('received');
    expect(outcomeOf(record({ resolver_payload: JSON.stringify({ received: false, errorCode: 'no-reply' }) }))).toBe('no-reply');
    expect(outcomeOf(record({ resolver_payload: JSON.stringify({ status: 'accepted' }) }))).toBe('accepted');
    expect(outcomeOf(record({ status: 'pending' }))).toBe('open');
    expect(outcomeOf(record({ status: 'cancelled' }))).toBe('cancelled');
  });

  it('names the kind by type and subtype', () => {
    expect(kindOf(record({}))).toBe('machine-watch · printing');
    expect(kindOf(record({ type: 'handoff', subtype: 'handoff' }))).toBe('handoff');
  });

  it('reads the values a watch kept, from its resolution or its metadata', () => {
    expect(aggregateLine(record({ resolver_payload: JSON.stringify({ aggregate: { percent: 98, peakBedC: 61 } }) }))).toBe('percent 98 · peakBedC 61');
    expect(aggregateLine(record({ status: 'pending', metadata: { aggregate: { percent: 33 } } }))).toBe('percent 33');
    expect(aggregateLine(record({}))).toBe('');
  });
});
