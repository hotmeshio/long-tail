import { getPool } from '../../lib/db';
import { createBot } from '../iam/bots';
import { GET_USER_BY_EXTERNAL_ID } from '../iam/sql';
import { grantRoleIfAbsent } from '../user/roles';

import type { ResolvedBroker } from './config';
import { ROLES_PRESENT } from './sql';

const UNIQUE_VIOLATION = '23505';
const BOT_ROLE_TYPE = 'member';
const BOT_ROLE_SCOPE = { read_scope: 'all', write_scope: 'all' } as const;

/** Throws naming every role, in `roles` or `wakeRoles`, that a broker declares and the deployment does not have. */
export async function assertBrokerRolesExist(brokers: ResolvedBroker[]): Promise<void> {
  const declared = [...new Set(brokers.flatMap((b) => [...b.roles, ...b.wakeRoles]))];
  if (!declared.length) return;
  const { rows } = await getPool().query(ROLES_PRESENT, [declared]);
  const present = new Set(rows.map((r) => r.role));
  for (const broker of brokers) {
    const missing = [...new Set([...broker.roles, ...broker.wakeRoles])].filter((role) => !present.has(role));
    if (missing.length) {
      throw new Error(`broker "${broker.name}": role ${missing.map((r) => `"${r}"`).join(', ')} does not exist; declare it under roles`);
    }
  }
}

async function findBotId(externalId: string): Promise<string | null> {
  const { rows } = await getPool().query(GET_USER_BY_EXTERNAL_ID, [externalId]);
  return rows[0]?.id ?? null;
}

async function ensureBot(broker: ResolvedBroker): Promise<string> {
  const existing = await findBotId(broker.executeAs);
  if (existing) return existing;
  try {
    const bot = await createBot({
      name: broker.executeAs,
      display_name: broker.executeAs,
      description: `Acts for the ${broker.name} broker`,
    });
    return bot.id;
  } catch (err) {
    // Another container created it first.
    const id = (err as { code?: string }).code === UNIQUE_VIOLATION ? await findBotId(broker.executeAs) : null;
    if (id) return id;
    throw err;
  }
}

/** The bot each broker acts as, created when absent, holding each of the broker's roles over all rows. */
export async function ensureBrokerBots(brokers: ResolvedBroker[]): Promise<Map<string, string>> {
  await assertBrokerRolesExist(brokers);
  const bots = new Map<string, string>();
  for (const broker of brokers) {
    const botId = await ensureBot(broker);
    for (const role of broker.roles) await grantRoleIfAbsent(botId, role, BOT_ROLE_TYPE, BOT_ROLE_SCOPE);
    bots.set(broker.name, botId);
  }
  return bots;
}
