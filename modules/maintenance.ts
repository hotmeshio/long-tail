import type { LTMaintenanceConfig } from '../types/maintenance';

/**
 * Default maintenance rules.
 *
 * Rules 1 to 4 (streams and jobs) are deprecated: guided retention
 * (DB Maintenance, `/api/maintenance/retention`) replaces them with reviewed,
 * confirmed, paced sessions and schedules. They still run when configured.
 * Rule 5 (oauth) is current.
 *
 * Schedule: weekly on Sundays at 2 AM.
 *
 * Rules (executed sequentially):
 * 1. Delete stream messages older than 30 days
 * 2. Delete transient jobs (entity IS NULL) older than 30 days
 * 3. Strip execution artifacts from entity jobs older than 30 days
 *    (preserves jdata, udata, jmark, hmark — exports always work)
 * 4. Hard-delete pruned jobs older than 180 days
 * 5. Delete OAuth server rows (expired codes and tokens, unused or revoked
 *    grants, clients never consented to) older than 7 days
 *
 * Conservative defaults — execution artifacts (activity inputs, stream
 * history) are needed for rich export data. Pruning too early strips
 * inputs from the execution timeline.
 */
export const defaultMaintenanceConfig: LTMaintenanceConfig = {
  appId: 'durable',
  schedule: '0 2 * * 0',
  rules: [
    {
      target: 'streams',
      action: 'delete',
      olderThan: '30 days',
    },
    {
      target: 'jobs',
      action: 'delete',
      olderThan: '30 days',
      hasEntity: false,
    },
    {
      target: 'jobs',
      action: 'prune',
      olderThan: '30 days',
      hasEntity: true,
    },
    {
      target: 'jobs',
      action: 'delete',
      olderThan: '180 days',
      pruned: true,
    },
    {
      target: 'oauth',
      action: 'delete',
      olderThan: '7 days',
    },
  ],
};
