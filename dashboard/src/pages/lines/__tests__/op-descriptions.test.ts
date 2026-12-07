import { describe, it, expect } from 'vitest';
import { OP_DESCRIPTIONS, protocolDescription } from '../op-descriptions';

describe('protocolDescription', () => {
  it('describes each command of the line protocol', () => {
    for (const op of ['start', 'stop', 'pause', 'resume', 'changeover', 'cancel', 'snapshot']) {
      expect(protocolDescription(op)).toBe(OP_DESCRIPTIONS[op]);
      expect(protocolDescription(op)).toMatch(/\.$/);
    }
  });

  it('describes a protocol command whose args declare no description', () => {
    expect(protocolDescription('cancel', { type: 'object' })).toBe(OP_DESCRIPTIONS.cancel);
    expect(protocolDescription('cancel', { type: 'object', description: '' })).toBe(OP_DESCRIPTIONS.cancel);
  });

  it('leaves the telling to an op that declares its own description', () => {
    expect(protocolDescription('pause', { type: 'object', description: 'Hold the print.' })).toBeNull();
  });

  it('has nothing to say about an op the protocol does not name', () => {
    expect(protocolDescription('chamber-light')).toBeNull();
    expect(protocolDescription('', undefined)).toBeNull();
  });
});
