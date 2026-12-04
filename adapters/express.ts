import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { Router, jsonBody, serveStatic, type RequestHandler } from '../lib/http';
import type { Server as HttpServer } from 'http';
import type { SecurityHeadersPolicy } from '../types';

const CONSENT_PAGE_PATH = '/oauth/consent';

import routes from '../routes';
import mcpEndpoint from '../routes/mcp-endpoint';
import { createWellKnownRouter } from '../routes/oauth-well-known';
import { eventRegistry } from '../lib/events';
import { SocketIOEventAdapter } from '../lib/events/socketio';
import { NatsEventAdapter } from '../lib/events/nats';
import { attachNatsWsProxy } from '../lib/events/nats-ws-proxy';
import { loggerRegistry } from '../lib/logger';
import { getOAuthServerSettings } from '../modules/oauth-server';
import { config } from '../modules/config';
import { createSecurityHeadersMiddleware, resolveSecurityHeadersPolicy } from '../lib/security-headers';
import { buildDashboardConfigScript, resolveCredentialRefreshMode, type CredentialRefreshMode } from './dashboard-config';

/**
 * Express adapter for mounting the Long Tail dashboard at an arbitrary subpath
 * inside an existing Express-based application (NestJS, Fastify-Express, etc.).
 *
 * @example NestJS
 * ```typescript
 * import { LTExpressAdapter } from '@hotmeshio/long-tail';
 *
 * const adapter = new LTExpressAdapter();
 * adapter.setBasePath('/admin/longtail');
 *
 * @Module({})
 * export class LongTailUiModule implements NestModule {
 *   configure(consumer: MiddlewareConsumer) {
 *     consumer
 *       .apply(adapter.getRouter())
 *       .forRoutes('/admin/longtail');
 *   }
 *
 *   async onModuleInit() {
 *     // Attach socket.io to the host's HTTP server for real-time events
 *     const httpServer = this.httpAdapterHost.httpAdapter.getHttpServer();
 *     await adapter.attachServer(httpServer);
 *   }
 * }
 * ```
 *
 * @example Express
 * ```typescript
 * import { LTExpressAdapter } from '@hotmeshio/long-tail';
 *
 * const adapter = new LTExpressAdapter();
 * adapter.setBasePath('/admin/longtail');
 * app.use('/admin/longtail', adapter.getRouter());
 *
 * const server = app.listen(3000);
 * await adapter.attachServer(server);
 * ```
 */
export class LTExpressAdapter {
  private basePath = '';
  private securityHeaders: RequestHandler | null;
  private readonly credentialRefresh: CredentialRefreshMode;

  /** Security headers follow LT_SECURITY_HEADERS until {@link setSecurityHeaders} is called. */
  constructor() {
    this.credentialRefresh = resolveCredentialRefreshMode(config.LT_DASHBOARD_CREDENTIAL_REFRESH);
    const policy = resolveSecurityHeadersPolicy({
      mode: config.LT_SECURITY_HEADERS,
      directives: config.LT_CSP_DIRECTIVES,
      reportUri: config.LT_CSP_REPORT_URI,
      hsts: config.LT_HSTS,
    });
    this.securityHeaders = policy ? createSecurityHeadersMiddleware(policy) : null;
  }

  /**
   * Set the subpath where the dashboard is mounted.
   * Omit or pass '' for root-level deployment (standalone mode).
   */
  setBasePath(basePath: string): void {
    this.basePath = basePath.replace(/\/+$/, '');
  }

  /**
   * Set security headers (CSP, Referrer-Policy, nosniff, HSTS) on every
   * response this adapter's router serves. Pass null for none. Throws on an
   * invalid policy. Call before {@link getRouter}.
   */
  setSecurityHeaders(policy: SecurityHeadersPolicy | null): void {
    this.securityHeaders = policy ? createSecurityHeadersMiddleware(policy) : null;
  }

  /**
   * Attach Socket.IO to the host's HTTP server for real-time events.
   *
   * When Long Tail is started with `server: { enabled: false }` (embedded mode),
   * the internal server is not created. Call this after the host server is
   * listening so Socket.IO can bind to it with the correct subpath.
   *
   * Safe to call even when no Socket.IO adapter is registered — it no-ops.
   */
  async attachServer(server: HttpServer): Promise<void> {
    const socketAdapter = eventRegistry.getAdapter(SocketIOEventAdapter);
    if (socketAdapter) {
      // Override the socket.io path to include the base path
      if (this.basePath) {
        socketAdapter.setPath(`${this.basePath}/socket.io`);
      }
      socketAdapter.attachServer(server);
      await socketAdapter.connect();
    }

    // Attach NATS WebSocket proxy (if configured)
    const natsAdapter = eventRegistry.getAdapter(NatsEventAdapter);
    if (natsAdapter?.wsProxyTarget) {
      // Store basePath so the settings endpoint can derive the correct wsUrl
      if (this.basePath) {
        natsAdapter.setWsProxyBasePath(this.basePath);
      }
      attachNatsWsProxy(server, natsAdapter.wsProxyTarget, {
        basePath: this.basePath,
        authToken: natsAdapter.authToken,
        onWsUrlDerived: (url) => {
          if (!natsAdapter.wsUrl) {
            natsAdapter.setWsUrl(url);
          }
        },
      });
    }
  }

  /**
   * Return a self-contained Express Router that serves:
   * - `/api/*` — Long Tail API routes (auth, tasks, escalations, etc.)
   * - `/mcp` — MCP streamable-HTTP transport (Claude Desktop, Cursor, agents)
   * - `/health` — health check
   * - Static dashboard assets
   * - SPA fallback with injected `<base href>` and `window.__LT_BASE__`
   */
  getRouter(): Router {
    const router = Router();

    if (this.securityHeaders) router.use(this.securityHeaders);
    router.use(jsonBody());

    // Health check
    router.get('/health', (_req, res) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    // API routes — internal routes handle their own JWT auth
    router.use('/api', routes);

    // MCP streamable-HTTP transport — same endpoint as standalone server
    router.use('/mcp', mcpEndpoint);

    // Dashboard static assets
    const dashboardDist = this.resolveDashboardDist();
    if (dashboardDist) {
      router.use(serveStatic(dashboardDist, { index: false }));

      // SPA fallback — inject base path into index.html. Outside production
      // the file is re-read per request so dashboard rebuilds show without a restart.
      const indexPath = path.join(dashboardDist, 'index.html');
      const cachedIndex = process.env.NODE_ENV === 'production' ? readFileSync(indexPath, 'utf-8') : null;
      const basePath = this.basePath;
      const configScript = buildDashboardConfigScript(basePath, this.credentialRefresh);

      // Serve runtime settings as external script (CSP-safe, no inline scripts)
      router.get('/config.js', (_req, res) => {
        res.type('application/javascript').send(configScript);
      });

      router.get('/{*splat}', (req, res) => {
        // The consent page grants access to a person's account: never inside
        // a frame. Browsers enforce every CSP header, so appending a second
        // policy keeps the host's and still refuses framing.
        if (req.path.startsWith(CONSENT_PAGE_PATH)) {
          res.setHeader('X-Frame-Options', 'DENY');
          res.append('Content-Security-Policy', "frame-ancestors 'none'");
        }
        const html = (cachedIndex ?? readFileSync(indexPath, 'utf-8')).replace(
          '<head>',
          '<head>' +
          `<base href="${basePath}/">` +
          `<script src="./config.js"></script>`,
        );
        res.type('html').send(html);
      });
    }

    return router;
  }

  /**
   * The OAuth well-known documents. Mount at the host's root, not under the
   * base path: clients look for them at the origin. It answers only its two
   * paths and passes everything else on. Warns when the issuer's path is not
   * the base path: the router would then publish metadata for a server that
   * is not the one mounted here, possibly over the host's own.
   */
  getWellKnownRouter(): Router {
    const settings = getOAuthServerSettings();
    const issuerPath = settings ? new URL(settings.issuer).pathname.replace(/\/+$/, '') : null;
    if (issuerPath !== null && issuerPath !== this.basePath) {
      loggerRegistry.warn(
        `[long-tail] OAuth issuer path "${issuerPath || '/'}" differs from the mount path "${this.basePath || '/'}"; `
        + `set the issuer to https://<host>${this.basePath}`,
      );
    }
    return createWellKnownRouter();
  }

  /** Whether a built dashboard was found to serve. */
  hasDashboard(): boolean {
    return this.resolveDashboardDist() !== null;
  }

  private resolveDashboardDist(): string | null {
    // Check multiple paths relative to the compiled output location:
    // - Dev (ts-node from repo root): adapters/ -> dashboard/dist
    // - Prod (node build/): build/adapters/ -> dashboard/dist
    // - npm package: node_modules/@hotmeshio/long-tail/build/adapters/ -> dashboard/dist
    const candidates = [
      path.join(__dirname, '..', 'dashboard', 'dist'),
      path.join(__dirname, '..', '..', 'dashboard', 'dist'),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }
}
