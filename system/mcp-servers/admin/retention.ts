/**
 * Guided retention tools, mirroring routes/retention.ts with schedules excluded.
 * Every tool answers only to an MCP client the person granted "retention"
 * at consent, and only while that person holds builder access.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import * as api from '../../../api/retention';
import { capabilityAccess } from '../../../modules/capabilities';
import { MCP_GRANTS } from '../../../services/auth/oauth-server';
import { grantedCaller, type ToolCallExtra } from '../caller-auth';
import type { LTApiResult, LTApiAuth } from '../../../types/sdk';
import {
  controlRetentionSessionSchema,
  getRetentionOverviewSchema,
  getRetentionSessionSchema,
  listRetentionSessionsSchema,
  reviewRetentionSchema,
  startRetentionSessionSchema,
} from './schemas';

/** The granted caller, still a builder; throws for anyone else. */
async function retentionCaller(extra?: ToolCallExtra): Promise<LTApiAuth> {
  const auth = grantedCaller(extra, MCP_GRANTS.RETENTION);
  if (!(await capabilityAccess(auth)('builder'))) {
    throw new Error('Retention tools need builder access');
  }
  return auth;
}

function reply(result: LTApiResult) {
  if (result.error) {
    return { content: [{ type: 'text' as const, text: JSON.stringify({ error: result.error, status: result.status }) }], isError: true };
  }
  return { content: [{ type: 'text' as const, text: JSON.stringify(result.data) }] };
}

export function registerRetentionTools(server: McpServer): void {

  // mirrors GET /api/maintenance/retention/overview
  (server as any).registerTool(
    'get_retention_overview',
    {
      title: 'Retention Overview',
      description:
        'Table sizes, row counts and oldest rows for the retention targets of one app ' +
        'schema (jobs with attributes, worker and engine messages, ended escalations), ' +
        'plus the active deletion session, if any.',
      inputSchema: getRetentionOverviewSchema,
    },
    async (args: z.infer<typeof getRetentionOverviewSchema>, extra?: ToolCallExtra) => {
      await retentionCaller(extra);
      return reply(await api.getRetentionOverview(args.app_id));
    },
  );

  // mirrors POST /api/maintenance/retention/plans
  (server as any).registerTool(
    'review_retention',
    {
      title: 'Review Retention',
      description:
        'Dry run: count what a cleanup would delete and keep for each target, then return ' +
        'a signed plan (valid 15 minutes) with its confirmation phrase. Deletes nothing. ' +
        "Each target's deployment minimum applies.",
      inputSchema: reviewRetentionSchema,
    },
    async (args: z.infer<typeof reviewRetentionSchema>, extra?: ToolCallExtra) => {
      const auth = await retentionCaller(extra);
      return reply(await api.createRetentionPlan({
        appId: args.app_id,
        rehearse: false,
        targets: args.targets.map((t) => ({
          target: t.target,
          olderThan: t.older_than,
          before: t.before,
          includeDeadLettered: t.include_dead_lettered,
        })),
      }, auth));
    },
  );

  // mirrors POST /api/maintenance/retention/sessions
  (server as any).registerTool(
    'start_retention_session',
    {
      title: 'Start Retention Session',
      description:
        'Delete what a reviewed plan counted, in paced batches that stop at the planned ' +
        'counts. Needs the plan token and its confirmation phrase exactly as review_retention ' +
        'returned them. One session runs at a time.',
      inputSchema: startRetentionSessionSchema,
    },
    async (args: z.infer<typeof startRetentionSessionSchema>, extra?: ToolCallExtra) => {
      const auth = await retentionCaller(extra);
      return reply(await api.startRetentionSession({ token: args.token, confirm: args.confirm }, auth));
    },
  );

  // mirrors GET /api/maintenance/retention/sessions/:id
  (server as any).registerTool(
    'get_retention_session',
    {
      title: 'Get Retention Session',
      description: 'One deletion session: status, progress per target, rate, guardrails and who started it.',
      inputSchema: getRetentionSessionSchema,
    },
    async (args: z.infer<typeof getRetentionSessionSchema>, extra?: ToolCallExtra) => {
      await retentionCaller(extra);
      return reply(await api.getRetentionSession(args.id));
    },
  );

  // mirrors GET /api/maintenance/retention/sessions
  (server as any).registerTool(
    'list_retention_sessions',
    {
      title: 'List Retention Sessions',
      description: 'Deletion session history, newest first, with an optional status filter.',
      inputSchema: listRetentionSessionsSchema,
    },
    async (args: z.infer<typeof listRetentionSessionsSchema>, extra?: ToolCallExtra) => {
      await retentionCaller(extra);
      return reply(await api.listRetentionSessions({ status: args.status, limit: args.limit, offset: args.offset }));
    },
  );

  // mirrors POST /api/maintenance/retention/sessions/:id/:command
  (server as any).registerTool(
    'control_retention_session',
    {
      title: 'Control Retention Session',
      description:
        'Pause, resume or cancel a deletion session. Takes effect after the current batch; ' +
        'resume continues an interrupted session from where it stopped.',
      inputSchema: controlRetentionSessionSchema,
    },
    async (args: z.infer<typeof controlRetentionSessionSchema>, extra?: ToolCallExtra) => {
      const auth = await retentionCaller(extra);
      return reply(await api.commandRetentionSession(args.id, args.command, auth));
    },
  );
}
