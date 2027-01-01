import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/db', () => ({ getPool: () => ({ query }) }));

import { config } from '../../../modules/config';
import {
  LOCKED_FACETS_MAX, getLockedFacets, invalidateLockedFacets, lockedFacetsError, lockedFacetsMode,
} from '../../../services/role/locked-facets';

const MODE = config.LT_LOCKED_FACETS;

beforeEach(() => {
  query.mockReset();
  invalidateLockedFacets();
});
afterEach(() => { (config as any).LT_LOCKED_FACETS = MODE; });

describe('properties.locked_facets', () => {
  it('accepts a list of metadata keys, or nothing', () => {
    expect(lockedFacetsError(undefined)).toBeNull();
    expect(lockedFacetsError(null)).toBeNull();
    expect(lockedFacetsError([])).toBeNull();
    expect(lockedFacetsError(['orderId', 'patient_id'])).toBeNull();
  });

  it('names the problem', () => {
    expect(lockedFacetsError('orderId')).toMatch(/must be an array/);
    expect(lockedFacetsError(['order-id'])).toMatch(/metadata keys/);
    expect(lockedFacetsError([3])).toMatch(/metadata keys/);
    expect(lockedFacetsError(['a', 'a'])).toMatch(/must not repeat/);
    expect(lockedFacetsError(Array.from({ length: LOCKED_FACETS_MAX + 1 }, (_, i) => `k${i}`))).toMatch(/at most/);
  });
});

describe('LT_LOCKED_FACETS', () => {
  it('defaults to enforce and accepts report-only', () => {
    expect(lockedFacetsMode()).toBe('enforce');
    (config as any).LT_LOCKED_FACETS = 'report-only';
    expect(lockedFacetsMode()).toBe('report-only');
  });

  it('throws on an unknown value', () => {
    (config as any).LT_LOCKED_FACETS = 'on';
    expect(() => lockedFacetsMode()).toThrow(/LT_LOCKED_FACETS/);
  });
});

describe('getLockedFacets', () => {
  it('maps roles to their keys, skipping unusable and empty declarations', async () => {
    query.mockResolvedValue({ rows: [
      { role: 'intake', locked_facets: ['orderId'] },
      { role: 'broken', locked_facets: ['bad-key'] },
      { role: 'empty', locked_facets: [] },
    ] });
    expect(await getLockedFacets()).toEqual(new Map([['intake', ['orderId']]]));
  });

  it('caches until a role write invalidates it', async () => {
    query.mockResolvedValue({ rows: [] });
    await getLockedFacets();
    await getLockedFacets();
    expect(query).toHaveBeenCalledTimes(1);
    invalidateLockedFacets();
    await getLockedFacets();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
