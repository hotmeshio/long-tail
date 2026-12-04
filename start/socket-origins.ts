import { config } from '../modules/config';
import type { LTStartConfig } from '../types/startup';

/**
 * The browser origins allowed to open the Socket.IO connection: the start
 * config's list, else LT_SOCKET_CORS_ORIGINS. Undefined allows any origin.
 */
export function resolveSocketCorsOrigins(
  startConfig: LTStartConfig,
  envValue: string = config.LT_SOCKET_CORS_ORIGINS,
): string[] | undefined {
  if (startConfig.server?.socketCorsOrigins?.length) return startConfig.server.socketCorsOrigins;
  const origins = envValue.split(',').map((origin) => origin.trim()).filter(Boolean);
  return origins.length ? origins : undefined;
}
