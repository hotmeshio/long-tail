import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/escalations', () => ({
  claimEscalation: vi.fn(),
  resolveEscalation: vi.fn(),
  accumulateItem: vi.fn(),
  createEscalation: vi.fn(),
  getEscalationItems: vi.fn(),
  listEscalations: vi.fn(),
}));

import * as escalationApi from '../../../api/escalations';
import { ApiLineEscalations } from '../../../services/machines/gateway/api-escalations';
import { CONTROLLER } from '../../../services/machines/gateway/actions';

const create = vi.mocked(escalationApi.createEscalation);
const items = vi.mocked(escalationApi.getEscalationItems);
const list = vi.mocked(escalationApi.listEscalations);
const claim = vi.mocked(escalationApi.claimEscalation);
const resolve = vi.mocked(escalationApi.resolveEscalation);
const accumulate = vi.mocked(escalationApi.accumulateItem);
const EXPIRED = { status: 409, error: 'Your claim has expired', data: { error: 'Your claim has expired', outcome: 'claim-expired' } } as any;
const lt = new ApiLineEscalations(() => 'controller-user');
const ROW = { type: 'machine-request', role: 'press', signal_key: 'k-1' } as any;

beforeEach(() => vi.clearAllMocks());

describe('ApiLineEscalations', () => {
  it('a create returns the row status and creation time, so a held key reads as the row it is', async () => {
    const created_at = new Date('2026-11-10T08:00:00Z');
    create.mockResolvedValue({ status: 200, data: { id: 'esc-1', status: 'resolved', created_at } } as any);
    expect(await lt.create(CONTROLLER, ROW)).toEqual({ id: 'esc-1', status: 'resolved', created_at: created_at.toISOString() });
  });

  it('a new row carries its pending status', async () => {
    create.mockResolvedValue({ status: 201, data: { id: 'esc-2', status: 'pending', created_at: '2026-11-10T08:00:00.000Z' } } as any);
    expect(await lt.create(CONTROLLER, ROW)).toMatchObject({ id: 'esc-2', status: 'pending' });
  });

  it('lists the newest resolved rows matching the line, as the controller', async () => {
    list.mockResolvedValue({ status: 200, data: { escalations: [{ id: 'esc-3' }], total: 1 } } as any);
    expect(await lt.listEnded({ type: 'handoff', facets: { siteId: 's1' }, limit: 10 })).toEqual([{ id: 'esc-3' }]);
    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      type: 'handoff', status: 'resolved', limit: 10, facets: { siteId: 's1' }, orderBy: [{ field: 'created_at', direction: 'desc' }],
    }), { userId: 'controller-user' });
  });

  it('a refused list of ended rows throws', async () => {
    list.mockResolvedValue({ status: 500, error: 'boom' } as any);
    await expect(lt.listEnded({ type: 'handoff', limit: 10 })).rejects.toThrow(/500/);
  });

  it('a refused create throws', async () => {
    create.mockResolvedValue({ status: 409, error: 'signal_key is held by another row' } as any);
    await expect(lt.create(CONTROLLER, ROW)).rejects.toThrow(/409/);
  });

  it('items carry who added them', async () => {
    items.mockResolvedValue({ status: 200, data: { items: [{ itemKey: 'answer', payload: { args: {} }, actor: 'user-7' }, { itemKey: 'x' }] } } as any);
    expect(await lt.items('esc-1')).toEqual([
      { itemKey: 'answer', payload: { args: {} }, actor: 'user-7' },
      { itemKey: 'x', payload: {} },
    ]);
  });

  it('a row that holds no items reads as none', async () => {
    items.mockResolvedValue({ status: 400, error: 'Escalation holds no items' } as any);
    expect(await lt.items('esc-1')).toEqual([]);
  });

  it('a resolve refused on its own lapsed claim, as on a long watch, claims again and resolves', async () => {
    resolve.mockResolvedValueOnce(EXPIRED).mockResolvedValueOnce({ status: 200, data: {} } as any);
    claim.mockResolvedValue({ status: 200, data: {} } as any);
    expect(await lt.resolve('press-01', 'w1', { matched: 'on:started' })).toEqual({ outcome: 'done' });
    expect(claim).toHaveBeenCalledWith({ id: 'w1', durationMinutes: 60 }, { userId: 'controller-user' });
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('an accumulate on a lapsed claim claims again; a claim taken by someone else leaves the refusal as it was', async () => {
    accumulate.mockResolvedValueOnce(EXPIRED).mockResolvedValueOnce({ status: 200, data: {} } as any);
    claim.mockResolvedValueOnce({ status: 200, data: {} } as any);
    expect((await lt.accumulate('press-01', 'w1', 'started:J1', {})).outcome).toBe('done');
    resolve.mockResolvedValueOnce(EXPIRED);
    claim.mockResolvedValueOnce({ status: 409, error: 'claimed by another user' } as any);
    expect(await lt.resolve('press-01', 'w2', {})).toMatchObject({ outcome: 'already', status: 409 });
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
