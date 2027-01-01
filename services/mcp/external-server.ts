/**
 * Unified MCP server for external clients.
 *
 * Aggregates tools from all shipped built-in servers into a single
 * McpServer instance that can be connected to a StreamableHTTPServerTransport.
 * Created per-request in stateless mode (pure in-memory, no IO).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { loggerRegistry } from '../../lib/logger';
import { builtinMcpServerFactories } from '../../system';
import { getDomainIndex } from '../domain';
import { getMachineSurface } from '../../modules/machines';
import type { CapabilityAccess, LTMcpGrant } from '../../types';
import {
  ESCALATION_FILE_READ_TOOL, escalationFileReadEnabled, getExposureConfig, type ExposureConfig,
} from './exposure';
import { allowedToolsOf } from './tool-allow-list';

/**
 * The MCP `instructions` string. When a domain dictionary is registered,
 * carries its overview + a compact names-only index and points the agent at
 * `get_domain_context` for detail. The full ontology stays behind that tool —
 * only this lightweight index rides every session's context. The dictionary
 * read is TTL-cached and fails soft (null → no instructions).
 */
async function buildInstructions(): Promise<string | undefined> {
  const index = await getDomainIndex();
  if (!index) return undefined;
  const kindLines = Object.entries(index.terms)
    .filter(([, names]) => names && names.length)
    .map(([kind, names]) => `${kind}: ${names!.join(', ')}`);
  const lines = [
    `# ${index.name} (v${index.version})`,
    '',
    index.overview,
    '',
    '## Deployment dictionary',
    ...kindLines,
    index.runbooks.length ? `runbooks: ${index.runbooks.join(', ')}` : '',
    '',
    'Call `get_domain_context` (topic + optional name) before acting on anything ' +
    'whose meaning is deployment-specific — cancel/terminate semantics invert by ' +
    'role, and an entity\'s id facet + roles come from its entry.',
  ];
  return lines.filter((l) => l !== '').join('\n');
}

// ── Shipped server allowlist ─────────────────────────────────────────────────
// Only these servers are exposed via the /mcp endpoint.
// Example servers (playwright, gmail, image-tools) are excluded.

export const SHIPPED_SERVERS = new Set([
  'long-tail-admin',
  'long-tail-human-queue',
  'long-tail-file-storage',
  'long-tail-http-fetch',
  'long-tail-schema-exchange',
  'long-tail-oauth',
  'long-tail-knowledge',
  'long-tail-docs',
  'long-tail-events',
  'long-tail-vision',
  'long-tail-translation',
  'long-tail-claude-code',
]);

// ── Server instance cache ────────────────────────────────────────────────────
// Built-in servers are lazily created once and reused across requests.
// Tool handlers are stateless — safe to share.

const serverCache = new Map<string, any>();

async function getOrCreateServer(name: string): Promise<any> {
  if (serverCache.has(name)) return serverCache.get(name)!;

  const entry = builtinMcpServerFactories[name];
  if (!entry) return null;

  const server = await entry.factory();
  serverCache.set(name, server);
  return server;
}

// ── Exposure filtering ───────────────────────────────────────────────────────

/** Shipped only where the deployment runs fleets: line controllers reach their machines here. */
export const MACHINES_SERVER = 'long-tail-machines';

function isShipped(name: string): boolean {
  return SHIPPED_SERVERS.has(name) || (name === MACHINES_SERVER && getMachineSurface() !== null);
}

function isServerAllowed(name: string, exposure?: ExposureConfig): boolean {
  if (!isShipped(name)) return false;

  if (exposure?.allowServers?.length) {
    if (!exposure.allowServers.includes(name)) return false;
  }
  if (exposure?.denyServers?.length) {
    if (exposure.denyServers.includes(name)) return false;
  }
  if (exposure?.hideAiWhenUnavailable !== false) {
    const config = builtinMcpServerFactories[name]?.config;
    if (config?.aiRequired) {
      const hasKey = !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
      if (!hasKey) return false;
    }
  }
  return true;
}

/**
 * Whether the caller holds the capability the tool's manifest entry declares.
 * Fails closed: a tool without a manifest entry or a gate is never exposed.
 */
async function isToolPermitted(toolName: string, serverName: string, access: CapabilityAccess): Promise<boolean> {
  const manifest = builtinMcpServerFactories[serverName]?.config?.toolManifest;
  const gate = manifest?.find((t) => t.name === toolName)?.gate;
  return gate !== undefined && (await access(gate));
}

/** A tool that names a grant answers only to an OAuth client holding that grant. */
function holdsToolGrant(toolName: string, serverName: string, grants: readonly LTMcpGrant[]): boolean {
  const manifest = builtinMcpServerFactories[serverName]?.config?.toolManifest;
  const grant = manifest?.find((t) => t.name === toolName)?.grant;
  return grant === undefined || grants.includes(grant);
}

function isToolAllowed(
  toolName: string,
  serverName: string,
  exposure?: ExposureConfig,
  callerScopes?: string[],
): boolean {
  // Per-caller scope filtering: mcp:read callers only see read_safe tools
  const isReadOnly = exposure?.readOnly
    || (callerScopes?.length && callerScopes.includes('mcp:read') && !callerScopes.includes('mcp:full'));

  if (!isReadOnly) return true;

  // Check read_safe in the tool manifest
  const config = builtinMcpServerFactories[serverName]?.config;
  const manifest = config?.toolManifest;
  if (!manifest) return true; // no manifest = allow (conservative)

  // Fail closed: a server that publishes a manifest declares its read-safe
  // surface completely. A tool missing from the manifest is treated as a
  // write tool — otherwise every newly registered tool ships pre-exposed to
  // read-scoped callers until someone remembers the manifest entry.
  const entry = manifest.find((t) => t.name === toolName);
  return entry?.read_safe === true;
}

// ── Tool names ───────────────────────────────────────────────────────────────

/** A registered tool and the name /mcp lists it under. */
interface ShippedTool {
  server: string;
  toolName: string;
  finalName: string;
  tool: any;
}

/**
 * Every enabled tool the allowed shipped servers register, under its /mcp
 * name. Names are claimed in server order before any caller filtering, so a
 * tool keeps its name for every caller; a collision takes the server's prefix.
 */
async function listShippedTools(exposure?: ExposureConfig): Promise<ShippedTool[]> {
  const named = new Set<string>();
  const shipped: ShippedTool[] = [];

  for (const [name] of Object.entries(builtinMcpServerFactories)) {
    if (!isServerAllowed(name, exposure)) continue;

    // Isolate each shipped server: a factory or registration that throws
    // (e.g. a backend/credential missing in one environment) must not deny
    // every other server's tools by taking down the whole /mcp endpoint.
    try {
      const server = await getOrCreateServer(name);
      if (!server) continue;

      const tools = (server as any)._registeredTools as Record<string, any> | undefined;
      if (!tools) continue;

      for (const [toolName, tool] of Object.entries(tools)) {
        if (!tool?.handler || !tool.enabled) continue;

        let finalName = toolName;
        if (named.has(toolName)) {
          const prefix = name.replace('long-tail-', '').replace(/-/g, '_');
          finalName = `${prefix}_${toolName}`;
          if (named.has(finalName)) continue; // still a collision — skip
        }
        named.add(finalName);
        shipped.push({ server: name, toolName, finalName, tool });
      }
    } catch (err: any) {
      loggerRegistry.error(
        `[lt-mcp:endpoint] server "${name}" failed to load, skipping its tools: ${err?.stack || err?.message || err}`,
      );
    }
  }
  return shipped;
}

/** The names /mcp lists its tools under with the deployment's exposure settings. */
export async function listShippedToolNames(exposure: ExposureConfig | undefined = getExposureConfig()): Promise<Set<string>> {
  return new Set((await listShippedTools(exposure)).map((t) => t.finalName));
}

// ── Unified server creation ──────────────────────────────────────────────────

/**
 * Create a unified McpServer with the tools this caller may use from all
 * qualifying shipped servers. Called per-request in stateless mode, so a tool
 * the caller lacks the capability for is neither listed nor callable. When
 * the request calls one tool, only that tool is registered and only its gate
 * is checked. A caller whose scopes name `mcp:allow:<tool>` entries sees only
 * those tools. Server instances are cached; only the McpServer wrapper and
 * tool registrations are fresh (pure in-memory).
 */
export async function createUnifiedMcpServer(
  access: CapabilityAccess,
  exposure?: ExposureConfig,
  callerScopes?: string[],
  requestedTool?: string,
  grants: readonly LTMcpGrant[] = [],
): Promise<McpServer> {
  const unified = new McpServer(
    { name: 'long-tail', version: '1.0.0' },
    { instructions: await buildInstructions() },
  );
  const allowList = allowedToolsOf(callerScopes);
  const registered = new Set<string>();

  for (const { server, toolName, finalName, tool } of await listShippedTools(exposure)) {
    if (requestedTool !== undefined && finalName !== requestedTool) continue;
    if (!holdsToolGrant(toolName, server, grants)) continue;
    if (!(await isToolPermitted(toolName, server, access))) continue;
    if (!isToolAllowed(toolName, server, exposure, callerScopes)) continue;
    if (allowList && !allowList.has(finalName)) continue;
    if (finalName === ESCALATION_FILE_READ_TOOL && !escalationFileReadEnabled(exposure)) continue;
    registered.add(finalName);

    // Re-register the tool handler on the unified server.
    // Use the low-level `tool()` API since we already have the parsed handler.
    (unified as any).registerTool(
      finalName,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      tool.handler,
    );
  }

  // A call to one denied or unknown tool registers none; the tool handlers
  // still answer it the way the SDK answers any unknown tool.
  (unified as any).setToolRequestHandlers();

  loggerRegistry.info(`[lt-mcp:endpoint] unified server ready (${registered.size} tools)`);
  return unified;
}
