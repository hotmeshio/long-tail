import { describe, it, expect, vi, beforeEach } from 'vitest';

// A role's locked facets are validated where the role is written.
vi.mock('../../services/role', () => ({
  updateRoleMetadata: vi.fn(),
  listDistinctRoles: vi.fn(async () => []),
}));

import * as roleService from '../../services/role';
import { updateRole } from '../../api/roles';

const update = vi.mocked(roleService.updateRoleMetadata);

beforeEach(() => {
  vi.clearAllMocks();
  update.mockResolvedValue({ role: 'intake' } as any);
});

describe('updateRole — properties.locked_facets', () => {
  it('a list of metadata keys is written', async () => {
    const result = await updateRole({ role: 'intake', properties: { locked_facets: ['orderId', 'patientId'] } });
    expect(result.status).toBe(200);
    expect(update.mock.calls[0][1].properties).toEqual({ locked_facets: ['orderId', 'patientId'] });
  });

  it('an unusable list is a 400 naming the field, and nothing is written', async () => {
    const result = await updateRole({ role: 'intake', properties: { locked_facets: 'orderId' } });
    expect(result).toEqual({ status: 400, error: 'properties.locked_facets must be an array of metadata keys' });
    expect(update).not.toHaveBeenCalled();
  });

  it('a role without locked facets is untouched by the check', async () => {
    expect((await updateRole({ role: 'gluer', properties: { kiosk: true } })).status).toBe(200);
  });
});
