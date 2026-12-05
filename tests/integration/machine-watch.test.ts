/**
 * A machine watch through the public API, against the machines override:
 *   docker compose -f docker-compose.yml -f docker-compose.nats.yml -f docker-compose.machines.yml up -d --build
 *   MACHINE_SIM_URL=http://localhost:8090 npm run test:integration:skip-reset -- machine-watch
 *
 * A watchMachine workflow parks a watch on the press while a unit rides the
 * line; the gateway hears the press over the site broker, adds the items the
 * watch takes and resolves it as the press's bot when the press finishes.
 */

import { describe, it, expect, beforeAll } from 'vitest';

import { UNIT_ROUTE_WORKFLOW } from '../../examples/workflows/machine-line/workflows/route';
import { WATCH_MACHINE_WORKFLOW } from '../../examples/workflows/machine-line';
import { readFleet } from '../../examples/workflows/machine-line/fleet';
import { FACTORY_FLEET_PATH, loadManifests, manifestSteps } from '../../examples/workflows/machine-line/manifests';
import { exitRole } from '../../lib/machines/line';
import { commandTarget } from '../../services/machines/commands';

const BASE_URL = process.env.LT_BASE_URL || 'http://localhost:3000';
const LINE = readFleet(FACTORY_FLEET_PATH);
const AUTOMATED = manifestSteps(LINE, loadManifests().automated);
const SIM_URL = process.env.MACHINE_SIM_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let token = '';

async function call(url: string, method = 'GET', body?: unknown, auth = true): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...(auth && token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status}: ${JSON.stringify(data)}`);
  return data;
}
const api = (path: string, method?: string, body?: unknown) => call(`${BASE_URL}/api${path}`, method, body);
const sim = (path: string, method?: string, body?: unknown) => call(`${SIM_URL}${path}`, method, body, false);

async function eventually<T>(read: () => Promise<T | undefined | null | false>, ms = 120_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(500);
  }
}

const resultOf = (workflowId: string) => eventually(async () => {
  const resp = await api(`/workflows/${workflowId}/result`);
  return resp?.result?.data?.machineId ? resp.result.data : null;
}, 180_000);

describe.skipIf(!SIM_URL)('a machine watch over the site broker', () => {
  beforeAll(async () => {
    token = (await call(`${BASE_URL}/api/auth/login`, 'POST', { username: 'superadmin', password: 'l0ngt@1l' }, false)).token;
  });

  it('wakes the workflow once, when the press finishes, with its items and aggregates', async () => {
    const key = `IW${Date.now().toString(36)}`;
    const watchId = `wm-${key}`;
    await api(`/workflows/${WATCH_MACHINE_WORKFLOW}/invoke`, 'POST', {
      workflowId: watchId,
      data: {
        ...commandTarget(LINE, 'press-01'), requestKey: key,
        spec: {
          take: { started: { key: 'started:{unitId}' }, finished: { key: 'finished:{unitId}', keep: ['result'] } },
          aggregate: { finished: { from: 'finished', reduce: 'count' } },
          until: { on: 'finished' },
        },
      },
    });
    const watch = await eventually(async () => {
      const page = await api(`/escalations?type=machine-watch&limit=50`);
      return (page.escalations ?? []).find((r: any) => r.workflow_id === watchId && r.assigned_to);
    }, 30_000);
    expect(watch).toMatchObject({ role: commandTarget(LINE, 'press-01').role, status: 'pending' });

    const unit = `${key}-A`;
    await api(`/workflows/${UNIT_ROUTE_WORKFLOW}/invoke`, 'POST', {
      workflowId: `mur-${key}`,
      data: {
        siteId: LINE.siteId, lineId: LINE.lineId, routeKey: key, orderRef: `ORD-${key}`, exitRole: exitRole(LINE),
        units: [{ unitId: unit, carrierId: `CR-${unit}` }], steps: AUTOMATED, handoffTimeout: '3m',
      },
    });

    const data = await resultOf(watchId);
    expect(data).toMatchObject({ machineId: 'press-01', trigger: 'resolve', matched: 'on:finished', aggregate: { finished: 1 } });
    expect(data.items).toEqual(['seed', `started:${unit}`, `finished:${unit}`]);

    // A person takes the unit off the last machine, so the line is free for the next test.
    const exit = await eventually(async () => {
      const page = await api(`/escalations/by-metadata?key=jobId&value=${encodeURIComponent(`${key}-exit`)}&limit=5`);
      return (page.escalations ?? []).find((r: any) => r.status === 'pending');
    });
    await eventually(async () => {
      const { items = [] } = await api(`/escalations/${exit.id}/items`);
      return items.some((i: any) => i.itemKey === `released:${unit}`);
    });
    expect((await sim(`/sim/${exit.metadata.fromMachine}/unload`, 'POST', { unitId: unit })).result).toBe(true);
    await api(`/escalations/${exit.id}/resolve`, 'POST', { resolverPayload: { received: true, receiver: 'integration-test' } });
  }, 240_000);
});
