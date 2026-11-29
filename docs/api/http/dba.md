# DBA API

`POST /api/dba/prune` and `POST /api/dba/deploy` are retired. Each answers:

```
HTTP/1.1 410 Gone
Link: </api/maintenance/retention>; rel="successor-version"

{ "error": "This route is retired; use guided retention at /api/maintenance/retention", "successor": "/api/maintenance/retention" }
```

Clean up jobs, streams and escalations with [guided retention](retention.md): a reviewed plan, a typed confirmation, and a paced session that stops at the planned counts, with a minimum retention per table. Guided retention needs no deployed database function.
