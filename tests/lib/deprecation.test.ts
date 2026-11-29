import { describe, it, expect, vi, beforeEach } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('../../lib/logger', () => ({ loggerRegistry: { warn } }));

import {
  DEPRECATION_HEADER, GONE_STATUS, LINK_HEADER, resetDeprecationWarnings, sendGone, successorLink, warnDeprecatedOnce,
} from '../../lib/deprecation';

beforeEach(() => {
  warn.mockClear();
  resetDeprecationWarnings();
});

describe('deprecation', () => {
  it('names the standard headers and a successor link', () => {
    expect(DEPRECATION_HEADER).toBe('Deprecation');
    expect(LINK_HEADER).toBe('Link');
    expect(successorLink('/api/maintenance/retention')).toBe('</api/maintenance/retention>; rel="successor-version"');
  });

  it('warns once per key per process', () => {
    warnDeprecatedOnce('dba:prune', 'use retention', { route: 'prune' });
    warnDeprecatedOnce('dba:prune', 'use retention', { route: 'prune' });
    warnDeprecatedOnce('dba:deploy', 'use retention');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith('use retention', { deprecated: 'dba:prune', route: 'prune' });
  });

  it('answers a retired route with 410 and a link to its successor', () => {
    const json = vi.fn();
    const res = { setHeader: vi.fn(), status: vi.fn(() => ({ json })) };
    sendGone(res, '/api/maintenance/retention', 'retired');
    expect(res.setHeader).toHaveBeenCalledWith('Link', '</api/maintenance/retention>; rel="successor-version"');
    expect(res.status).toHaveBeenCalledWith(GONE_STATUS);
    expect(GONE_STATUS).toBe(410);
    expect(json).toHaveBeenCalledWith({ error: 'retired', successor: '/api/maintenance/retention' });
  });
});
