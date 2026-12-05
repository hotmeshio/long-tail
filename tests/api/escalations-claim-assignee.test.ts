import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/escalation');
vi.mock('../../services/user', async (importActual) => ({
  ...(await importActual<typeof import('../../services/user')>()),
  hasGlobalEscalationAccess: vi.fn(async () => false),
  getUserRoles: vi.fn(async () => []),
  getUserByExternalId: vi.fn(async () => null),
}));

import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { claimEscalation } from '../../api/escalations/claim';

const byId = vi.mocked(escalationService.claimAssertedById);
const plainClaim = vi.mocked(escalationService.claimEscalation);
const getRow = vi.mocked(escalationService.getEscalation);
const global = vi.mocked(userService.hasGlobalEscalationAccess);
const roles = vi.mocked(userService.getUserRoles);
const byExternalId = vi.mocked(userService.getUserByExternalId);

const AUTH = { userId: 'broker-uuid' };
const ID = '44444444-4444-4444-8444-444444444444';
const role = (name: string, write: 'all' | 'self') => ({ role: name, type: 'member', read_scope: 'all', write_scope: write }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  global.mockResolvedValue(false);
  roles.mockResolvedValue([]);
  byExternalId.mockResolvedValue(null);
});

describe('claimEscalation with assignee or metadata', () => {
  it('claims for the assignee in one guarded write over the caller’s write-all roles', async () => {
    roles.mockResolvedValue([role('print-need', 'all'), role('audit', 'self')]);
    byExternalId.mockResolvedValue({ id: 'printer-uuid' } as any);
    byId.mockResolvedValue({ escalation: { id: ID } as any, isExtension: false });
    const result = await claimEscalation({ id: ID, durationMinutes: 5, assignee: 'printer-7', metadata: { printer: 'P-7' } }, AUTH);
    expect(result).toEqual({ status: 200, data: { escalation: { id: ID }, isExtension: false } });
    expect(byExternalId).toHaveBeenCalledWith('printer-7');
    expect(byId).toHaveBeenCalledWith(ID, 'printer-uuid', 5, { printer: 'P-7' }, ['print-need']);
    expect(getRow).not.toHaveBeenCalled();
    expect(plainClaim).not.toHaveBeenCalled();
  });

  it('claims for the caller when only metadata is given', async () => {
    global.mockResolvedValue(true);
    byId.mockResolvedValue({ escalation: { id: ID } as any, isExtension: false });
    await claimEscalation({ id: ID, metadata: { lane: 2 } }, AUTH);
    expect(byId).toHaveBeenCalledWith(ID, 'broker-uuid', undefined, { lane: 2 }, null);
  });

  it('is 409 when the row is not claimable, without naming the assignee id', async () => {
    global.mockResolvedValue(true);
    byExternalId.mockResolvedValue({ id: 'printer-uuid' } as any);
    byId.mockResolvedValue(null);
    const result = await claimEscalation({ id: ID, assignee: 'printer-7' }, AUTH);
    expect(result).toEqual({ status: 409, error: 'Escalation not available for claim' });
  });

  it('is 404 for an assignee that does not exist, before any claim', async () => {
    const result = await claimEscalation({ id: ID, assignee: 'nobody' }, AUTH);
    expect(result.status).toBe(404);
    expect(byId).not.toHaveBeenCalled();
  });

  it('a caller with no write-all role claims nothing', async () => {
    roles.mockResolvedValue([role('print-need', 'self')]);
    byId.mockResolvedValue(null);
    const result = await claimEscalation({ id: ID, metadata: { lane: 2 } }, AUTH);
    expect(byId).toHaveBeenCalledWith(ID, 'broker-uuid', undefined, { lane: 2 }, []);
    expect(result.status).toBe(409);
  });

  it('is 500 with the message when the claim throws', async () => {
    global.mockResolvedValue(true);
    byId.mockRejectedValue(new Error('pool closed'));
    expect(await claimEscalation({ id: ID, metadata: {} }, AUTH)).toEqual({ status: 500, error: 'pool closed' });
  });
});

describe('claimEscalation without assignee or metadata', () => {
  it('takes the existing path', async () => {
    global.mockResolvedValue(true);
    getRow.mockResolvedValue({ id: ID, role: 'print-need', assigned_to: null } as any);
    plainClaim.mockResolvedValue({ escalation: { id: ID } as any, isExtension: false });
    const result = await claimEscalation({ id: ID, durationMinutes: 10 }, AUTH);
    expect(result).toEqual({ status: 200, data: { escalation: { id: ID }, isExtension: false } });
    expect(plainClaim).toHaveBeenCalledWith(ID, 'broker-uuid', 10);
    expect(byId).not.toHaveBeenCalled();
  });

  it('is 404 for a missing row, as before', async () => {
    getRow.mockResolvedValue(null as any);
    expect((await claimEscalation({ id: ID }, AUTH)).status).toBe(404);
    expect(byId).not.toHaveBeenCalled();
  });
});
