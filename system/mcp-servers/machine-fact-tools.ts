import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';

import { getMachineSurface } from '../../modules/machines';
import { machineOf, updateMachine } from '../../services/machines/fleet-machines';
import { listMachines } from '../../services/machines/machine-index';
import { getMachineSchema, listMachinesSchema, updateMachineSchema } from './machines-schemas';

export const MACHINE_FACT_TOOL = {
  LIST: 'list_machines',
  GET: 'get_machine',
  UPDATE: 'update_machine',
} as const;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (body: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(body) }] });
const fail = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/** The machine index, one machine as the registry holds it, and a change to one machine's facts. */
export function registerMachineFactTools(srv: McpServer): void {
  (srv as any).registerTool(
    MACHINE_FACT_TOOL.LIST,
    {
      title: 'List Machines',
      description: 'Every machine on every site with its twin state, health and tags, attention first. Narrow by any tags (line, cell, process, filament), by state, or to the machines that need attention.',
      inputSchema: listMachinesSchema,
    },
    async (args: z.infer<z.ZodObject<typeof listMachinesSchema>>) => {
      try {
        return ok(await listMachines({ tags: args.tags, state: args.state, attention: args.attention, q: args.q, limit: args.limit, offset: args.offset }));
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  (srv as any).registerTool(
    MACHINE_FACT_TOOL.GET,
    {
      title: 'Get Machine',
      description: 'One machine as the registry holds it now: its definition, its tags (site, line, process and every attribute) and the fleet version it was read at.',
      inputSchema: getMachineSchema,
    },
    async (args: z.infer<z.ZodObject<typeof getMachineSchema>>) => {
      const record = await machineOf(args.siteId, args.lineId, args.machineId);
      return record ? ok(record) : fail(`no machine ${args.machineId} in fleet ${args.siteId}/${args.lineId}`);
    },
  );

  (srv as any).registerTool(
    MACHINE_FACT_TOOL.UPDATE,
    {
      title: 'Update Machine',
      description: 'Change one machine\'s facts: the line it serves, its description, or attributes set or removed (cell, position, filament). The fleet\'s unique rules hold, its pending rows take the new facets, and its gateway keeps running.',
      inputSchema: updateMachineSchema,
    },
    async (args: z.infer<z.ZodObject<typeof updateMachineSchema>>) => {
      const surface = getMachineSurface();
      if (!surface) return fail('no machine lines are declared: start({ machines }) was not given');
      try {
        const out = await updateMachine(surface, args.siteId, args.lineId, args.machineId, args.change, args.version);
        return ok({ machine: out.machine, version: out.line.version, changed: out.changed });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
