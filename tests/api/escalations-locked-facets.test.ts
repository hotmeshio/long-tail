import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const locked = vi.hoisted(() => ({ map: new Map<string, string[]>() }));
vi.mock('../../services/role/locked-facets', async (io) => ({
  ...(await io<typeof import('../../services/role/locked-facets')>()),
  getLockedFacets: vi.fn(async () => locked.map),
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock('../../lib/logger', () => ({ loggerRegistry: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { config } from '../../modules/config';
import {
  patchTouchesLockedFacets, refuseLockedFacets, refuseLockedFacetsOnSelection,
} from '../../api/escalations/locked-facets';

const ROW = { id: 'e1', role: 'intake', metadata: { orderId: 'A1', companyId: 'c1' } };

beforeEach(() => {
  locked.map = new Map([['intake', ['orderId', 'patientId']]]);
  warn.mockReset();
});
afterEach(() => { (config as any).LT_LOCKED_FACETS = 'enforce'; });

describe('refuseLockedFacets (by row)', () => {
  it('no role declaring locked facets changes nothing', async () => {
    locked.map = new Map();
    expect(await refuseLockedFacets({ orderId: 'B2' }, [ROW])).toBeNull();
  });

  it('a patch may repeat the value the row has', async () => {
    expect(await refuseLockedFacets({ orderId: 'A1', note: 'x' }, [ROW])).toBeNull();
  });

  it('a row that lacks a locked key takes it', async () => {
    expect(await refuseLockedFacets({ patientId: 'p9' }, [ROW])).toBeNull();
  });

  it('a patch that changes a locked key answers 422 naming the key', async () => {
    const result = await refuseLockedFacets({ orderId: 'B2' }, [ROW]);
    expect(result).toMatchObject({ status: 422, code: 'locked_facet', data: { key: 'orderId', role: 'intake' } });
    expect(result!.error).toBe('metadata.orderId is locked on role "intake" and cannot change');
  });

  it('keys the role does not lock, and rows of other roles, are free', async () => {
    expect(await refuseLockedFacets({ companyId: 'c2' }, [ROW])).toBeNull();
    expect(await refuseLockedFacets({ orderId: 'B2' }, [{ ...ROW, role: 'packing' }])).toBeNull();
  });

  it('report-only lets the patch through and logs it', async () => {
    (config as any).LT_LOCKED_FACETS = 'report-only';
    expect(await refuseLockedFacets({ orderId: 'B2' }, [ROW])).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('metadata.orderId is locked'));
  });
});

describe('refuseLockedFacetsOnSelection (by facet)', () => {
  it('a locked key pinned by the selection to the same value passes', async () => {
    expect(await refuseLockedFacetsOnSelection({ orderId: 'A1' }, { orderId: 'A1' }, null)).toBeNull();
  });

  it('a locked key the selection does not pin answers 422', async () => {
    const result = await refuseLockedFacetsOnSelection({ orderId: 'A1' }, { companyId: 'c1' }, null);
    expect(result).toMatchObject({ status: 422, data: { key: 'orderId' } });
  });

  it('only roles the write can reach count', async () => {
    expect(await refuseLockedFacetsOnSelection({ orderId: 'A1' }, {}, ['packing'])).toBeNull();
    expect(await refuseLockedFacetsOnSelection({ orderId: 'A1' }, {}, ['intake'])).toMatchObject({ status: 422 });
  });
});

describe('patchTouchesLockedFacets', () => {
  it('is true only when a patch names a locked key', async () => {
    expect(await patchTouchesLockedFacets({ orderId: 'x' })).toBe(true);
    expect(await patchTouchesLockedFacets({ note: 'x' })).toBe(false);
    expect(await patchTouchesLockedFacets(undefined)).toBe(false);
  });
});
