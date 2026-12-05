import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/escalation');
vi.mock('../../api/escalations/resolve', () => ({ resolveBySignalKey: vi.fn() }));
vi.mock('../../services/user', async (importActual) => ({
  ...(await importActual<typeof import('../../services/user')>()),
  hasGlobalEscalationAccess: vi.fn(async () => true),
  getUserRoles: vi.fn(async () => []),
  getUserByExternalId: vi.fn(async () => ({ id: 'printer-uuid' })),
}));

import * as escalationService from '../../services/escalation';
import * as userService from '../../services/user';
import { resolveBySignalKey } from '../../api/escalations/resolve';
import { bindEscalations, BIND_HOLD_MINUTES, BIND_MISS } from '../../api/escalations/bind';

const hold = vi.mocked(escalationService.claimAssertedById);
const release = vi.mocked(escalationService.releaseEscalation);
const resolve = vi.mocked(resolveBySignalKey);
const byExternalId = vi.mocked(userService.getUserByExternalId);

const AUTH = { userId: 'broker-uuid' };
const NEED = '44444444-4444-4444-8444-444444444444';
const input = () => ({
  need: { id: NEED, metadata: { printer: 'P-7' } },
  offer: { signalKey: 'offer-P-7', payload: { gcode: 's3://plate.gcode' } },
  assignee: 'printer-7',
});
const held = (isExtension = false) => ({ escalation: { id: NEED, assigned_to: 'printer-uuid' } as any, isExtension });

beforeEach(() => {
  vi.clearAllMocks();
  byExternalId.mockResolvedValue({ id: 'printer-uuid' } as any);
});

describe('bindEscalations', () => {
  it('holds the need for the provider, then resolves the offer with the need’s id', async () => {
    hold.mockResolvedValue(held());
    resolve.mockResolvedValue({ status: 200, data: { signaled: true } });
    const result = await bindEscalations(input(), AUTH);
    expect(result).toEqual({ status: 200, data: { bound: true, need: held().escalation, offer: { signaled: true } } });
    expect(hold).toHaveBeenCalledWith(NEED, 'printer-uuid', BIND_HOLD_MINUTES, { printer: 'P-7' }, null);
    expect(resolve).toHaveBeenCalledWith(
      { signalKey: 'offer-P-7', resolverPayload: { gcode: 's3://plate.gcode', needId: NEED } }, AUTH,
    );
    expect(hold.mock.invocationCallOrder[0]).toBeLessThan(resolve.mock.invocationCallOrder[0]);
    expect(release).not.toHaveBeenCalled();
  });

  it('holds for the declared minutes', async () => {
    hold.mockResolvedValue(held());
    resolve.mockResolvedValue({ status: 200, data: {} });
    await bindEscalations({ ...input(), need: { id: NEED, holdMinutes: 2 } }, AUTH);
    expect(hold).toHaveBeenCalledWith(NEED, 'printer-uuid', 2, undefined, null);
  });

  it('reports need-taken when another caller holds the need, and leaves the offer alone', async () => {
    hold.mockResolvedValue(null);
    expect(await bindEscalations(input(), AUTH)).toEqual({ status: 200, data: { bound: false, reason: BIND_MISS.NEED_TAKEN } });
    expect(resolve).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('reports need-taken when the provider already holds it, keeping that hold', async () => {
    hold.mockResolvedValue(held(true));
    expect(await bindEscalations(input(), AUTH)).toEqual({ status: 200, data: { bound: false, reason: BIND_MISS.NEED_TAKEN } });
    expect(resolve).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it.each([404, 409])('gives the hold back quietly and reports offer-gone on a %i', async (status) => {
    hold.mockResolvedValue(held());
    resolve.mockResolvedValue({ status, error: 'gone' });
    expect(await bindEscalations(input(), AUTH)).toEqual({ status: 200, data: { bound: false, reason: BIND_MISS.OFFER_GONE } });
    expect(release).toHaveBeenCalledWith(NEED, 'printer-uuid', { quiet: true });
  });

  it('gives the hold back and passes on any other resolve failure', async () => {
    hold.mockResolvedValue(held());
    resolve.mockResolvedValue({ status: 422, error: 'payload does not match the schema' });
    expect(await bindEscalations(input(), AUTH)).toEqual({ status: 422, error: 'payload does not match the schema' });
    expect(release).toHaveBeenCalledWith(NEED, 'printer-uuid', { quiet: true });
  });

  it('is 404 for an unknown assignee, before any write', async () => {
    byExternalId.mockResolvedValue(null as any);
    expect((await bindEscalations(input(), AUTH)).status).toBe(404);
    expect(hold).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    ['need.id is required', { need: {} }],
    ['offer.signalKey is required', { offer: { payload: {} } }],
    ['offer.payload is required', { offer: { signalKey: 'offer-P-7' } }],
    ['assignee is required', { assignee: '' }],
  ])('is 400: %s', async (error, patch) => {
    expect(await bindEscalations({ ...input(), ...patch } as any, AUTH)).toEqual({ status: 400, error });
    expect(hold).not.toHaveBeenCalled();
  });

  it('is 400 on an empty body', async () => {
    expect((await bindEscalations({} as any, AUTH)).status).toBe(400);
  });

  it('is 500 with the message when a write throws', async () => {
    hold.mockRejectedValue(new Error('pool closed'));
    expect(await bindEscalations(input(), AUTH)).toEqual({ status: 500, error: 'pool closed' });
  });
});
