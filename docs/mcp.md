# MCP Guide

Your agents speak MCP. Long Tail makes their tool calls durable and exposes human escalation as an MCP server — the same protocol your agent uses to call any other tool. Both sides of a workflow — AI processing and human review — communicate through MCP.

## Contents

- [Everything is a Tool](#everything-is-a-tool)
    - [Humans as Tools](#humans-as-tools)
    - [Compiled Workflows as Tools](#compiled-workflows-as-tools)
    - [The Cycle](#the-cycle)
- [Connecting an Agent to Long Tail](#connecting-an-agent-to-long-tail) — the `/mcp` endpoint, service accounts, multi-environment `.mcp.json`, example prompts
- [Connecting Long Tail Instances](#connecting-long-tail-instances): one instance calling another's tools over MCP
- [Human Queue Server](#human-queue-server) — escalation as MCP tools
- [Machines Server](#machines-server): the machine surface as MCP tools
- [Document Vision Server](#document-vision-server): AI tools as MCP tools
- [Server Registration Lifecycle](#server-registration-lifecycle) — two paths, startup sequence, when things connect
- [External MCP Servers](#external-mcp-servers) — Path B: dashboard/API registration
- [Built-in Servers](#built-in-servers) — servers that ship by default
- [Configuration](#configuration)
- [REST API](#rest-api) — server registration and management
- [Database Schema](#database-schema)
- [Testing](#testing) — InMemoryTransport and functional tests
- [Custom Adapters](#custom-adapters)

## Everything is a Tool

Everything is a tool. Every proxy activity — the functions that workflows call — is an MCP tool. Every collection of related tools is an MCP server. When an engineer writes a workflow, they're composing tool calls. When the triage agent fixes an edge case, it's calling the same tools. When that fix gets compiled into a deterministic pipeline, it becomes a new tool on a new server.

The protocol is the same whether the caller is deterministic code, an LLM, or a human clicking a button.

A proxy activity is a function that runs outside the deterministic sandbox — it makes an API call, queries a database, calls an LLM. HotMesh checkpoints the result. If the process crashes, it replays from cache. The activity isn't called twice.

Every one of these activities is also an MCP tool. Register an MCP server and its tools become proxy activities automatically:

```typescript
import { Durable } from '@hotmeshio/hotmesh';
import { McpClient } from '@hotmeshio/long-tail';

const tools = await McpClient.toolActivities(serverId);
const { mcp_analyzer_classify } = Durable.workflow.proxyActivities<typeof tools>({
  activities: tools,
});

export async function classifyDocument(envelope: LTEnvelope) {
  const result = await mcp_analyzer_classify({ content: envelope.data.content });

  if (result.confidence >= 0.85) {
    return { type: 'return', data: result };
  }
  return { type: 'escalation', data: result, message: 'Low confidence', role: 'reviewer' };
}
```

The engineer writes `await mcp_analyzer_classify(...)` in their workflow. That's a proxy activity call. It's also an MCP tool call. Same thing. Durable, checkpointed, exactly-once. The engineer doesn't need to think about protocols — they call functions. The system handles the rest.

### Humans as Tools

Long Tail exposes its escalation queue as an MCP server. Any MCP-aware agent can route work to humans through the same protocol it uses to call any other tool.

```
MCP Server: "long-tail-human-queue"

Tools:
  - escalate_to_human(role, message, data)   → escalation_id
  - escalate_and_wait(role, message, data)   → blocks until resolved, returns payload
  - check_resolution(escalation_id)          → resolved | pending
  - get_available_work(role)                 → escalation[]
  - claim_and_resolve(escalation_id, payload) → result
```

An AI agent working the queue:

```typescript
import { Client } from '@modelcontextprotocol/sdk/client';

const client = new Client({ name: 'my-agent', version: '1.0.0' });
await client.connect(transport);

const work = await client.callTool({
  name: 'get_available_work',
  arguments: { role: 'reviewer' },
});

await client.callTool({
  name: 'claim_and_resolve',
  arguments: {
    escalation_id: 'esc-abc123',
    resolver_id: 'my-agent',
    payload: { approved: true, note: 'Verified by automated review' },
  },
});
```

Human labor and AI labor become composable. The protocol is the same whether the resolver is a person clicking a button or an agent calling a tool.

### Compiled Workflows as Tools

Once a triage execution is compiled and deployed, it becomes a tool. The dynamic sequence of tool calls that fixed an edge case — rotate, extract, validate — is now a deterministic pipeline that any workflow or agent can invoke:

```
MCP Server: "long-tail-mcp-workflows"

Tools:
  - list_workflows()                              → available compiled workflows
  - get_workflow(workflow_name)                    → schema, manifest, provenance
  - invoke_workflow(workflow_name, input, async?)  → result or job_id
```

An agent encountering a familiar edge case checks for a compiled solution before falling back to dynamic triage:

```typescript
const available = await client.callTool({
  name: 'list_workflows',
  arguments: { status: 'active' },
});

await client.callTool({
  name: 'invoke_workflow',
  arguments: {
    workflow_name: 'rotate-and-extract',
    input: { document: 'page1_upside_down.png', rotation: 180 },
  },
});
```

No LLM needed. No token costs. The same fix that once required an agentic reasoning loop now runs as a direct tool-to-tool pipeline — and it's callable as a single tool by any other workflow.

### The Cycle

This is how the system evolves:

```
1. Engineer writes workflow, calling tools (proxy activities)
2. Workflow escalates when confidence is low
3. Human resolves — or flags for triage
4. Triage agent calls the SAME tools dynamically to fix the issue
5. Successful fix is compiled into a deterministic workflow
6. That workflow becomes a new tool on a new server
7. Next time, the deterministic workflow handles it — no LLM, no human
8. The triage agent discovers it has one more tool available
```

Over time, the YAML replaces the procedural. The MCP triage workflow stops entropy by repairing and replacing the flows that eventually all become obsolete. Dynamic processes author themselves. The long tail gets shorter every time.

The sections above describe the concept. The rest of this guide covers the concrete servers, tools, and APIs that implement it.

## Connecting an Agent to Long Tail

Long Tail is itself an MCP server. Any MCP-aware client — Claude Code, Claude Desktop, Cursor, a custom agent — connects to its full tool surface and operates the system in conversation: read its state, work its queues, run its workflows, inspect its plumbing. Diagnostics are one part of that surface, not the whole of it.

### The endpoint

| | |
|---|---|
| URL | `POST https://<host>/mcp` |
| Transport | Streamable HTTP, stateless — one request and one response per call |
| Auth | `Authorization: Bearer <token>`: an OAuth access token (people, see below), a service-account key (machines), or a signed user token (JWT). The host's session cookie does not authenticate `/mcp`. |

### Access: which tools, and which records

Two things decide what a connected agent can do, and both must pass.

**Scope decides which tools appear.** Every service-account key carries one of two scopes:

- `mcp:read` — the read-only tools: listing, searching, diagnosing, stream and escalation stats, exports. Anything that only reports.
- `mcp:full` — those, plus the tools that change state: create an escalation, claim and resolve one, invoke a workflow, update a configuration.

Some tools also name a **grant**: an ability a person gives an OAuth client on its own at consent, such as DB Maintenance (guided retention). Those tools answer only to a client holding the grant. See [MCP access](mcp-access.md).

A deployment can also be set read-only as a whole with `mcp.exposure.readOnly` in `start()`, which exposes only read-safe tools to every key and OAuth grant whatever its scope, and can hide entire groups of tools (`allowServers`, `denyServers`). Production is the place to do this by default.

**Role decides which tools and which records.** Each tool declares the capability its caller needs, the same gates the dashboard's REST routes use, and a tool appears only to accounts that hold it:

| Capability | Who holds it | Tools |
|---|---|---|
| Caller | Any account | Escalations, tasks, workflow invocation, a run's status and execution history (for a builder, or the person who started the run or it runs as), scan codes, docs, reads of users, roles and configuration, the account's own OAuth connections |
| Admin | Admin or superadmin | Workflow configuration, diagnostics, assigning and removing a user's roles |
| Builder | Superadmin, or the `engineer` role | Users, bot accounts, guided retention (with the `retention` grant), knowledge, YAML workflows, agents, topics, MCP server connections and calling an external server's tools, control plane, workflow envelopes and state exports, terminating workflows, HTTP requests, file reads and writes, Claude Code tasks |
| Role manager | Admin, superadmin, or the `engineer` role | Roles, personas, scan rules, announcements |
| Superadmin | Superadmin | Other users' OAuth connections, the human-queue tools workflows use to create and resolve escalations |

Within a tool, the account's role decides whether the action is allowed on a given target. Workflow invocation runs as the account and follows the workflow's invocation roles. Assigning a role follows the same rule as the dashboard: only a superadmin assigns the superadmin type, and an admin without the `engineer` role assigns only roles they hold. An account with `mcp:full` but only the `reviewer` role can resolve reviewer escalations; it cannot route work to finance or manage users.

A built-in tool declares its capability with `gate` on its manifest entry. A tool whose entry has no `gate` is not exposed at `/mcp`. A host's in-process servers (`mcp.serverFactories` with a `config.toolManifest`) declare `gate` the same way; it applies when the tool is called over REST or chosen by an LLM inside a workflow, and a host tool with no `gate` requires builder.

Builder is the most powerful capability after superadmin. It includes registering an MCP server with the `stdio` transport, which runs a command on the Long Tail host with that host's environment and network. Grant the `engineer` role with the same care as host access.

Put plainly: **scope is read or write; role is which tools and which records.** A read key answers questions; a full key with the right role also acts.

**A key can be held to named tools.** Add one `mcp:allow:<tool>` scope per tool, using the name `/mcp` lists it by (for example `admin_resolve_escalation`, not `resolve_escalation`). The key then sees and calls only those tools, and only those its scope and role already reach: an allow entry never adds a tool. A key with no `mcp:allow:` entries sees every tool it reaches, as before. Creating a key whose allow entry names no `/mcp` tool answers `422` naming it.

```json
{ "name": "review-agent", "scopes": ["mcp:full", "mcp:allow:find_escalations", "mcp:allow:claim_escalation",
  "mcp:allow:admin_resolve_escalation", "mcp:allow:release_escalation"] }
```

**Reading a row's files.** `get_escalation_files` returns signed links to the files a row names. `read_escalation_file` returns one file's bytes by its `as`, to a caller who may read the row: text as text, images as images, anything else as an embedded blob, up to `LT_MCP_ESCALATION_FILE_READ_MAX_BYTES` (10 MB). It reads only files the row names. It is off until a deployment sets `mcp.exposure.escalationFileRead: true` in `start()` or `LT_MCP_ESCALATION_FILE_READ=true`, because it serves file content over `/mcp` rather than through the file route's own checks; turn it on where `/mcp` callers are held to the same standard as the dashboard.

Resolving an escalation shows both at work. `admin_resolve_escalation` changes state, so the key needs `mcp:full`, and the account needs write access to that escalation's role. Reading the same queue first, with `find_escalations` or `search_by_facets`, needs only `mcp:read`. The rule holds for every tool: reading is cheap to grant, writing is deliberate.

**Read-safe workflow invocation.** A workflow registered with `read_safe: true` in its config (a side-effect-free lookup) is invocable by read-scoped callers through `invoke_workflow_read_safe` — the read-safe variant of `invoke_workflow`. Any workflow may be attempted; one without the flag fails with a clear error, so the flag on the config is the whole contract. Declare it on the worker profile (`readSafe: true`) or set it through the workflow-config admin surface; the flag is fail-closed and defaults off.

### Connect with OAuth

People connect with OAuth: add the URL to the client, sign in once in the browser, and pick what the client may do. No key goes in any file.

```bash
claude mcp add --transport http long-tail https://<host>/mcp
```

Then run `/mcp` in Claude Code and pick Authenticate. The browser opens the consent page, which shows the app, the account and where it returns, and offers two choices:

| Choice | The client may |
|---|---|
| Allow read-only | Read what you can read, and run workflows marked read-safe |
| Allow as me | Do anything you can do: claim, resolve, invoke and administer wherever your roles allow |

Allow as me appears only when it grants more than read-only: when you can write in some role, or hold an admin tier. Either way the client acts as you, so every result is limited to your roles, and every action is recorded as you.

Below the choices, a person with builder access also sees **Also allow DB Maintenance**, off by default. Checking it gives this client the `retention` grant: the guided-retention tools for reviewing and running deletion sessions. See [MCP access](mcp-access.md).

Access tokens last 5 minutes; the client refreshes them silently with a refresh token that rotates on each use and lasts 30 days. Every request reads the grant: a client acts with your roles as they are now, and a disconnected app, a revoked token or a deactivated account stops working on the next request. Disconnect a client under **Connected apps** in the user menu; the same happens when the client revokes its token.

The server keeps its tables bounded on its own. Each process sweeps them on an OAuth write, at most once every `OAUTH_SWEEP_SECONDS` (default 600), deleting rows dead for longer than `OAUTH_RETENTION_DAYS` (default 7): spent and expired codes and refresh tokens, revoked or unused grants, and clients registered but never consented to. A live grant and its current refresh token are kept, and so is any client someone has consented to.

**Enable it** with `auth.oauthServer` in `start()`, or `LT_OAUTH_ISSUER` in the environment:

```typescript
start({
  auth: {
    oauthServer: {
      issuer: 'https://api.example.com/longtail', // the public base URL Long Tail is served under
      allowedRedirectUris: [                      // exact https redirects, beyond loopback
        'https://claude.ai/api/mcp/auth_callback',
        'https://chatgpt.com/connector_platform_oauth_redirect',
      ],
    },
  },
});
```

Clients register themselves (RFC 7591). Loopback redirects (`http://127.0.0.1`, `localhost`, `[::1]`, any port) are always allowed, which covers Claude Code and Claude Desktop; an `https` redirect is allowed only when it equals a URI in `allowedRedirectUris`.

Every authorization response, a code or an error, carries the issuer as `iss` (RFC 9207), and the server metadata advertises it with `authorization_response_iss_parameter_supported`. Clients that check the issuer use one fixed callback for every connection, which a single `allowedRedirectUris` entry covers: ChatGPT's is `https://chatgpt.com/connector_platform_oauth_redirect`.

**Embedded deployments** mount two routers, and let four paths reach Long Tail without the host's login:

- `adapter.getRouter()` under the base path, as today, and `adapter.getWellKnownRouter()` at the host's root. The well-known router answers only its two documents and passes every other request on.
- Let these through the host's session gate: `/mcp`, `/api/oauth/register`, `/api/oauth/token`, `/api/oauth/revoke` (and `/api/oauth/metadata` if used). They carry their own credentials.
- Keep `/api/oauth/authorize` and the dashboard behind the host's login: that is where the person signs in before consenting.

### 1. Create a service account

In the dashboard: create one under **Accounts → Service Accounts**, assign the role(s) the account should act under, then generate an API key and choose its scope — `mcp:read` for an investigator, `mcp:full` for an operator that also makes changes. The raw key is shown once. The same is available as admin tools: `create_bot_account`, then `create_bot_api_key`.

Give each environment its own account and key, scoped to the least it needs.

### 2. Point a client at it — `.mcp.json`

Long Tail speaks the standard transport, so a single HTTP server entry connects an MCP client:

```jsonc
{
  "mcpServers": {
    "longtail-prod": {
      "type": "http",
      "url": "https://your-host.example.com/mcp",
      "headers": { "Authorization": "Bearer ${LONGTAIL_PROD_KEY}" }
    }
  }
}
```

Use `${VAR}` for the key so the file holds no secrets — keep the key itself in your shell environment or a secret manager, and never commit it.

### 3. Local, staging, and production in one conversation

Add one server entry per environment:

```jsonc
{
  "mcpServers": {
    "longtail-local":   { "type": "http", "url": "http://localhost:3000/mcp",       "headers": { "Authorization": "Bearer ${LONGTAIL_LOCAL_KEY}" } },
    "longtail-staging": { "type": "http", "url": "https://staging.example.com/mcp", "headers": { "Authorization": "Bearer ${LONGTAIL_STAGING_KEY}" } },
    "longtail-prod":    { "type": "http", "url": "https://prod.example.com/mcp",    "headers": { "Authorization": "Bearer ${LONGTAIL_PROD_KEY}" } }
  }
}
```

Each server keeps its tools under its own name, so the three copies of every tool never collide — you choose one by naming the environment: *"on production, find orphaned signals,"* *"reproduce it locally and diagnose."*

Two things stay separate:

- The server names the deployment; a tool's `app_id` argument names the workspace inside it. Together they say where to look.
- Every server you list is live at once. Give production a read key by default, and reach for a full key only when you mean to change something there.

### Usage — example prompts

The full tool reference is in [the admin server doc](api/mcp/admin.md). A read key covers everything marked *read*; a *write* action needs a full key and a role that fits.

**Find and diagnose** — *read*
- "Diagnose workflow `<id>` — is it waiting normally or genuinely stuck?"
- "Find orphaned signals from the last 48 hours and group them by cause."

**Escalations and human work** — *read* to view, *write* to act
- "How many escalations are pending, by role?"
- "Find the escalation where `orderId` is `<id>` and show its status."
- "Create an escalation to the `reviewer` role for order `<id>` with this context."
- "Claim escalation `<id>` and resolve it as approved."

**Workflows and pipelines** — *read* for status, *write* to run
- "List the workflows this deployment knows about."
- "Invoke `reviewContent` with this input and return the job id."
- "What is the status and result of workflow `<id>`?"

**Operations and stats** — *read*, a few actions *write*
- "Roll call app `durable` — which engines and workers are live?"
- "Show stream stats for the last hour; is the backlog growing?"
- "Pause the mesh for app `durable`."

**Settings** — *read*
- "What versions and features is this deployment running?"

## Connecting Long Tail Instances

One Long Tail instance can call another's tools over MCP. Each instance keeps its own database, roles, queues and workflows; the connection is a registered MCP server on the calling instance that points at the other instance's `/mcp`, authenticated with a service account the other instance issues. Separate teams (engineering, operations, sales) can each run an instance, and a shared instance can reach into all of them, without either side sharing a database or a login.

### Set up the connection

**On the instance being called (the remote):**

1. Create a service account under **Accounts → Service Accounts**, or `POST /api/bot-accounts`. Give it the roles the connection should act under, and nothing more.
2. Generate an API key for it with the scope the connection needs: `mcp:read` for a connection that only reads and runs read-safe workflows, `mcp:full` for one that also claims, resolves and invokes. The raw key is shown once.

**On the calling instance:**

3. Register the remote's `/mcp` as a network server. In the dashboard: **Servers & Tools → Register Server**, choose **Network Service**, enter `https://<remote-host>/mcp`, choose **Streamable HTTP**, and put the key in **Headers (JSON)** as `{ "Authorization": "Bearer <key>" }`. Or over the API:

```bash
curl -X POST https://<this-host>/api/mcp/servers \
  -H "Authorization: Bearer $LT_TOKEN" -H 'Content-Type: application/json' \
  -d '{
    "name": "operations-longtail",
    "transport_type": "streamable-http",
    "transport_config": {
      "url": "https://ops.example.com/mcp",
      "headers": { "Authorization": "Bearer <remote service-account key>" }
    },
    "tags": ["longtail", "operations"],
    "auto_connect": true
  }'
```

4. Test and connect: the **Test** step (or `POST /api/mcp/servers/test-connection`) lists the tools the remote offers this account; `POST /api/mcp/servers/:id/connect` connects and caches the tool list. With `auto_connect: true` the connection opens at every start.

Registration, testing and connecting require builder access on the calling instance.

### What each side enforces

**The remote decides what the connection can do.** It treats the connection as its service account: it lists only the tools that account's roles allow, applies the key's scope (`mcp:read` sees read-only tools), honors its own `mcp.exposure` settings, filters every result to the account's read scope, and records every action as that account. Changing the account's roles on the remote changes what the connection can do on the next call.

**The calling instance decides who may use the connection.** The stored key carries the remote account's authority, so calling an external server's tools directly is a builder capability: over REST (`POST /api/mcp/servers/:id/tools/:tool/call`) and in AI tool loops, a person without builder access is refused. Workflows and compiled pipelines that a builder deploys call the remote as part of their own run, which is how everyone else reaches it: through a deployed workflow, with its own invocation roles, rather than through the raw connection.

The key is part of `transport_config`, which is returned only to builders.

### Keys

- **Rotate:** generate a new key on the remote, update the server's headers on the calling instance (`PUT /api/mcp/servers/:id`, or edit the server), then revoke the old key on the remote.
- **Revoke:** revoking the key on the remote ends the connection on its next call.
- **One account per connection:** give each calling instance its own service account on the remote, so each connection's access and audit trail stay separate.

### Troubleshooting

| Symptom | Meaning |
|---|---|
| Test fails with `Unauthorized` | The remote rejected the key: missing, mistyped, revoked, or not sent (check **Headers**) |
| A tool is missing from the list | The remote account's roles do not allow it, or the key is `mcp:read` and the tool changes state |
| A call answers `Tool ... not found` | The same: the remote does not offer that tool to this account |
| A call answers `need builder access` | The calling instance refused it: calling external tools directly needs builder access there |

## Human Queue Server

The Human Queue is a built-in MCP server that exposes Long Tail's escalation API as standard MCP tools. Any MCP-compatible client — Claude, LangGraph, CrewAI, a custom agent — can connect and work the queue.

These tools act with full authority, so at `/mcp` they are listed for superadmin accounts. Workflows and agents inside Long Tail call them directly. An external agent with any other role works the queue through the role-checked escalation tools: `find_escalations`, `claim_escalation`, `admin_resolve_escalation`.

`get_escalation_lookups` and `get_escalation_files` are listed for every account and run as the caller: anyone who may read the escalation reads the knowledge editions it names and receives signed links to the files it names, the same grants `GET /api/escalations/:id/lookups` and `GET /api/escalations/:id/files` serve.

### Tools

| Tool | Purpose |
|------|---------|
| `escalate_to_human` | Create an escalation for human review |
| `check_resolution` | Check whether an escalation is resolved and read its payload |
| `get_escalation_lookups` | Read the knowledge lookups pinned on an escalation |
| `get_escalation_files` | Sign the stored files an escalation names |
| `read_escalation_file` | Return one file an escalation names; off unless the deployment turns it on |
| `get_available_work` | List pending, unclaimed escalations for a role |
| `claim_and_resolve` | Claim and resolve an escalation in one atomic call |
| `resolve_escalation` | Resolve an escalation that is already claimed |
| `resolve_batch_item` | Fill one declared item of a batch escalation |
| `accumulate_item` | Add one item to an open accumulator escalation |
| `remove_item` | Remove one held item from an open accumulator |
| `escalate_and_wait` | Create an escalation and pause the workflow until it is resolved |

Parameters and examples for each are in the [Human Queue reference](api/mcp/human-queue.md).

### Scope and one-time users

An escalation created here lands in the target role's queue, where each member sees and acts on it according to their work-surface scope. A role membership carries a `type` (`member`, `admin`, or `superadmin`) plus two scope axes: `read_scope` (`self` | `all`) sets which escalations a member sees, and `write_scope` (`none` | `self` | `all`) sets which they may claim and resolve, with write ⊆ read. A `read_all` member sees the whole queue; a `read_self` member sees only items assigned to them. An `admin` or `superadmin` always acts on the whole queue. The defaults, `all`/`all`, are the full-queue worker.

`get_available_work` returns the pending, unassigned items for a role — the shared pool that whole-queue (`write_all`) workers draw from. A `write_self` member does not pull from the pool; their item is pre-assigned to them.

The one-time-user pattern builds on this. A workflow routes a single escalation to a named person by setting `assigned_to` when it creates the escalation — the `assigned_to` field on `escalate_and_wait` pre-claims the item — and that person is provisioned as a `member` of the role with `read_self` + `write_self`. They then see and act on exactly that one item: a scoped, single-item surface with no access to the rest of the queue. The scoped membership is provisioned through the platform's user and escalation APIs (see the [Roles API](api/http/roles.md)); the escalate tools supply the `assigned_to` pre-claim.

### Connecting

**In-process (testing or co-located agents):**

```typescript
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHumanQueueServer } from '@hotmeshio/long-tail/services/mcp/server';

const server = await createHumanQueueServer();
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
await server.connect(serverTransport);

const client = new Client({ name: 'my-agent', version: '1.0.0' });
await client.connect(clientTransport);

// Now use client.callTool() to interact with the queue
const work = await client.callTool({
  name: 'get_available_work',
  arguments: { role: 'reviewer', limit: 50 },
});
```

**Over stdio or SSE:** Connect your MCP client to Long Tail's Streamable HTTP endpoint or spawn the server as a subprocess. The tools and responses are identical regardless of transport.

The Human Queue handles the people side. The Vision server handles the AI side, wrapping model capabilities as MCP tools.

## Machines Server

The machines server is a built-in MCP server over [machines](machines.md): the fleets a deployment runs, their health, their messages, and the registry that stores them. It is listed when the start config declares `machines`; without it, its reads answer `declared: false`. The tool names keep the word `line` for a fleet.

### Tools

| Tool | Purpose | Who |
|------|---------|-----|
| `list_machine_lines` | The fleet index: every fleet with its health (machines, offline, quiet, alarms, people, work in flight), searched by site, fleet, machine, process, role or address, narrowed to a site or to fleets needing attention, sorted and paged | any caller |
| `get_machine_line` | One fleet as its leading replica sees it (each machine's presence, held units, open escalations, alarms, the last snapshot's jobs, contested claims), or `leading: false` from a replica standing by; always with the fleet's summary and the commands its codec allows | any caller |
| `list_machines` | The machine index: every machine with its twin state, health and tags, narrowed by any tags (line, cell, filament), by state, or to machines needing attention | any caller |
| `get_machine` | One machine as the registry holds it: its definition, its tags and the fleet version | any caller |
| `inspect_machine_message` | A dry run of one MQTT message on the leader's state: what the codec reads and what the gateway would do, nothing applied | any caller |
| `send_machine_command` | Parks a `machine-command` escalation on the machine's role as the caller, so that role's write access decides; the gateway resolves it with the machine's reply | any caller |
| `declare_machine_line` | Writes a fleet's stored definition: validated, versioned, its roles applied, run on every replica; a stale `version` is a conflict | administrators |
| `retire_machine_line` | Removes a fleet from the registry; every replica stops it, its roles and its account stay | administrators |
| `update_machine` | Changes one machine's facts (line, description, attributes set or removed) under the fleet's lock; its `unique` rules hold, its pending escalations take the new facets, and its gateway keeps running | administrators |

Read-scoped callers (`mcp:read`, or a read-only exposure) see the five reads only. On `/mcp` the server is served when the start config declares fleets, so a line controller connected over MCP finds its machines, reads them, and commands them through their roles. The tools mirror the [routes](machines.md#routes) under `/api/machines`.

## Document Vision Server

The Vision server (`system/mcp-servers/vision.ts`, server ID `long-tail-vision`) wraps LLM vision calls as MCP tools. Zod schemas sit at module level, and `createVisionServer()` returns a fresh `McpServer` instance per call because the MCP SDK allows one transport per server. Full parameter reference: [Vision tools](api/mcp/vision.md).

### Tools

| Tool | Arguments | Returns |
|------|-----------|---------|
| `analyze_image` | `{ image, prompt? }` | `{ description, text_content, objects }` |
| `describe_image` | `{ image, context? }` | `{ description }` |

`image` accepts a storage path, a data URI, or an `https://` URL. Images larger than 7680px on either side are downscaled before the model call. Without an LLM API key, both tools return `{ error: 'LLM API key not configured' }`.

### Connecting

Same `InMemoryTransport` pattern as the Human Queue:

```typescript
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createVisionServer } from '../system/mcp-servers/vision';

const server = await createVisionServer();
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
await server.connect(serverTransport);

const client = new McpClient({ name: 'my-vision-client', version: '1.0.0' });
await client.connect(clientTransport);

const { tools } = await client.listTools();

const result = await client.callTool({
  name: 'describe_image',
  arguments: { image: 'screenshots/page-1.png' },
});
```

### Writing Your Own MCP Server

To wrap your own AI capabilities as MCP tools, follow the same pattern:

1. Define Zod schemas at module level (avoids TS2589 deep inference errors)
2. Expose a `create` / `stop` lifecycle
3. Register tools with `(server as any).registerTool()` (type cast required by SDK)

See `system/mcp-servers/vision.ts` and `services/mcp/server-lifecycle.ts` for working examples.

### Running the Tests

```bash
# Vision server tool tests
npm run test:vision
```

The examples above use built-in servers. Long Tail can also connect to any external MCP server.

## Server Registration Lifecycle

When you add an MCP server to Long Tail, two things must happen: the server must be **registered** (so the system knows it exists) and **connected** (so tools are callable). There are two paths depending on where your server runs.

### Path A: In-Process (serverFactories)

Your MCP server runs inside the Long Tail process. You pass a factory function at startup. The server connects lazily on first tool call via `InMemoryTransport` — no network, no subprocess.

```typescript
import { start } from '@hotmeshio/long-tail';

const lt = await start({
  database: { connectionString: process.env.DATABASE_URL },
  mcp: {
    serverFactories: {
      'my-classifier': () => import('./mcp-servers/classifier').then(m => m.createServer()),
    },
  },
});
```

Your factory is registered alongside the built-in factories. On first tool call, `resolveClient()` invokes the factory, creates an `InMemoryTransport` pair, connects, and caches the client. Subsequent calls reuse the cached connection.

To make this server visible in the dashboard and discoverable by tag-based workflows, seed a DB row for it (same pattern as the built-in servers) or register it via the API after startup.

This is the path all built-in servers use. It's the right choice when:
- Your server needs access to in-process state (DB pool, caches, other services)
- You want zero-latency tool calls (no IPC or network overhead)
- The server ships as part of your application code

### Path B: External (Dashboard or API)

Your MCP server runs as a separate process (stdio) or remote service (SSE/Streamable HTTP). You register it via the dashboard wizard or REST API. The system stores the registration in `lt_mcp_servers` and connects via the configured transport.

This is the path for:
- npm MCP server packages (e.g., `@modelcontextprotocol/server-filesystem`)
- Remote servers running on other machines
- Servers you want operators to add without redeploying

### Startup Sequence

Here's what happens when Long Tail boots, and where each path fits:

```
1. migrate()                  — DB tables created (lt_mcp_servers exists)
2. Start HotMesh workers      — Workflow engines ready
3. mcpRegistry.connect()      — Human queue server starts
   └─ connectAutoServers()    — External servers with auto_connect=true connect now
4. registerBuiltinServer()    — All factories stored (system + your serverFactories)
5. seedSystemMcpServers()     — Built-in servers upserted to lt_mcp_servers
6. HTTP server starts         — Dashboard and API available
7. First tool call            — Factory lazily connected via resolveClient()
```

**Path A factories** are registered at step 4 and connected lazily at step 7. They don't need a DB row to function — `resolveClient()` finds them by name in the factory Map. But adding a DB row (step 5 or via API after step 6) makes them visible in the dashboard and discoverable by tag-based workflows.

**Path B servers** are stored in the DB (via API at step 6 or pre-seeded). If `auto_connect` is true, they connect at step 3. Otherwise, they connect on demand via `POST /api/mcp/servers/:id/connect` or lazily on first tool call.

### Choosing a Path

| Consideration | Path A (in-process) | Path B (external) |
|---------------|--------------------|--------------------|
| Server location | Same process | Separate process or remote |
| Connection | InMemoryTransport (zero latency) | stdio / SSE / Streamable HTTP |
| Registration | `serverFactories` in startup config | Dashboard wizard or REST API |
| Deployment | Ships with your app code | Independent lifecycle |
| Access to app state | Yes (DB pool, caches, services) | No (isolated process) |
| Visibility in dashboard | Needs a DB row (seed or API) | Automatic (stored in DB) |

Both paths produce the same outcome: tools callable as durable activities via `proxyActivities()`.

## External MCP Servers

This section covers [Path B](#path-b-external-dashboard-or-api) — registering servers via the dashboard or API. For in-process servers, see [Path A](#path-a-in-process-serverfactories) above.

Every registration uses the same data model. The dashboard wizard and the REST API are interchangeable views of that data.

### The Registration Data Model

A server registration is a record with these fields. The dashboard wizard collects them across four steps; the API accepts them as a single JSON payload. Same data, two interfaces.

| Field | API field | Wizard step | Description |
|-------|-----------|-------------|-------------|
| Name | `name` | Transport | Unique identifier for the server |
| Description | `description` | Transport | What this server does |
| Transport type | `transport_type` | Transport | `stdio`, `sse`, or `streamable-http` |
| Transport config | `transport_config` | Transport | Connection details — command/args/env for stdio, url for network |
| Auto-connect | `auto_connect` | Transport | Start the connection when Long Tail boots |
| Tags | `tags` | Discovery | Categorize for tool discovery (e.g., `["database", "analytics"]`) |
| Compile hints | `compile_hints` | Discovery | Guidance for the workflow compiler |
| Credential providers | `credential_providers` | Discovery | IAM providers required by tools (e.g., `["github", "openai"]`) |

The wizard's **Test** step calls `POST /api/mcp/servers/test-connection` with the transport fields, and the **Review** step shows the full payload before saving.

#### Dashboard → API mapping

Each wizard step maps directly to API fields:

**Step 1 — Transport.** The mode cards select `transport_type` and determine which `transport_config` fields appear:

| Mode | `transport_type` | `transport_config` |
|------|------------------|--------------------|
| Local Process | `stdio` | `{ "command": "...", "args": [...], "env": {...} }` |
| Network Service (SSE) | `sse` | `{ "url": "..." }` |
| Network Service (Streamable HTTP) | `streamable-http` | `{ "url": "..." }` |
| In-Process | *(managed by the system)* | *(read-only for built-in servers)* |

**Step 2 — Discovery.** Maps directly to `tags`, `compile_hints`, and `credential_providers`.

**Step 3 — Test.** Calls the test-connection endpoint. No data is persisted.

**Step 4 — Review.** Shows the assembled payload. Save calls `POST /api/mcp/servers` (create) or `PUT /api/mcp/servers/:id` (edit).

#### When to use each field

| Field | When to use |
|-------|-------------|
| **Tags** | Always. Good tags make tools discoverable. Workflows like `mcpQuery` filter servers by tags. Use lowercase, hyphenated (e.g., `database`, `image-analysis`). |
| **Compile hints** | When the workflow compiler needs to know about tool ordering, timeouts, retry behavior, or output formats. |
| **Credential providers** | When tools call external APIs that need user-specific credentials. Users are prompted to connect via the Credentials page before tool execution. |
| **Auto-connect** | For servers you always want available. Skip for infrequently used servers. |

### How to Register: Three Scenarios

The registration data model is the same in all three scenarios. Only the transport config differs.

#### Scenario 1: npm MCP Server Package

Many MCP servers are published to npm (`@modelcontextprotocol/server-filesystem`, `@modelcontextprotocol/server-github`, `mcp-server-sqlite`). No wrapper code needed — install the package and register.

There are two binding strategies:

**Early-bound (production)** — install as a dependency, ship in the Docker image:

```bash
npm install @modelcontextprotocol/server-filesystem
```

```json
{
  "transport_type": "stdio",
  "transport_config": {
    "command": "node",
    "args": ["node_modules/@modelcontextprotocol/server-filesystem/dist/index.js", "/data"]
  }
}
```

The package is in `package.json`, locked by `package-lock.json`, built into the image. Deterministic, auditable, no network call at runtime.

**Late-bound (exploration)** — pull on demand via `npx`:

```json
{
  "transport_type": "stdio",
  "transport_config": {
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "/data"]
  }
}
```

The package isn't in your repo, lockfile, or Docker image. It's resolved at runtime — downloaded on first spawn, cached for subsequent connections. Useful for trying out a server without committing to a dependency, or environments where operators add servers without redeploying.

Long Tail serves as the registry that decides which servers to connect, when to spawn them, and how they wire into workflows. The binding strategy is a transport detail.

**Dashboard:** Select **Local Process**, enter the command and args, walk through Discovery/Test/Review.

**API:**

```bash
curl -X POST http://localhost:3000/api/mcp/servers \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "filesystem",
    "transport_type": "stdio",
    "transport_config": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/data"]
    },
    "auto_connect": true,
    "tags": ["files", "storage"]
  }'
```

#### Scenario 2: Remote Server

Point Long Tail at a URL. The server runs elsewhere.

```json
{
  "transport_type": "sse",
  "transport_config": {
    "url": "https://my-server.example.com/mcp"
  }
}
```

For Streamable HTTP, use `"transport_type": "streamable-http"`. Same `transport_config`. A server that authenticates its callers takes `headers`, sent with every request: `"transport_config": { "url": "...", "headers": { "Authorization": "Bearer <token>" } }`.

**Another Long Tail instance** is a remote server like any other. See [Connecting Long Tail Instances](#connecting-long-tail-instances).

**Dashboard:** Select **Network Service**, enter the URL, choose SSE or Streamable HTTP, walk through Discovery/Test/Review.

**API:**

```bash
curl -X POST http://localhost:3000/api/mcp/servers \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "my-remote-server",
    "transport_type": "sse",
    "transport_config": { "url": "https://my-server.example.com/mcp" },
    "tags": ["api", "external"]
  }'
```

#### Scenario 3: Build Your Own

Write a custom MCP server, then register it the same way as Scenarios 1 or 2.

**Create the server** using the MCP SDK:

```typescript
// my-server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const server = new McpServer({ name: 'my-tools', version: '1.0.0' });

server.tool('classify_document',
  { content: z.string() },
  async ({ content }) => {
    const result = await yourClassificationLogic(content);
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  },
);

export default server;
```

**Make it runnable** via stdio (simplest):

```typescript
// bin/serve.ts
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import server from './my-server';

const transport = new StdioServerTransport();
await server.connect(transport);
```

**Register it.** The transport config points at your command — same as any stdio server:

```json
{
  "transport_type": "stdio",
  "transport_config": { "command": "node", "args": ["dist/bin/serve.js"] }
}
```

For in-process servers that run inside the Long Tail process, see the [Writing Your Own MCP Server](#writing-your-own-mcp-server) section above and the architecture guide's [Registering Your Own](architecture.md#registering-your-own) section.

### Test Connection

Test connectivity without saving a registration. The dashboard wizard's Test step and the API endpoint do the same thing — send transport fields, get back a tool list or error.

**Dashboard:** Click "Test Connection" on the Test step.

**API:**

```bash
curl -X POST http://localhost:3000/api/mcp/servers/test-connection \
  -H 'Content-Type: application/json' \
  -d '{
    "transport_type": "stdio",
    "transport_config": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]
    }
  }'
```

Returns `{ "success": true, "tools": [...] }` on success, or `{ "success": false, "error": "..." }` on failure.

### Edit a Registration

**Dashboard:** Click any server row in **MCP > Servers** to open the detail page. All fields are editable. Built-in servers show read-only transport config but allow editing tags, hints, and credential providers.

**API:** `PUT /api/mcp/servers/:id` with any fields to update:

```bash
curl -X PUT http://localhost:3000/api/mcp/servers/$ID \
  -H 'Content-Type: application/json' \
  -d '{
    "tags": ["database", "analytics"],
    "compile_hints": "Returns paginated results. Always pass limit.",
    "credential_providers": ["postgres"]
  }'
```

### Use in a Workflow

Once registered, a server's tools are available as durable activities:

```typescript
import { Durable } from '@hotmeshio/hotmesh';
import { McpClient } from '@hotmeshio/long-tail';

// Get tool functions from a connected MCP server
const tools = await McpClient.toolActivities(serverId);

// Proxy them as durable activities — checkpointed, retried, audited
const { mcp_doc_analyzer_classify } = Durable.workflow.proxyActivities<typeof tools>({
  activities: tools,
  retryPolicy: { maximumAttempts: 3 },
});

export async function classifyDocument(envelope: LTEnvelope) {
  const result = await mcp_doc_analyzer_classify({
    content: envelope.data.content,
  });

  if (result.confidence >= 0.85) {
    return { type: 'return', data: result };
  }

  return {
    type: 'escalation',
    data: result,
    message: 'Low confidence classification',
    role: 'reviewer',
  };
}
```

Tool names are derived from the server name and tool name: `mcp_{serverName}_{toolName}`, with non-alphanumeric characters replaced by underscores.

If the process crashes between an MCP tool call and its checkpoint, HotMesh replays from cache. The external server is not called a second time. This gives you exactly-once semantics over a protocol that doesn't natively guarantee them.

## Built-in Servers

Long Tail ships with built-in MCP servers. For descriptions, see the [architecture guide](architecture.md#built-in-mcp-servers).

| Server | Tags |
|--------|------|
| `long-tail-db-query` | database, query, analytics |
| `long-tail-human-queue` | escalation, human-queue, routing |
| `long-tail-machines` | machines, fleets, mqtt, factory |
| `mcp-workflows-longtail` | workflows, compiled, deterministic |
| `long-tail-workflow-compiler` | compilation, yaml, codegen |
| `long-tail-translation` | translation, language, text-processing |
| `long-tail-vision` | vision, image-analysis, multimodal |
| `long-tail-playwright` | browser-automation, testing, screenshots |
| `long-tail-playwright-cli` | browser-automation, screenshots, scraping, forms |
| `long-tail-docs` | documentation, help, reference |
| `long-tail-file-storage` | storage, files, io |
| `long-tail-http-fetch` | http, api, fetch, network |
| `long-tail-oauth` | authentication, oauth, credentials |
| `long-tail-claude-code` | development, coding, ai-agent, terminal, code-generation |

## Configuration

Pass `mcp` in the `start()` config:

```typescript
import { start } from '@hotmeshio/long-tail';

const { client, shutdown } = await start({
  database: {
    host: 'localhost',
    port: 5432,
    user: 'postgres',
    password: 'postgres',
    database: 'longtail',
  },

  mcp: {
    // Built-in Human Queue MCP server
    server: {
      enabled: true,                    // default: true
      name: 'long-tail-human-queue',    // reported to MCP clients
    },

    // External MCP server IDs to connect on startup
    autoConnect: ['server-uuid-1', 'server-uuid-2'],

    // Or replace the built-in adapter entirely:
    // adapter: new MyCustomMcpAdapter(),
  },
});
```

When `mcp.server.enabled` is `true` (the default), the Human Queue server starts and registers its tools. When `autoConnect` lists server IDs, the adapter looks them up in `lt_mcp_servers` and connects via their configured transport.

## REST API

All routes are mounted at `/api/mcp`. Each route carries the same gate as its `/mcp` twin: registering, editing, deleting, testing, connecting and disconnecting a server require builder access (superadmin or the `engineer` role). Server reads are open to any account; `transport_config` is returned to builders only.

### Server Registration

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/mcp/servers` | List registered servers |
| `POST` | `/api/mcp/servers` | Register a new server |
| `GET` | `/api/mcp/servers/:id` | Get a server by ID |
| `PUT` | `/api/mcp/servers/:id` | Update a server |
| `DELETE` | `/api/mcp/servers/:id` | Delete a server |

**Query parameters** for `GET /api/mcp/servers`:

- `status` — filter by status (`registered`, `connected`, `error`, `disconnected`)
- `auto_connect` — filter by auto-connect (`true`, `false`)
- `limit`, `offset` — pagination

### Connection Management

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/mcp/servers/test-connection` | Test connectivity without saving |
| `POST` | `/api/mcp/servers/:id/connect` | Connect to a server |
| `POST` | `/api/mcp/servers/:id/disconnect` | Disconnect from a server |

### Tool Operations

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/mcp/servers/:id/tools` | List tools on a connected server |
| `POST` | `/api/mcp/servers/:id/tools/:toolName/call` | Call a tool |

**Call a tool:**

```bash
curl -X POST http://localhost:3000/api/mcp/servers/$ID/tools/search/call \
  -H 'Content-Type: application/json' \
  -d '{ "arguments": { "query": "hello" } }'
```

A tool call runs as the caller, or as the `execute_as` account when the caller may act as it, and a built-in tool passes the same manifest gate it carries at `/mcp`.

Server registrations are persisted in PostgreSQL so they survive restarts.

## Database Schema

MCP server registrations are stored in `lt_mcp_servers`:

```sql
CREATE TABLE IF NOT EXISTS lt_mcp_servers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 TEXT UNIQUE NOT NULL,
  description          TEXT,
  transport_type       TEXT NOT NULL CHECK (transport_type IN ('stdio', 'sse', 'streamable-http')),
  transport_config     JSONB NOT NULL DEFAULT '{}'::JSONB,
  auto_connect         BOOLEAN NOT NULL DEFAULT false,
  tool_manifest        JSONB,            -- cached from last listTools()
  tags                 TEXT[],           -- categorization for tag-based tool discovery
  compile_hints        TEXT,             -- per-server instructions for the compilation pipeline
  credential_providers TEXT[] DEFAULT '{}', -- IAM providers required by tools
  status               TEXT NOT NULL DEFAULT 'registered'
                         CHECK (status IN ('registered', 'connected', 'error', 'disconnected')),
  last_connected_at    TIMESTAMPTZ,
  metadata             JSONB,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

The `tool_manifest` column caches the result of `listTools()` on each successful connection, so tools can be enumerated without a live connection.

The `tags` column is a PostgreSQL text array with a GIN index, enabling fast tag-based tool discovery via `findServersByTags(tags, 'any'|'all')`. Workflows like `mcpQuery` discover all tools or filter by user-provided tags.

The `compile_hints` column stores per-server instructions that are injected into the compilation prompt when that server's tools appear in an execution trace. This lets each server provide tool-specific constraints (e.g., timeout requirements, retry policies, ordering rules) that guide the compiler when converting dynamic executions into deterministic workflows.

The `credential_providers` column lists IAM credential providers required by the server's tools. When a user invokes a tool, the system checks whether they have registered credentials for each listed provider. Missing credentials trigger a `MissingCredentialError` with the provider name, prompting the user to connect via the Credentials page.

The schema is created automatically by `migrate()`. See `services/db/schemas/001_initial.sql`.

The test suite verifies the full MCP protocol against real PostgreSQL — no mocks.

## Testing

### InMemoryTransport Pattern

The test suite uses `InMemoryTransport.createLinkedPair()` from the MCP SDK to connect a real client to the real server through linked in-process transports, hitting real PostgreSQL. No mocks.

```typescript
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHumanQueueServer, stopServer } from '../../services/mcp/server';

// Reset singleton, create fresh server
await stopServer();
const server = await createHumanQueueServer({ name: 'test-human-queue' });

// Linked in-memory transports
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
await server.connect(serverTransport);

const client = new McpClient({ name: 'test-client', version: '1.0.0' });
await client.connect(clientTransport);

// Now use client.callTool(), client.listTools(), etc.
```

The shared test utility at `tests/setup/mcp.ts` wraps this pattern as `createMcpTestClient()` and provides:

- `parseMcpResult(result)` — extracts and JSON-parses `result.content[0].text`
- `waitForEscalationViaMcp(client, role, timeout, interval)` — polls `get_available_work` until escalations appear

### Running MCP Tests

```bash
# Human Queue protocol tests plus MCP registry, CRUD, and REST tests (real client, real server, real DB)
npx vitest run tests/services/mcp/servers.test.ts

# Vision MCP server tool tests
npm run test:vision

# All backend tests except those that call a live model
npm test

# Fast backend tests: skips tests/workflows and *.llm.test.ts, blanks LLM keys
npm run test:fast

# Tests that call a live model
npm run test:llm
```

### What the Protocol Tests Prove

The `MCP protocol (InMemoryTransport)` block in `tests/services/mcp/servers.test.ts` includes 9 tests:

1. **Tool discovery**: `listTools()` returns the 7 tools registered by `services/mcp/server`
2. **Create**: `escalate_to_human` writes a real PostgreSQL record
3. **Check**: `check_resolution` reads status from DB
4. **List**: `get_available_work` filters by role
5. **Resolve**: `claim_and_resolve` atomically claims and resolves
6. **Outcome metadata**: `claim_and_resolve` records outcome metadata on the row
7. **Full lifecycle**: escalate -> check -> list -> resolve -> check -> list (empty)
8. **Error: not found**: checking a nonexistent ID returns `isError: true`
9. **Error: already resolved**: claiming a resolved escalation returns `isError: true`

`tests/services/mcp/vision-server.test.ts` covers the Vision server: tool discovery (`analyze_image`, `describe_image`), the missing-LLM-key error for each tool, and independent server instances.

Every protocol test verifies both the MCP response and the actual database state.

## Custom Adapters

The `LTMcpAdapter` interface lets you replace the built-in adapter entirely:

```typescript
interface LTMcpAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  connectClient(serverId: string): Promise<void>;
  disconnectClient(serverId: string): Promise<void>;
  listTools(serverId: string): Promise<LTMcpToolManifest[]>;
  callTool(serverId: string, toolName: string, args: Record<string, any>): Promise<any>;
  toolActivities(serverId: string): Promise<Record<string, (...args: any[]) => Promise<any>>>;
}
```

Pass your implementation in the startup config:

```typescript
await start({
  database: { /* ... */ },
  mcp: {
    adapter: new MyCustomMcpAdapter(),
  },
});
```

The adapter registry follows the same pattern as auth, telemetry, events, and logging — a single-adapter registry with `connect()`/`disconnect()` lifecycle hooks.
