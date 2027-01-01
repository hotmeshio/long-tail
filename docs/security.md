# Browser Security

The dashboard shows values that people, workflows and agents submit: form answers, markdown fields, help text with `{{…}}` tokens, announcements, workflow results. This page covers how those values reach the screen and the settings a deployment uses to tighten the browser's policy around them.

## Rendered content

Every value renders as text. Markdown formatting applies (headings, lists, emphasis, tables, code, links), and any HTML inside a value displays as written: `<b>` reads as `<b>`, and a `<script>` never runs. This holds wherever markdown renders: markdown widgets, the outline view of the JSON viewer, `x-lt-help` and its tokens, announcements, scan copy and the docs drawer.

Links keep `http`, `https`, `mailto` and `tel` targets and relative paths. A link to any other scheme shows its text only.

Two schema-driven destinations follow the same rule:

| Declaration | Accepts | Otherwise |
|---|---|---|
| `x-lt-transition-done` | an in-app path, or an `http`/`https` address | the page returns to where it came from |
| `x-lt-viewport` `src`, `onPending`, `onResolved` | a relative path, or an `http`/`https` address | the viewport shows a notice in place of the frame |

## Security headers

Long Tail sets security headers on its own responses once a deployment turns them on. Off is the default.

```bash
LT_SECURITY_HEADERS=report-only   # off | enforce | report-only
LT_CSP_DIRECTIVES="frame-src https://forms.example.com; img-src https://files.example.com"
LT_CSP_REPORT_URI=https://csp.example.com/report
LT_HSTS="max-age=31536000; includeSubDomains"
```

Or in code, which takes precedence over the env:

```typescript
await start({
  server: {
    securityHeaders: {
      contentSecurityPolicy: {
        reportOnly: true,
        directives: { 'frame-src': ['https://forms.example.com'] },
        reportUri: 'https://csp.example.com/report',
      },
      strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    },
  },
});
```

An embedding host sets the same policy on the adapter, before `getRouter()`:

```typescript
const adapter = new LTExpressAdapter();
adapter.setSecurityHeaders({ contentSecurityPolicy: { directives: { 'frame-src': ['https://forms.example.com'] } } });
app.use('/admin/longtail', adapter.getRouter());
```

With headers on, every response carries:

| Header | Value |
|---|---|
| `Content-Security-Policy` (or `-Report-Only`) | the baseline below plus your added sources |
| `Referrer-Policy` | `strict-origin-when-cross-origin`, or `referrerPolicy` |
| `X-Content-Type-Options` | `nosniff` |
| `Strict-Transport-Security` | `LT_HSTS` or `strictTransportSecurity`, when set |

`X-Powered-By` is removed. The CSP is appended, so a policy the host already set stays in force and browsers enforce both. A host's own `Referrer-Policy` and `Strict-Transport-Security` are kept.

### The baseline

```
default-src 'self'
script-src 'self'
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com
font-src 'self' https://fonts.gstatic.com
img-src 'self' data: blob:
connect-src 'self' ws: wss:
worker-src 'self' blob:
object-src 'none'
base-uri 'self'
frame-ancestors 'self'
```

Added sources join a directive; a directive the baseline leaves out is created. Add the origins your deployment uses:

| Your deployment uses | Add |
|---|---|
| `x-lt-viewport` iframes | `frame-src <form origin>` |
| Files on S3 or MinIO (`LT_S3_PUBLIC_ENDPOINT`) | `img-src`, `connect-src` and `frame-src` for that endpoint |
| Branding images on another host | `img-src <host>` |
| A NATS WebSocket on another origin | covered by `ws:` and `wss:` |
| Long Tail framed inside a host page on another origin | `frame-ancestors <host origin>` |

Start with `report-only`, watch the reports or the browser console, add sources, then switch to `enforce`. A malformed directive or source stops startup with the setting named.

## Stored files

`/api/files` serves stored files to signed links (`docs/hitl/files.md`). Every file carries `X-Content-Type-Options: nosniff` and `Cache-Control: private, max-age=300`. HTML, SVG, XML and script files are the types a browser can run script from, and `LT_FILE_ACTIVE_CONTENT` sets how they are served:

| Value | HTML, SVG, XML, script |
|---|---|
| `sandbox` (default) | shown inline in an isolated origin (`Content-Security-Policy: sandbox allow-scripts`); their scripts run without the dashboard's session |
| `attachment` | downloaded |
| `inline` | shown inline on the dashboard's origin |

Images, PDFs and text are served inline in every mode.

## Live updates (Socket.IO)

Socket.IO admits any origin by default. List the origins that serve the dashboard to admit only those, on both the polling and WebSocket transports:

```bash
LT_SOCKET_CORS_ORIGINS=https://lt.example.com,https://admin.example.com
```

or `start({ server: { socketCorsOrigins: [...] } })`, or `new SocketIOEventAdapter({ corsOrigins: [...] })`. Clients that send no `Origin` header (server-side consumers) connect as before; the authenticator still checks every token.

## Dashboard credentials

A password sign-in keeps the username and password in the tab's session storage, so the token renews silently before it expires. Set `LT_DASHBOARD_CREDENTIAL_REFRESH=off` to keep only the token: the password is never stored, and when the token expires the person signs in again. SSO sign-ins renew through the host exchange in either mode.

## The API

`/api` answers same-origin requests carrying a bearer token, with no CORS headers. The OAuth discovery and token endpoints for MCP clients answer any origin, which those clients require.

A bot key's scopes narrow it. `mcp:allow:<tool>` entries hold a key to named `/mcp` tools, and `LT_KEY_SCOPE_ENFORCEMENT=enforce` makes a key that carries scopes but not `api:write` read-only on `/api` (`report-only` logs instead; `off` is the default). See [Key scopes](iam.md#key-scopes).

`read_escalation_file` returns a row's file content over `/mcp` to a reader of the row. It is off until `mcp.exposure.escalationFileRead` or `LT_MCP_ESCALATION_FILE_READ` turns it on; a host that puts `/api/files` behind stronger checks than `/mcp` should leave it off.

### Stored invocations

A record that names a workflow is an invocation request, checked like `invoke_workflow` when it is written:

- **Escalations.** A row's `workflow_type` is checked against its creator when the row is created and again, from live grants, before a resolution re-runs it. A person never chooses the workflow a resolution starts. See [Escalations](api/http/escalations.md#what-happens-during-resolution).
- **Signal targets.** `metadata.signal_id` and `metadata.signal_routing` name the running workflow a resolution signals. A workflow writes them for its own row. The API refuses them wherever a caller supplies metadata: create, open wait, claim, bind, accumulate and batch-item resolution. A resolve's metadata lands on the row it settles, which no resolution reads again.
- **Locked facets.** A role's `properties.locked_facets` keeps a patch from changing those facets once a row carries them. See [Locked facets](hitl/resolution.md#locked-facets).
- **Workflow configs.** A config's schedule starts its workflow on its queue as its `execute_as`. A workflow that acts with system authority, or one on the `long-tail-system` queue, is a superadmin's to configure, and the envelope's `lt` identity comes from `execute_as`.
- **Agent schedules.** A schedule's `workflow_type` is checked against whoever configures the agent.
- **Task records.** `POST /api/tasks` takes builder access. A workflow records its own tasks.
- **Invoke options.** The queue, workflow and acting identity of an invocation come from the workflow's config and the caller's token; values placed in `options` never replace them.
