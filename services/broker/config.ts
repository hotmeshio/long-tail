import {
  BROKER_BACKOFF_MAX,
  BROKER_BACKOFF_MIN,
  BROKER_EVERY,
  BROKER_MIN_GAP,
  BROKER_TIMEOUT,
} from '../../modules/defaults';
import { controllerName } from '../../lib/machines/line-roles';
import { durationMs } from '../machines/watch';
import type { BrokerContext, BrokerPass, LTBrokerConfig } from '../../types/broker';

import { brokerBotName } from './constants';

/** A declared broker with every default applied and every duration in milliseconds. */
export interface ResolvedBroker {
  name: string;
  run: (ctx: BrokerContext) => Promise<BrokerPass | void>;
  roles: string[];
  everyMs: number;
  backoffMinMs: number;
  backoffMaxMs: number;
  timeoutMs: number;
  minGapMs: number;
  /** Longest wait while passes return idle; null keeps `everyMs` fixed. */
  restMs: number | null;
  wakeRoles: string[];
  executeAs: string;
  /** The fleet the broker governs, when it is a fleet's governor. */
  governs: { siteId: string; fleetId: string } | null;
}

function duration(broker: string, field: string, value: unknown, fallback: string): number {
  const ms = durationMs(value ?? fallback);
  if (ms === null || ms <= 0) {
    throw new Error(`broker "${broker}": ${field} must be a positive duration (500ms, 30s, 15m), got ${JSON.stringify(value)}`);
  }
  return ms;
}

function roleNames(broker: string, field: string, value: unknown): string[] {
  const roles = value ?? [];
  if (!Array.isArray(roles) || roles.some((r) => typeof r !== 'string' || !r)) {
    throw new Error(`broker "${broker}": ${field} must be a list of role names`);
  }
  return [...new Set(roles as string[])];
}

function restMs(broker: string, value: unknown, everyMs: number): number | null {
  if (value === undefined || value === null) return null;
  const ms = duration(broker, 'rest', value, '');
  if (ms < everyMs) throw new Error(`broker "${broker}": rest is shorter than every`);
  return ms;
}

function resolveBroker(config: LTBrokerConfig): ResolvedBroker {
  const name = config?.name;
  if (typeof name !== 'string' || !name.trim()) throw new Error('a broker needs a name');
  if (typeof config.run !== 'function') throw new Error(`broker "${name}": run must be a function`);
  const backoffMinMs = duration(name, 'backoff.min', config.backoff?.min, BROKER_BACKOFF_MIN);
  const backoffMaxMs = duration(name, 'backoff.max', config.backoff?.max, BROKER_BACKOFF_MAX);
  if (backoffMinMs > backoffMaxMs) throw new Error(`broker "${name}": backoff.min is longer than backoff.max`);
  const everyMs = duration(name, 'every', config.every, BROKER_EVERY);
  return {
    name,
    run: (ctx) => config.run(ctx),
    roles: roleNames(name, 'roles', config.roles),
    everyMs,
    backoffMinMs,
    backoffMaxMs,
    timeoutMs: duration(name, 'timeout', config.timeout, BROKER_TIMEOUT),
    minGapMs: duration(name, 'minGap', config.minGap, BROKER_MIN_GAP),
    restMs: restMs(name, config.rest, everyMs),
    wakeRoles: roleNames(name, 'wakeRoles', config.wakeRoles),
    // A governor acts as its fleet's account unless it names another.
    executeAs: config.executeAs?.trim() || (config.governs ? controllerName(config.governs.siteId, config.governs.fleetId) : brokerBotName(name)),
    governs: config.governs ? { siteId: config.governs.siteId, fleetId: config.governs.fleetId } : null,
  };
}

/** Apply defaults to every declared broker; throws on the first malformed one or a repeated name. */
export function resolveBrokers(configs: LTBrokerConfig[]): ResolvedBroker[] {
  const seen = new Set<string>();
  return configs.map((config) => {
    const broker = resolveBroker(config);
    if (seen.has(broker.name)) {
      const where = broker.governs ? ` (again as a governor of ${broker.governs.siteId}/${broker.governs.fleetId})` : '';
      throw new Error(`broker "${broker.name}" is declared twice${where}`);
    }
    seen.add(broker.name);
    return broker;
  });
}
