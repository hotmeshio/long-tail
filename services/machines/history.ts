/**
 * A machine's history: every escalation it touched, newest first. Handoffs
 * name it as `toMachine` or `fromMachine`; everything else (commands,
 * watches, alarms, requests, holds, ready and offline escalations) as
 * `machineId`. One scoped faceted search over all of them, so the caller
 * sees only what their roles may read.
 */

import { getEscalationReadScope } from '../../api/escalations/helpers';
import * as escalationService from '../escalation';
import type { LTEscalationRecord } from '../../types';

export const HISTORY_PAGE = 50;
export const HISTORY_PAGE_MAX = 200;

export interface MachineHistoryQuery {
  siteId: string;
  fleetId: string;
  machineId: string;
  /** `pending` for what is open now; every status when unset. */
  status?: string;
  /** One escalation type, such as `machine-watch`; every type when unset. */
  type?: string;
  limit?: number;
  offset?: number;
}

export interface MachineHistoryPage {
  escalations: LTEscalationRecord[];
  total: number;
  limit: number;
  offset: number;
}

const MACHINE_FACETS = ['toMachine', 'fromMachine', 'machineId'] as const;
const FLEET_FACETS = ['fleetId', 'lineId'] as const;

/** Every facet set that names this machine in this fleet. */
export function machineFacetSets(siteId: string, fleetId: string, machineId: string): Record<string, string>[] {
  return FLEET_FACETS.flatMap((fleetKey) => MACHINE_FACETS.map((machineKey) => ({ siteId, [fleetKey]: fleetId, [machineKey]: machineId })));
}

export async function machineHistory(userId: string, query: MachineHistoryQuery): Promise<MachineHistoryPage> {
  const limit = Math.min(Math.max(1, query.limit ?? HISTORY_PAGE), HISTORY_PAGE_MAX);
  const offset = Math.max(0, query.offset ?? 0);
  const scope = await getEscalationReadScope(userId);
  if (!scope.global && !scope.allRoles.length && !scope.selfRoles.length) return { escalations: [], total: 0, limit, offset };
  const { escalations, total } = await escalationService.searchEscalationsFaceted({
    global: scope.global,
    visibleRoles: scope.global ? undefined : scope.allRoles,
    selfRoles: scope.global ? undefined : scope.selfRoles,
    meUserId: userId,
    facet: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { types: [query.type] } : {}),
      anyOf: machineFacetSets(query.siteId, query.fleetId, query.machineId),
      orderBy: [{ field: 'created_at', direction: 'desc' }],
    },
    limit,
    offset,
  });
  return { escalations, total, limit, offset };
}
