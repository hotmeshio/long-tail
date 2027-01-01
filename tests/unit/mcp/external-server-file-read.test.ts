import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../services/domain', () => ({
  getDomainIndex: vi.fn(async () => null),
  getDomainDictionary: vi.fn(async () => null),
}));

import { createUnifiedMcpServer } from '../../../services/mcp/external-server';
import { MEMBER_CAPABILITIES, accessFor } from '../../helpers/capability-sets';

async function lists(exposure?: { escalationFileRead?: boolean }): Promise<boolean> {
  const server = await createUnifiedMcpServer(accessFor(MEMBER_CAPABILITIES), exposure);
  return 'read_escalation_file' in (server as any)._registeredTools;
}

describe('/mcp read_escalation_file exposure', () => {
  it('is not listed unless the deployment turns it on', async () => {
    expect(await lists()).toBe(false);
    expect(await lists({ escalationFileRead: false })).toBe(false);
  });

  it('is listed to a member once turned on', async () => {
    expect(await lists({ escalationFileRead: true })).toBe(true);
  });
});
