import { DBA, type Types } from '@hotmeshio/hotmesh';

import { connectDedicatedClient } from '../../lib/db';

import { APPS_CACHE_MS } from './constants';
import { RetentionError } from './errors';
import type { RetentionClient } from './types';

let cached: { apps: Types.RetentionApp[]; at: number } | null = null;

/** HotMesh app schemas holding jobs and stream tables, reused briefly. */
export async function discoverApps(client?: RetentionClient): Promise<Types.RetentionApp[]> {
  if (cached && Date.now() - cached.at < APPS_CACHE_MS) return cached.apps;
  const own = client ? null : await connectDedicatedClient();
  try {
    const apps = await DBA.discoverRetentionApps((client ?? own) as any);
    cached = { apps, at: Date.now() };
    return apps;
  } finally {
    await own?.end();
  }
}

export async function assertKnownApp(appId: string, client: RetentionClient): Promise<void> {
  const apps = await discoverApps(client);
  if (!apps.some((a) => a.schema === appId)) {
    const known = apps.map((a) => a.schema).join(', ') || 'none';
    throw new RetentionError(400, `appId ${appId} has no jobs or stream tables; known: ${known}`);
  }
}

/** Forget discovered apps. Used in tests. */
export function clearAppsCache(): void {
  cached = null;
}
