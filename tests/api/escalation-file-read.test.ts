import { describe, it, expect, vi, beforeEach } from 'vitest';

// readEscalationFile returns only a file the row names, to a reader of the row.

vi.mock('../../services/escalation', () => ({ getEscalation: vi.fn() }));
vi.mock('../../api/escalations/helpers', () => ({ assertReadAccess: vi.fn() }));
const storage = vi.hoisted(() => ({ getMetadata: vi.fn(), read: vi.fn() }));
vi.mock('../../lib/storage', () => ({ getStorageBackend: () => storage }));

import { readEscalationFile } from '../../api/escalations/files';
import * as escalationService from '../../services/escalation';
import { assertReadAccess } from '../../api/escalations/helpers';
import { config } from '../../modules/config';

const mockGet = vi.mocked(escalationService.getEscalation);
const mockRead = vi.mocked(assertReadAccess);
const AUTH = { userId: 'agent-1' } as any;
const ROW = { id: 'esc-1', role: 'intake', envelope: JSON.stringify({ files: [{ path: 'faxes/f-1.pdf', as: 'fax' }] }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(ROW as any);
  mockRead.mockResolvedValue(null);
  storage.getMetadata.mockResolvedValue({ size: 4 });
  storage.read.mockResolvedValue({ data: Buffer.from('%PDF'), size: 4 });
});

describe('readEscalationFile', () => {
  it('returns a named file as base64 with its name and type', async () => {
    const result = await readEscalationFile({ id: 'esc-1', file: 'fax' }, AUTH);
    expect(result).toEqual({ status: 200, data: {
      as: 'fax', name: 'f-1.pdf', contentType: 'application/pdf', size: 4, data: Buffer.from('%PDF').toString('base64'),
    } });
    expect(storage.read).toHaveBeenCalledWith('faxes/f-1.pdf');
  });

  it('a file the row does not name is a 404 and storage is never read', async () => {
    const result = await readEscalationFile({ id: 'esc-1', file: 'faxes/other.pdf' }, AUTH);
    expect(result).toEqual({ status: 404, error: 'No file "faxes/other.pdf" on this escalation' });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a caller who may not read the row gets its refusal', async () => {
    mockRead.mockResolvedValue({ status: 403, error: 'Forbidden' });
    expect(await readEscalationFile({ id: 'esc-1', file: 'fax' }, AUTH)).toEqual({ status: 403, error: 'Forbidden' });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a file over the cap is a 413 before it is read', async () => {
    storage.getMetadata.mockResolvedValue({ size: config.LT_MCP_ESCALATION_FILE_READ_MAX_BYTES + 1 });
    expect((await readEscalationFile({ id: 'esc-1', file: 'fax' }, AUTH)).status).toBe(413);
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a missing row is a 404', async () => {
    mockGet.mockResolvedValue(null);
    expect((await readEscalationFile({ id: 'nope', file: 'fax' }, AUTH)).status).toBe(404);
  });
});
