import { z } from 'zod';

// ── Schemas (extracted to break TS2589 deep-instantiation in registerTool generics) ──

export const escalateSchema = z.object({
  role: z.string().describe('Target role for the escalation (e.g., "reviewer")'),
  message: z.string().describe('Description of what needs human review'),
  data: z.record(z.any()).optional().describe('Contextual data for the reviewer'),
  type: z.string().optional().default('mcp').describe('Escalation type classification'),
  subtype: z.string().optional().default('tool_call').describe('Escalation subtype'),
  priority: z.number().min(1).max(4).optional().default(2)
    .describe('Priority: 1 (highest) to 4 (lowest)'),
  schema_version: z.number().int().min(1).optional()
    .describe('Pin the role schema version the resolver form renders (defaults to latest)'),
});

export const checkResolutionSchema = z.object({
  escalation_id: z.string().describe('The escalation ID to check'),
});

export const getEscalationLookupsSchema = z.object({
  escalation_id: z.string().describe('The escalation whose pinned knowledge lookups to resolve'),
});

export const getEscalationFilesSchema = z.object({
  escalation_id: z.string().describe('The escalation whose stored files to sign'),
});

export const readEscalationFileSchema = z.object({
  escalation_id: z.string().describe('The escalation that names the file'),
  file: z.string().describe('The file ref\'s "as", as get_escalation_files lists it'),
});

export const getAvailableWorkSchema = z.object({
  role: z.string().describe('Role to filter by'),
  limit: z.number().optional().default(10).describe('Max results to return'),
});

// The payload is stored exactly as submitted — the resolver payload IS the
// payload. Shape it to match the role form's x-lt-bind paths (see the form_schema
// check_resolution returns for a pending escalation); no server-side transform.
const RESOLVER_PAYLOAD_DESC =
  'Resolution payload, stored as-is. Match the shape the workflow consumes (the form_schema\'s x-lt-bind paths). '
  + 'Roles with enforce_schema validate it server-side: required fields (respecting x-lt-showIf), declared types '
  + '(number vs string), enums, bounds, patterns, and x-lt-require-all checklists. Violations return a '
  + 'schema_validation error listing each field.';

export const claimAndResolveSchema = z.object({
  escalation_id: z.string().describe('The escalation ID to claim and resolve'),
  resolver_id: z.string().describe('Identifier for who/what is resolving'),
  payload: z.record(z.any()).describe(RESOLVER_PAYLOAD_DESC),
});

export const resolveEscalationSchema = z.object({
  escalation_id: z.string().describe('The escalation ID to resolve'),
  payload: z.record(z.any()).describe(RESOLVER_PAYLOAD_DESC),
});

export const resolveBatchItemSchema = z.object({
  escalation_id: z.string().describe('The batch escalation ID'),
  item_key: z.string().describe('The declared batch item key this submission fills'),
  payload: z.record(z.any()).describe(RESOLVER_PAYLOAD_DESC),
});

const reciprocalSchema = z.object({
  id: z.string().optional().describe('Reciprocal escalation UUID'),
  signalKey: z.string().optional().describe('Reciprocal escalation signal_key'),
  key: z.string().optional().describe('Facet key selecting the reciprocal row'),
  value: z.string().optional().describe('Facet value selecting the reciprocal row'),
  payload: z.record(z.any()).optional().describe('Stored as the reciprocal entry payload'),
}).describe('A second accumulator row written in the same statement, both or neither. Exactly one of id, signalKey, or key/value.');

export const accumulateItemSchema = z.object({
  escalation_id: z.string().describe('The accumulator escalation ID (the container)'),
  item_key: z.string().describe('The key this item is held under (an order id, a bag id)'),
  payload: z.record(z.any()).optional().describe('Optional item payload, delivered inside $accumulated'),
  reciprocal: reciprocalSchema.optional(),
});

export const removeItemSchema = z.object({
  escalation_id: z.string().describe('The accumulator escalation ID'),
  item_key: z.string().describe('The held item key to remove'),
  reciprocal: reciprocalSchema.omit({ payload: true }).optional(),
});

export const escalateAndWaitSchema = z.object({
  role: z.string().describe('Target role for the escalation (e.g., "reviewer")'),
  message: z.string().describe('Description of what input is needed from the human'),
  form_schema: z.record(z.any()).optional()
    .describe('JSON Schema for the resolver form. Use format:"password" for sensitive fields.'),
  data: z.record(z.any()).optional().describe('Contextual data for the reviewer'),
  assigned_to: z.string().optional().describe('Auto-assign to a specific user'),
  type: z.string().optional().default('mcp').describe('Escalation type classification'),
  subtype: z.string().optional().default('wait_for_human').describe('Escalation subtype'),
  priority: z.number().min(1).max(4).optional().default(1)
    .describe('Priority: 1 (highest) to 4 (lowest)'),
  schema_version: z.number().int().min(1).optional()
    .describe('Pin the role schema version the resolver form renders (defaults to latest; ignored when form_schema is embedded)'),
}).passthrough();
