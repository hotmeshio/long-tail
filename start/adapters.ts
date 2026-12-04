import { loggerRegistry } from '../lib/logger';
import { PinoLoggerAdapter } from '../lib/logger/pino';
import { telemetryRegistry } from '../lib/telemetry';
import { HoneycombTelemetryAdapter } from '../lib/telemetry/honeycomb';
import { eventRegistry } from '../lib/events';
import { messagingRegistry } from '../lib/messaging';
import { MESSAGING_KIND, resolveMessaging } from '../lib/messaging/config';
import { NatsEventAdapter } from '../lib/events/nats';
import { SocketIOEventAdapter } from '../lib/events/socketio';
import { CallbackEventAdapter } from '../lib/events/callback';
import { maintenanceRegistry } from '../services/maintenance';
import { defaultMaintenanceConfig } from '../modules/maintenance';
import { configureRetentionMinimums } from '../services/retention/minimums';
import { mcpRegistry } from '../services/mcp';
import { BuiltInMcpAdapter } from '../services/mcp/adapter';
import { escalationStrategyRegistry } from '../services/escalation-strategy';
import { DefaultEscalationStrategy } from '../services/escalation-strategy/default';
import { McpEscalationStrategy } from '../services/escalation-strategy/mcp';
import { configureFeatureFlags } from '../modules/features';
import { configureSearch } from '../modules/search';
import { configureBranding } from '../modules/branding';
import { configureDisplay } from '../modules/display';
import { labelTransportRegistry } from '../lib/labels/transports';
import { registerLabelMedia, setDefaultLabelMedia } from '../services/labels/media';
import { registerDurableProvider } from '../services/durable-provider';
import { registerLabelFonts } from '../services/labels/render-pdf';
import { setIdentityKeyProtection } from '../services/user/redact';

import { createSocketIOAuthenticator } from './socket-auth';
import { resolveSocketCorsOrigins } from './socket-origins';
import type { LTStartConfig } from '../types/startup';

/**
 * Register all adapters (logging, telemetry, events, maintenance,
 * escalation strategy, MCP) based on the startup config.
 */
export function registerAdapters(startConfig: LTStartConfig): void {
  // Durable engine first: an invalid provider config fails before anything connects.
  registerDurableProvider(startConfig);

  // Dashboard feature flags (default permissive; deployment opts out).
  configureFeatureFlags(startConfig.features);
  configureSearch(startConfig.search);
  configureBranding(startConfig.branding);
  configureDisplay(startConfig.display);

  // Label sheets: host media first, so the default may name one.
  if (startConfig.labels?.media) registerLabelMedia(startConfig.labels.media);
  if (startConfig.labels?.defaultMedia) setDefaultLabelMedia(startConfig.labels.defaultMedia);
  if (startConfig.labels?.font) registerLabelFonts(startConfig.labels.font);
  if (startConfig.labels?.protectIdentityKeys !== undefined) setIdentityKeyProtection(startConfig.labels.protectIdentityKeys);
  for (const [name, transport] of Object.entries(startConfig.labels?.transports ?? {})) {
    labelTransportRegistry.register(name, transport);
  }

  // Logging (register first so subsequent log calls use it)
  if (startConfig.logging?.adapter) {
    loggerRegistry.register(startConfig.logging.adapter);
  } else if (startConfig.logging?.pino) {
    loggerRegistry.register(new PinoLoggerAdapter(startConfig.logging.pino));
  }

  // Telemetry
  if (startConfig.telemetry?.adapter) {
    telemetryRegistry.register(startConfig.telemetry.adapter);
  } else if (startConfig.telemetry?.honeycomb) {
    telemetryRegistry.register(new HoneycombTelemetryAdapter(startConfig.telemetry.honeycomb));
  }

  // Messaging: one provider shared by events and the machine surface.
  const messaging = resolveMessaging(startConfig);
  if (messaging.provider) messagingRegistry.register(messaging.provider);

  // Events — register the configured transport.
  // Socket.IO is the default for single-container ("nothing but Postgres").
  // When NATS or custom adapters are configured, Socket.IO is NOT registered —
  // the dashboard auto-detects the transport via GET /api/settings and connects
  // directly (e.g., NATS WebSocket). Socket.IO never interferes in production.
  if (startConfig.events?.adapters) {
    for (const adapter of startConfig.events.adapters) {
      eventRegistry.register(adapter);
    }
  } else if (messaging.provider?.name === MESSAGING_KIND.NATS) {
    eventRegistry.register(new NatsEventAdapter({
      messaging: messaging.provider, wsUrl: messaging.ws.url, wsProxy: messaging.ws.proxy, token: messaging.ws.token,
      subjectPrefix: startConfig.events?.nats?.subjectPrefix,
    }));
  } else {
    eventRegistry.register(new SocketIOEventAdapter({
      authenticate: createSocketIOAuthenticator(startConfig),
      corsOrigins: resolveSocketCorsOrigins(startConfig),
    }));
  }

  // CallbackEventAdapter is registered later in start/workers.ts
  // so it can be wired to the NATS bridge before connect().
  // Do NOT register a duplicate here.

  // Retention minimums: read once; omitted targets keep 30 days, a bad value fails startup.
  const minimums = configureRetentionMinimums(startConfig.retention?.minimumRetentionDays);
  loggerRegistry.info(`[long-tail] retention minimums (days): ${JSON.stringify(minimums)}`);

  // Maintenance — opt-in only. Pass `true` for defaults or a config object.
  if (startConfig.maintenance === true) {
    maintenanceRegistry.register(defaultMaintenanceConfig);
  } else if (startConfig.maintenance) {
    maintenanceRegistry.register(startConfig.maintenance);
  }

  // Escalation strategy
  if (startConfig.escalation?.adapter) {
    escalationStrategyRegistry.register(startConfig.escalation.adapter);
  } else if (startConfig.escalation?.strategy === 'mcp') {
    escalationStrategyRegistry.register(new McpEscalationStrategy());
  } else {
    escalationStrategyRegistry.register(new DefaultEscalationStrategy());
  }

  // MCP
  if (startConfig.mcp?.adapter) {
    mcpRegistry.register(startConfig.mcp.adapter);
  } else if (startConfig.mcp) {
    mcpRegistry.register(new BuiltInMcpAdapter({
      server: startConfig.mcp.server,
      autoConnect: startConfig.mcp.autoConnect,
    }));
  }
}
