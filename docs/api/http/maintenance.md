# Maintenance API

The maintenance API reads the automated database cleanup configured in `start()` (`maintenance: true` runs the default schedule, Sundays at 2 AM). The configuration lives in code; change it there and redeploy. Clean up jobs, streams and escalations with [guided retention](retention.md).

For background on what maintenance does and how rules work, see [Maintenance](../maintenance.md).

## Get current configuration

```
GET /api/config/maintenance
```

**Response 200:**

```json
{
  "config": {
    "schedule": "0 2 * * *",
    "rules": [
      { "target": "streams", "olderThan": "7 days", "action": "delete" },
      { "target": "jobs", "olderThan": "7 days", "action": "delete", "hasEntity": false },
      { "target": "jobs", "olderThan": "7 days", "action": "prune", "hasEntity": true },
      { "target": "jobs", "olderThan": "90 days", "action": "delete", "pruned": true }
    ]
  },
  "active": true
}
```

The `active` field indicates whether the maintenance cron is currently running.

## Update configuration

`PUT /api/config/maintenance` is retired. It answers:

```
HTTP/1.1 410 Gone
Link: </api/maintenance/retention>; rel="successor-version"

{ "error": "This route is retired; use guided retention at /api/maintenance/retention", "successor": "/api/maintenance/retention" }
```
