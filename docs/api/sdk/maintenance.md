# lt.maintenance

Read the automated maintenance cron configured in `start()`. Clean up jobs, streams and escalations with [`lt.retention`](retention.md).

## getConfig

Return the current maintenance cron configuration and whether it is active.

```typescript
const result = lt.maintenance.getConfig();
```

**Parameters:** None

**Returns:** `LTApiResult<{ config: LTMaintenanceConfig | null, active: boolean }>`

**Auth:** Not required

---

## updateConfig

> **Deprecated.** Set the maintenance configuration in `start()`; clean up with [`lt.retention`](retention.md). Its HTTP route, `PUT /api/config/maintenance`, answers `410 Gone`.

Replace this process's maintenance configuration and restart its cron. The configuration is held in memory, so other containers keep theirs and a restart returns to the `start()` configuration.

```typescript
const result = await lt.maintenance.updateConfig({
  schedule: '0 3 * * *',
  rules: [
    { target: 'streams', action: 'delete', olderThan: '7 days' },
    { target: 'jobs', action: 'prune', olderThan: '90 days', hasEntity: true },
  ],
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `schedule` | `string` | Yes | Cron expression (e.g. `'0 3 * * *'`) |
| `rules` | `LTMaintenanceRule[]` | Yes | Ordered list of maintenance rules |

Each `LTMaintenanceRule` has:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `target` | `'streams' \| 'jobs' \| 'escalations' \| 'oauth'` | Yes | Which resource to target. `oauth` ages out the `/mcp` authorization server's clients, grants, codes and refresh tokens; the others are deprecated in favor of guided retention |
| `action` | `'delete' \| 'prune'` | Yes | `delete` = hard-delete rows; `prune` = strip execution artifacts |
| `olderThan` | `string` | Yes | Retention window, e.g. `'7 days'`, `'90 days'` |
| `hasEntity` | `boolean` | No | When target is `jobs`: true = entity jobs, false = transient |
| `pruned` | `boolean` | No | When true, only target jobs already pruned |

**Returns:** `LTApiResult<{ config: LTMaintenanceConfig, restarted: true }>`

**Auth:** Not required
