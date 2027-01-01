import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';

import { getEscalationFiles, readEscalationFile } from '../../api/escalations/files';
import { ESCALATION_FILE_READ_TOOL, escalationFileReadEnabled } from '../../services/mcp/exposure';
import { callerAuth, type ToolCallExtra } from './caller-auth';
import { getEscalationFilesSchema, readEscalationFileSchema } from './human-queue-schemas';

const OFF_MESSAGE = `${ESCALATION_FILE_READ_TOOL} is off; set mcp.exposure.escalationFileRead or LT_MCP_ESCALATION_FILE_READ=true`;

function errorResult(error: string) {
  return { content: [{ type: 'text' as const, text: JSON.stringify({ error }) }], isError: true };
}

/** The file as MCP content: text as text, an image as an image, anything else as an embedded blob. */
function fileContent(escalationId: string, file: { as: string; contentType: string; data: string }) {
  if (file.contentType.startsWith('text/') || file.contentType === 'application/json') {
    return { type: 'text' as const, text: Buffer.from(file.data, 'base64').toString('utf-8') };
  }
  if (file.contentType.startsWith('image/')) {
    return { type: 'image' as const, data: file.data, mimeType: file.contentType };
  }
  return {
    type: 'resource' as const,
    resource: { uri: `lt-escalation://${escalationId}/files/${encodeURIComponent(file.as)}`, mimeType: file.contentType, blob: file.data },
  };
}

/**
 * get_escalation_files: time-limited links to the stored files a row names,
 * for anyone who may read the row. Runs the same read check as
 * GET /api/escalations/:id/files, as the /mcp caller, else lt-system for an
 * internal call.
 */
export function registerEscalationFilesTool(server: McpServer): void {
  (server as any).registerTool(
    'get_escalation_files',
    {
      title: 'Get Escalation Files',
      description:
        'Sign the stored files an escalation names (envelope.files), for a caller who may read ' +
        'the escalation. Each ref answers with a time-limited url, its expiresAt, name and ' +
        'contentType; a ref that cannot be signed answers with error.',
      inputSchema: getEscalationFilesSchema,
    },
    async (args: z.infer<typeof getEscalationFilesSchema>, extra?: ToolCallExtra) => {
      const result = await getEscalationFiles({ id: args.escalation_id }, await callerAuth(extra));
      if (result.error) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error }) }], isError: true };
      }
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({ escalation_id: args.escalation_id, ...result.data }),
        }],
      };
    },
  );
}

/**
 * read_escalation_file: the bytes of one file a row names, for a caller who
 * may read the row. Off unless the deployment turns it on, since it returns
 * file content over /mcp rather than a link the file route checks.
 */
export function registerReadEscalationFileTool(server: McpServer): void {
  (server as any).registerTool(
    ESCALATION_FILE_READ_TOOL,
    {
      title: 'Read Escalation File',
      description:
        'Read one stored file an escalation names (envelope.files), by its "as", for a caller who may ' +
        'read the escalation. Text comes back as text, images as images, anything else as an embedded blob. ' +
        'Files the escalation does not name are never read.',
      inputSchema: readEscalationFileSchema,
    },
    async (args: z.infer<typeof readEscalationFileSchema>, extra?: ToolCallExtra) => {
      if (!escalationFileReadEnabled()) return errorResult(OFF_MESSAGE);
      const result = await readEscalationFile({ id: args.escalation_id, file: args.file }, await callerAuth(extra));
      if (result.error) return errorResult(result.error);
      const { data, ...about } = result.data;
      return {
        content: [
          { type: 'text' as const, text: JSON.stringify({ escalation_id: args.escalation_id, ...about }) },
          fileContent(args.escalation_id, result.data),
        ],
      };
    },
  );
}
