import { Router } from '../../lib/http';

import { registerListRoutes } from './list';
import { registerBulkRoutes } from './bulk';
import { registerMetadataRoutes } from './metadata';
import { registerAccumulateRoutes } from './accumulate';
import { registerSingleRoutes } from './single';
import { registerResolveRoutes } from './resolve';
import { registerFacetRoutes } from './facets';
import { registerAnalyticsRoutes } from './analytics';
import { registerRelatedRoutes } from './related';
import { registerWaitRoutes } from './waits';
import { lockedFacetsMode } from '../../services/role/locked-facets';

// An unknown LT_LOCKED_FACETS stops startup rather than failing each patch.
lockedFacetsMode();

const router = Router();

// Registration order matters: literal paths before parameterized /:id routes.

// GET /, /available, /types, /stats
registerListRoutes(router);

// POST /waits
registerWaitRoutes(router);

// POST /release-expired, PATCH /priority, POST /bulk-claim,
// POST /bulk-assign, PATCH /bulk-escalate, POST /bulk-triage
registerBulkRoutes(router);

// GET /by-metadata, POST /bind, POST /claim-by-metadata, POST /resolve-by-metadata
registerMetadataRoutes(router);

// POST /accumulate-by-signal-key, /accumulate-by-metadata,
// /remove-item-by-signal-key, /remove-item-by-metadata,
// POST /:id/accumulate, POST /:id/remove-item, GET /:id/items
registerAccumulateRoutes(router);

// POST /search-by-facets, /claim-groups, /claim-by-facets
registerFacetRoutes(router);

// POST /aggregate-by-facets, /timeline-by-facet
registerAnalyticsRoutes(router);

// POST /related, /related/rows
registerRelatedRoutes(router);

// PATCH /:id/escalate, GET /by-workflow/:workflowId,
// GET /:id, POST /:id/claim, POST /:id/release
registerSingleRoutes(router);

// POST /:id/resolve
registerResolveRoutes(router);

export default router;
