import { listBrokers as listBrokerStatus } from '../services/broker';
import type { LTApiResult } from '../types/sdk';

/**
 * Declared brokers and their latest reported state.
 *
 * @returns `{ status: 200, data: { brokers: BrokerStatus[] } }`
 */
export async function listBrokers(): Promise<LTApiResult> {
  try {
    return { status: 200, data: { brokers: await listBrokerStatus() } };
  } catch (err: any) {
    return { status: 500, error: err.message };
  }
}
