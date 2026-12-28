import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../services/escalation', () => ({
  getEscalationScopeRows: vi.fn(),
  bulkEscalateToRole: vi.fn(),
}));

vi.mock('../../../services/user', () => ({ hasRole: vi.fn(), getRoleScope: vi.fn() }));
vi.mock('../../../services/role', () => ({ canEscalateTo: vi.fn() }));

vi.mock('../../../api/escalations/helpers', () => ({
  validateIds: (ids: unknown) => Array.isArray(ids) && ids.length > 0,
  checkBulkPermission: vi.fn(),
  publishBulkClaimEvents: vi.fn(),
  publishBulkReassignEvents: vi.fn(),
  publishBulkReleaseEvents: vi.fn(),
  hasGlobalEscalationAccess: vi.fn(),
}));

vi.mock('../../../workers', () => ({ createClient: vi.fn() }));
vi.mock('../../../services/task', () => ({ getTask: vi.fn(), createTask: vi.fn() }));
vi.mock('../../../modules/defaults', () => ({ JOB_EXPIRE_SECS: 3600 }));

import * as svc from '../../../services/escalation';
import * as roleService from '../../../services/role';
import { checkBulkPermission, publishBulkReassignEvents } from '../../../api/escalations/helpers';
import { bulkEscalate } from '../../../api/escalations/bulk';

const mockRows = vi.mocked(svc.getEscalationScopeRows);
const mockMove = vi.mocked(svc.bulkEscalateToRole);
const mockCanEscalate = vi.mocked(roleService.canEscalateTo);
const mockPermission = vi.mocked(checkBulkPermission);
const mockPublish = vi.mocked(publishBulkReassignEvents);

const AUTH = { userId: 'lead-1' };
const IDS = ['e1', 'e2', 'e3'];
const SOURCE = 'reviewer';
const OTHER_SOURCE = 'finisher';
const TARGET = 'manager';
const rows = (...roles: string[]) => roles.map((role, i) => ({ id: IDS[i], role })) as any;

beforeEach(() => {
  vi.clearAllMocks();
  mockPermission.mockResolvedValue({ allowed: true } as any);
  mockRows.mockResolvedValue(rows(SOURCE, SOURCE, SOURCE));
  mockCanEscalate.mockResolvedValue(true);
  mockMove.mockResolvedValue(IDS.length);
});

describe('bulkEscalate: the target takes the single escalate check', () => {
  it('moves the rows when the caller may escalate from their role to the target', async () => {
    const res = await bulkEscalate({ ids: IDS, targetRole: TARGET }, AUTH);
    expect(res).toEqual({ status: 200, data: { updated: IDS.length } });
    expect(mockMove).toHaveBeenCalledWith(IDS, TARGET);
    expect(mockPublish).toHaveBeenCalled();
  });

  it('checks each departing role once, against the caller', async () => {
    await bulkEscalate({ ids: IDS, targetRole: TARGET }, AUTH);
    expect(mockCanEscalate).toHaveBeenCalledTimes(1);
    expect(mockCanEscalate).toHaveBeenCalledWith(AUTH.userId, SOURCE, TARGET);
  });

  it('refuses a target the caller may not escalate to and moves nothing', async () => {
    mockCanEscalate.mockResolvedValue(false);
    const res = await bulkEscalate({ ids: IDS, targetRole: TARGET }, AUTH);
    expect(res.status).toBe(403);
    expect(mockMove).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('refuses the whole batch when one departing role has no path to the target', async () => {
    mockRows.mockResolvedValue(rows(SOURCE, OTHER_SOURCE, SOURCE));
    mockCanEscalate.mockImplementation(async (_user, source) => source === SOURCE);
    const res = await bulkEscalate({ ids: IDS, targetRole: TARGET }, AUTH);
    expect(res.status).toBe(403);
    expect(mockCanEscalate).toHaveBeenCalledWith(AUTH.userId, OTHER_SOURCE, TARGET);
    expect(mockMove).not.toHaveBeenCalled();
  });

  it('stops at the bulk permission check before reading any row', async () => {
    mockPermission.mockResolvedValue({ allowed: false, status: 403, error: 'Insufficient permissions' } as any);
    const res = await bulkEscalate({ ids: IDS, targetRole: TARGET }, AUTH);
    expect(res.status).toBe(403);
    expect(mockRows).not.toHaveBeenCalled();
    expect(mockCanEscalate).not.toHaveBeenCalled();
  });

  it('refuses missing ids or target before any lookup', async () => {
    expect((await bulkEscalate({ ids: [], targetRole: TARGET }, AUTH)).status).toBe(400);
    expect((await bulkEscalate({ ids: IDS, targetRole: '' }, AUTH)).status).toBe(400);
    expect(mockPermission).not.toHaveBeenCalled();
  });
});
