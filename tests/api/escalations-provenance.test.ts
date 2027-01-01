import { describe, it, expect } from 'vitest';

import { stampResolution } from '../../api/escalations/provenance';

const PERSON = { userId: 'person-1' };
const BOT = { userId: 'bot-1', principalType: 'bot', keyId: 'key-1' };

describe('resolution provenance', () => {
  it('a person gets resolved_by only, as before', () => {
    expect(stampResolution({ note: 'x' }, PERSON)).toEqual({ note: 'x', resolved_by: 'person-1' });
    expect(stampResolution(undefined, PERSON)).toEqual({ resolved_by: 'person-1' });
  });

  it('a bot key adds the principal and its key id', () => {
    expect(stampResolution({ note: 'x' }, BOT))
      .toEqual({ note: 'x', resolved_by: 'bot-1', resolved_principal: 'bot', resolved_key_id: 'key-1' });
  });

  it('a bot with no key id records the principal only', () => {
    expect(stampResolution({}, { userId: 'bot-1', principalType: 'bot' }))
      .toEqual({ resolved_by: 'bot-1', resolved_principal: 'bot' });
  });

  it('the server owns the stamp: a caller cannot set or forge it', () => {
    const forged = { resolved_by: 'someone', resolved_principal: 'bot', resolved_key_id: 'k', keep: 1 };
    expect(stampResolution(forged, PERSON)).toEqual({ keep: 1, resolved_by: 'person-1' });
    expect(stampResolution(forged, BOT)).toMatchObject({ resolved_by: 'bot-1', resolved_key_id: 'key-1' });
  });

  it('an OAuth client is not a bot', () => {
    expect(stampResolution({}, { userId: 'u1', principalType: 'oauth' })).toEqual({ resolved_by: 'u1' });
  });
});
