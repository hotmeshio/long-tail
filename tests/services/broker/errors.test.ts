import { describe, it, expect } from 'vitest';

import { BrokerRequestError } from '../../../services/broker/errors';

describe('BrokerRequestError', () => {
  it('carries its status and message', () => {
    const err = new BrokerRequestError(404, 'broker "feed" is not declared on this container');
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ name: 'BrokerRequestError', status: 404, message: 'broker "feed" is not declared on this container' });
  });

  it('keeps the error it wraps as its cause', () => {
    const lost = new Error('broker "feed" stopped running on this container');
    expect(new BrokerRequestError(409, lost.message, { cause: lost }).cause).toBe(lost);
  });

  it('has no cause when none is given', () => {
    expect(new BrokerRequestError(504, 'late').cause).toBeUndefined();
  });
});
