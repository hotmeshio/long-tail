import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// read_escalation_file answers only when turned on, and returns the file as
// text, an image or an embedded blob by its type.

const readEscalationFile = vi.hoisted(() => vi.fn());
vi.mock('../../../api/escalations/files', () => ({ getEscalationFiles: vi.fn(), readEscalationFile }));
vi.mock('../../../services/iam', () => ({ ensureSystemBot: vi.fn(async () => 'system') }));

import { registerReadEscalationFileTool } from '../../../system/mcp-servers/human-queue-files';
import { setExposureConfig } from '../../../services/mcp/exposure';

const CALLER = { authInfo: { userId: 'agent-1' } };

function tool(): (args: any, extra?: any) => Promise<any> {
  let handler: any;
  registerReadEscalationFileTool({ registerTool: (_n: string, _d: unknown, h: any) => { handler = h; } } as any);
  return handler;
}

function file(contentType: string, text: string) {
  return { status: 200, data: { as: 'doc', name: 'doc', contentType, size: text.length, data: Buffer.from(text).toString('base64') } };
}

beforeEach(() => readEscalationFile.mockReset());
afterEach(() => setExposureConfig(undefined));

describe('read_escalation_file', () => {
  it('is off by default and reads nothing', async () => {
    const result = await tool()({ escalation_id: 'e1', file: 'doc' }, CALLER);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('read_escalation_file is off');
    expect(readEscalationFile).not.toHaveBeenCalled();
  });

  it('reads as the /mcp caller once turned on', async () => {
    setExposureConfig({ escalationFileRead: true });
    readEscalationFile.mockResolvedValue(file('text/plain', 'hello'));
    const result = await tool()({ escalation_id: 'e1', file: 'doc' }, CALLER);
    expect(readEscalationFile).toHaveBeenCalledWith({ id: 'e1', file: 'doc' }, CALLER.authInfo);
    expect(JSON.parse(result.content[0].text)).toEqual({ escalation_id: 'e1', as: 'doc', name: 'doc', contentType: 'text/plain', size: 5 });
    expect(result.content[1]).toEqual({ type: 'text', text: 'hello' });
  });

  it('returns an image as an image and a PDF as an embedded blob', async () => {
    setExposureConfig({ escalationFileRead: true });
    readEscalationFile.mockResolvedValue(file('image/png', 'png'));
    expect((await tool()({ escalation_id: 'e1', file: 'doc' }, CALLER)).content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    readEscalationFile.mockResolvedValue(file('application/pdf', '%PDF'));
    expect((await tool()({ escalation_id: 'e1', file: 'doc' }, CALLER)).content[1]).toMatchObject({
      type: 'resource', resource: { uri: 'lt-escalation://e1/files/doc', mimeType: 'application/pdf' },
    });
  });

  it('passes a refusal through as an error', async () => {
    setExposureConfig({ escalationFileRead: true });
    readEscalationFile.mockResolvedValue({ status: 404, error: 'No file "x" on this escalation' });
    const result = await tool()({ escalation_id: 'e1', file: 'x' }, CALLER);
    expect(result.isError).toBe(true);
  });
});
