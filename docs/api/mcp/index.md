# MCP Tools Reference

Long Tail exposes its full API surface as MCP (Model Context Protocol) tools. These tools allow AI agents (or Long Tail itself in reflexive mode) to perform any action a human would via the dashboard or REST APIs.

**Endpoint**: `POST /mcp` — see [MCP Endpoint](../http/mcp-endpoint.md) for connection examples, authentication, and scope filtering.

## Exposure Control

Configure which tools are exposed when Long Tail acts as an MCP server:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `mcp.exposure.readOnly` | boolean | false | Only expose tools marked `read_safe` |
| `mcp.exposure.hideAiWhenUnavailable` | boolean | true | Hide AI-dependent servers when no API key |
| `mcp.exposure.allowServers` | string[] | — | Explicit server allowlist |
| `mcp.exposure.denyServers` | string[] | — | Server denylist |

## Built-in Servers

These servers ship with the product and reflect the core API surface:

| Server | Category | Tools | Description |
|--------|----------|-------|-------------|
| [long-tail-admin](admin.md) | System | 129 | Unified system management — tasks, escalations, guided retention, agents, workflows, users, etc. |
| [long-tail-human-queue](human-queue.md) | Automation | 10 | Escalation workflow primitives (durable pause + signal) |
| [long-tail-file-storage](file-storage.md) | Data | 4 | Managed file storage (MinIO/GCS/S3) |
| [long-tail-http-fetch](http-fetch.md) | Data | 3 | HTTP client for external requests |
| [long-tail-schema-exchange](schema-exchange.md) | Data | 2 | Schema-validated HTTP exchange with credential resolution |
| [long-tail-oauth](oauth.md) | System | 3 | OAuth token management and refresh |
| [long-tail-knowledge](knowledge.md) | Data | 10 | Persistent JSONB knowledge store |
| [long-tail-docs](docs.md) | Reference | 3 | Documentation search and retrieval |
| [long-tail-events](events.md) | Communication | 4 | Event bus pub/sub |
| [long-tail-vision](vision.md) | Analysis | 2 | Image analysis via LLM vision (AI key required) |
| [long-tail-translation](translation.md) | Analysis | 1 | Text translation via LLM (AI key required) |
| [long-tail-claude-code](claude-code.md) | Development | 2 | Agentic code execution (AI key required) |

## Example Servers

These servers are included as examples of how to extend Long Tail with additional MCP capabilities. They demonstrate the registration pattern for adding browser automation or other domain-specific tools:

| Server | Category | Tools | Description |
|--------|----------|-------|-------------|
| long-tail-playwright | Automation | 9 | Low-level browser automation via Playwright (requires binary) |
| long-tail-playwright-cli | Automation | 5 | High-level browser automation |
| long-tail-gmail | Communication | 5 | Gmail integration (OAuth) |
| long-tail-image-tools | Media | 12 | Image processing via sharp |
| [long-tail-ortho](ortho.md) | Automation | 4 | Drives the `ortho-pipeline` example workflow: submit orders, complete stage escalations, track status |

See `examples/mcp-servers/` for the registration pattern.

## Read-Safe Classification

Every tool is classified as either **read-safe** (query-only, no side effects) or **write** (modifies state). When `mcp.exposure.readOnly` is enabled, only read-safe tools are available to external MCP consumers. A caller whose key or OAuth grant is read-only sees the same read-safe subset.

Each tool also declares a role gate (`caller`, `admin`, `builder`, `roleManager`, or `superadmin`), and a tool appears only to accounts that hold it. A tool may also name a grant, such as `retention`; it then appears only to an OAuth client the person granted that ability at consent. See the MCP guide's [Access](../../mcp.md#access-which-tools-and-which-records) section and [MCP access](../../mcp-access.md).
