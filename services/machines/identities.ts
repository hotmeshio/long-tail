/**
 * The fleet's identity inside Long Tail: one bot account holding every role
 * the fleet works under. Each escalation names its machine in metadata, so
 * machines come and go without an account of their own. The account is found
 * by name and given any role it is missing. A person's account under that
 * name stops the line from starting.
 */

import { addBotRole, createBot, getBotRoles } from '../iam';
import { getUserByExternalId } from '../user';
import type { LineDef } from '../../lib/machines/line';
import { fleetAccount } from './gateway/provision';

const MEMBER = 'member' as const;
const BOT = 'bot' as const;

/** Make sure the fleet's account exists with its roles; returns its user id. */
export async function ensureFleetAccount(line: LineDef): Promise<string> {
  const account = fleetAccount(line);
  const existing = await getUserByExternalId(account.name);
  if (existing && existing.account_type !== BOT) {
    throw new Error(`"${account.name}" belongs to a person's account; the gateway acts only as a bot account`);
  }
  if (!existing) {
    const bot = await createBot({
      name: account.name,
      description: account.description,
      roles: account.roles.map((role) => ({ role, type: MEMBER })),
    });
    return bot.id;
  }
  const held = new Set((await getBotRoles(existing.id)).map((r) => r.role));
  for (const role of account.roles.filter((r) => !held.has(r))) await addBotRole(existing.id, role, MEMBER);
  return existing.id;
}
