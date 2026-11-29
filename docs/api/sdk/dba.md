# lt.dba

> **Deprecated.** Use [`lt.retention`](retention.md): a reviewed plan, a typed confirmation, and a paced session with a minimum retention per table. `lt.dba` still runs in process; its HTTP routes answer `410 Gone`.

On-demand cleanup of the HotMesh tables in PostgreSQL, and deployment of the server-side prune function.

## prune

Delete expired rows from an app schema: completed jobs, processed stream messages, and optionally execution attributes.

```typescript
const result = await lt.dba.prune({
  appId: 'durable',
  expire: '7 days',
  jobs: true,
  streams: true,
  entities: ['order', 'invoice'],
});
```

**Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `appId` | `string` | Yes | App schema to prune |
| `expire` | `string` | No | PostgreSQL interval: only rows older than this |
| `jobs` | `boolean` | No | Delete expired jobs |
| `streams` | `boolean` | No | Delete processed stream messages |
| `engineStreams` | `boolean` | No | Delete processed engine stream messages |
| `engineStreamsExpire` | `string` | No | Interval for engine stream messages |
| `workerStreams` | `boolean` | No | Delete processed worker stream messages |
| `workerStreamsExpire` | `string` | No | Interval for worker stream messages |
| `attributes` | `boolean` | No | Strip execution attributes from jobs |
| `entities` | `string[]` | No | Limit pruning to these entity types |
| `pruneTransient` | `boolean` | No | Include transient jobs (entity is null) |
| `keepHmark` | `boolean` | No | Keep `hmark` attributes while stripping |

**Returns:** `LTApiResult<PruneResult>`

**Auth:** Not required

---

## deploy

Deploy the server-side prune function to an app schema. Safe to call repeatedly. Guided retention needs no deployed function.

```typescript
const result = await lt.dba.deploy('durable');
```

**Parameters:** `appId: string`

**Returns:** `LTApiResult<{ ok: true }>`

**Auth:** Not required
