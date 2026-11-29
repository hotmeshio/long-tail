# MCP access

An MCP client acts with the access a person gives it at consent. Long Tail grants that access in three levels, and each one needs its own yes.

## The three levels

| Level | Scope | The client may |
|---|---|---|
| **Read-only** (`read_only`) | `mcp:read` | Read what the person can read, and run workflows marked read-safe |
| **As me** (`just_me`) | `mcp:full` | Do what the person can do: claim, resolve, invoke and administer wherever their roles allow |
| **Granted abilities** | `policy.grants` | Use one named ability beyond the preset, given on its own at consent |

Read-only and As me are presets: the person picks one. A granted ability is a separate checkbox on the consent page, off by default, offered only to a person who holds the capability it needs. It suits a module where acting by proxy calls for a deliberate, specific permission even from someone with full rights, such as deleting data.

The first granted ability is **`retention`**, labeled **Also allow DB Maintenance**. It is offered to people with builder access (superadmin, or the `engineer` role) and lets the client review and run guided-retention sessions. The grant is stored on the OAuth grant as `policy: { preset, grants: ['retention'] }`.

## What each caller reaches

A tool that names a grant answers only to an OAuth client holding that grant, and only while the person still holds the tool's capability gate. With a read-only preset, a granted client sees only the read-safe tools of that ability.

| Caller | Preset tools | Granted-ability tools |
|---|---|---|
| OAuth client with the grant | By preset and role | Yes, while the person holds the gate |
| OAuth client without the grant | By preset and role | Hidden |
| Dashboard token (JWT) at `/mcp` | By role | Hidden |
| Service-account (bot) API key | By key scope and role | Hidden |
| `POST /api/mcp/servers/:id/tools/:name/call` | By role | `403` |
| Built-in LLM agents and workflows | By the workflow's principal | Never listed, never run |

The tool handler checks the grant on every call as well, so internal dispatch, which carries no OAuth grant, is refused.

## Retention tools

On `long-tail-admin`, native engine only. Gate `builder`, grant `retention`.

| Tool | Read-safe | Does |
|---|---|---|
| `get_retention_overview` | Yes | Table sizes, row counts, oldest rows, the active session |
| `review_retention` | Yes | Dry run; returns a signed plan (15 minutes) and its confirmation phrase |
| `start_retention_session` | No | Starts a session from the plan token and the phrase |
| `get_retention_session` | Yes | One session's status, progress, rate and guardrails |
| `list_retention_sessions` | Yes | Session history, newest first |
| `control_retention_session` | No | Pause, resume or cancel after the current batch |

Schedules are managed on the dashboard, over [HTTP](api/http/retention.md) and in the [SDK](api/sdk/retention.md). Each tool's parameters are in the [admin reference](api/mcp/admin.md#retention); how sessions work is in [Guided retention](retention.md).

## Granting and revoking

The consent page offers the presets, then any abilities the person may grant. `POST /api/oauth/authorize` takes `{ preset, grants?: ['retention'] }`: an unknown grant answers `400`, and a grant the person may not give answers `403`. `GET /api/oauth/presets` returns `{ presets, grants }` for the signed-in person.

**Connected apps** in the user menu lists each client with its preset and a **DB Maintenance** badge when it holds the grant. Disconnect ends all of the client's access at once; connect again from the client to grant a different set.

## Adding a granted ability

A module that deserves its own consent names a grant on its tools' manifest entries:

```typescript
{ name: 'start_retention_session', gate: 'builder', grant: 'retention', read_safe: false, description: '...', inputSchema: { ... } }
```

The grant joins `LTMcpGrant` and `MCP_GRANTS`, with the capability a person needs to give it in `MCP_GRANT_GATE`. The handler calls `grantedCaller(extra, grant)`, which returns the `/mcp` caller when its OAuth grant holds the ability and throws otherwise. The consent page and Connected apps carry its label.

See [MCP](mcp.md#connect-with-oauth) for connecting a client.
