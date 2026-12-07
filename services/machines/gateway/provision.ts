/**
 * Identity. A fleet acts in Long Tail as one bot account holding every role
 * its machines and its gateway work under; each escalation names the machine
 * it concerns. At boot the gateway logs in, makes sure the account exists
 * with its roles, and mints a fresh session key, revoking the previous one.
 */

import { controllerId, operatorRole, receiverRoles, stationRoles, type LineDef } from '../../../lib/machines/line';
import type { LtHttp } from './lt-http';

export const SESSION_KEY_NAME = 'machine-gateway-session';

export interface FleetAccount {
  name: string;
  displayName: string;
  description: string;
  roles: string[];
}

/** The account a fleet acts as. */
export function fleetAccount(line: LineDef): FleetAccount {
  return {
    name: controllerId(line),
    displayName: `Fleet ${line.siteId}/${line.lineId}`,
    description: `Machine fleet ${line.siteId}/${line.lineId}: acts for its machines and raises operator escalations`,
    roles: [...new Set([...stationRoles(line), ...receiverRoles(line), operatorRole(line)])],
  };
}

/** A builder token: LT_GATEWAY_TOKEN when set, otherwise a username/password login. */
export async function adminToken(http: LtHttp, env: Record<string, string | undefined>): Promise<string> {
  if (env.LT_GATEWAY_TOKEN) return env.LT_GATEWAY_TOKEN;
  const username = env.LT_GATEWAY_USERNAME;
  const password = env.LT_GATEWAY_PASSWORD;
  if (!username || !password) throw new Error('the gateway needs LT_GATEWAY_TOKEN, or LT_GATEWAY_USERNAME and LT_GATEWAY_PASSWORD');
  const { token } = await http.request<{ token: string }>('POST', '/auth/login', null, { username, password });
  return token;
}

async function ensureBot(http: LtHttp, admin: string, account: FleetAccount): Promise<string> {
  const page = await http.request<{ bots: { id: string; external_id: string }[] }>(
    'GET', `/bot-accounts?search=${encodeURIComponent(account.name)}&limit=50`, admin,
  );
  const found = page.bots.find((b) => b.external_id === account.name);
  if (found) {
    const { roles } = await http.request<{ roles: { role: string }[] }>('GET', `/bot-accounts/${found.id}/roles`, admin);
    const held = new Set(roles.map((r) => r.role));
    for (const role of account.roles.filter((r) => !held.has(r))) {
      await http.request('POST', `/bot-accounts/${found.id}/roles`, admin, { role, type: 'member' });
    }
    return found.id;
  }
  const bot = await http.request<{ id: string }>('POST', '/bot-accounts', admin, {
    name: account.name,
    display_name: account.displayName,
    description: account.description,
    roles: account.roles.map((role) => ({ role, type: 'member' })),
  });
  return bot.id;
}

async function mintSessionKey(http: LtHttp, admin: string, botId: string): Promise<string> {
  const { keys } = await http.request<{ keys: { id: string; name: string }[] }>('GET', `/bot-accounts/${botId}/api-keys`, admin);
  for (const key of keys.filter((k) => k.name === SESSION_KEY_NAME)) {
    await http.request('DELETE', `/bot-accounts/${botId}/api-keys/${key.id}`, admin);
  }
  const { rawKey } = await http.request<{ rawKey: string }>('POST', `/bot-accounts/${botId}/api-keys`, admin, { name: SESSION_KEY_NAME });
  return rawKey;
}

/** Ensure the fleet's account and mint its session key; returns the bearer token. */
export async function provisionFleetAccount(http: LtHttp, admin: string, line: LineDef): Promise<string> {
  return mintSessionKey(http, admin, await ensureBot(http, admin, fleetAccount(line)));
}
