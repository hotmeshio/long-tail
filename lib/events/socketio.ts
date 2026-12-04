import { Server as SocketIOServer } from 'socket.io';
import type { Server as HttpServer } from 'http';

import { loggerRegistry } from '../logger';
import { subjectMatchesPattern } from './matching';
import { eventForViewer, viewerFor, type BrowserViewer } from './browser-view';
import type { LTEvent, LTEventAdapter } from '../../types';

/**
 * Callback to verify a Socket.IO handshake token.
 * Return `true` to allow the connection, `false` to reject.
 */
/**
 * Verifies a socket's token. Returning the person (`{ userId }`) lets delivery
 * follow their capabilities; `true` admits the socket with the browser view
 * (lib/events/browser-view.ts).
 */
export type SocketIOAuthenticator = (token: string) => boolean | { userId: string } | Promise<boolean | { userId: string }>;

/**
 * Socket.IO event adapter for browser clients.
 *
 * Publishes LTEvent payloads to connected Socket.IO clients on channels
 * following the pattern: `lt.events.{event.type}`.
 *
 * Delivery is scoped per socket: a client registers NATS-style subject
 * patterns with `lt.subscribe` / `lt.unsubscribe` messages and receives only
 * matching events — the server filters, the wire carries only what the page
 * asked for. A socket that never registers a pattern receives every event
 * (the broadcast contract external consumers may rely on).
 *
 * The HTTP server must be attached via `attachServer()` before
 * `connect()` is called. The startup flow handles this automatically
 * when Socket.IO is the active event transport.
 *
 * When an `authenticate` callback is provided, Socket.IO middleware
 * rejects handshakes that do not include a valid `auth.token`.
 *
 * Usage:
 * ```typescript
 * import { eventRegistry } from '@hotmeshio/long-tail';
 * import { SocketIOEventAdapter } from '@hotmeshio/long-tail';
 *
 * const adapter = new SocketIOEventAdapter();
 * eventRegistry.register(adapter);
 * // After HTTP server is created:
 * adapter.attachServer(httpServer);
 * await eventRegistry.connect();
 * ```
 */
export class SocketIOEventAdapter implements LTEventAdapter {
  private io: SocketIOServer | null = null;
  private httpServer: HttpServer | null = null;
  private authenticate: SocketIOAuthenticator | null;
  private socketPath = '/socket.io';
  private corsOrigins: string[] | null;

  /**
   * `corsOrigins` limits the browser origins that may connect, on both the
   * polling and WebSocket transports. Default: any origin.
   */
  constructor(options?: { authenticate?: SocketIOAuthenticator; corsOrigins?: string[] }) {
    this.authenticate = options?.authenticate ?? null;
    const origins = options?.corsOrigins;
    if (origins && origins.some((origin) => typeof origin !== 'string' || !origin.trim())) {
      throw new Error('SocketIOEventAdapter corsOrigins must be non-empty origin strings');
    }
    this.corsOrigins = origins?.length ? origins.map((origin) => origin.trim()) : null;
  }

  /** Attach to an HTTP server. Must be called before connect(). */
  attachServer(server: HttpServer): void {
    this.httpServer = server;
  }

  /** Override the socket.io path (for subpath-mounted deployments). */
  setPath(socketPath: string): void {
    this.socketPath = socketPath;
  }

  async connect(): Promise<void> {
    if (!this.httpServer) {
      loggerRegistry.warn('[lt-events:socketio] no HTTP server attached — skipping');
      return;
    }
    const origins = this.corsOrigins;
    this.io = new SocketIOServer(this.httpServer, {
      cors: { origin: origins ?? '*', methods: ['GET', 'POST'] },
      // CORS does not cover the WebSocket upgrade, so the origin is checked
      // here too. A request without an Origin header is not from a browser page.
      ...(origins && {
        allowRequest: (req, callback) => {
          const origin = req.headers.origin;
          callback(null, !origin || origins.includes(origin));
        },
      }),
      path: this.socketPath,
      transports: ['polling', 'websocket'],
      allowEIO3: true,
    });

    if (this.authenticate) {
      const verify = this.authenticate;
      this.io.use(async (socket, next) => {
        const token = socket.handshake.auth?.token as string | undefined;
        if (!token) {
          return next(new Error('Authentication required'));
        }
        try {
          const valid = await verify(token);
          if (!valid) {
            return next(new Error('Authentication failed'));
          }
          if (typeof valid === 'object') socket.data.ltUserId = valid.userId;
          next();
        } catch {
          next(new Error('Authentication failed'));
        }
      });
    }

    this.io.on('connection', (socket) => {
      loggerRegistry.info(`[lt-events:socketio] client connected (${socket.id})`);
      // Per-socket subject-pattern scope. Registering the first pattern
      // switches the socket from broadcast to scoped delivery.
      const patterns = new Set<string>();
      socket.data.ltPatterns = patterns;
      // Until the lookup answers, the socket receives the browser view.
      socket.data.ltViewer = { builder: false } satisfies BrowserViewer;
      viewerFor(socket.data.ltUserId).then((viewer) => { socket.data.ltViewer = viewer; });
      socket.on('lt.subscribe', (pattern: unknown) => {
        if (typeof pattern === 'string' && pattern.length > 0 && pattern.length <= 256) {
          patterns.add(pattern);
        }
      });
      socket.on('lt.unsubscribe', (pattern: unknown) => {
        if (typeof pattern === 'string') patterns.delete(pattern);
      });
      socket.on('disconnect', () => {
        loggerRegistry.debug(`[lt-events:socketio] client disconnected (${socket.id})`);
      });
    });

    loggerRegistry.info('[lt-events:socketio] attached to HTTP server');
  }

  async publish(event: LTEvent): Promise<void> {
    if (!this.io) return;
    const channel = `lt.events.${event.type}`;
    for (const socket of this.io.of('/').sockets.values()) {
      const patterns = socket.data.ltPatterns as Set<string> | undefined;
      const delivered = eventForViewer(event, (socket.data.ltViewer as BrowserViewer | undefined) ?? { builder: false });
      if (!patterns || patterns.size === 0) {
        // Legacy scope: a socket with no registered patterns gets every subject.
        socket.emit(channel, delivered);
        continue;
      }
      for (const pattern of patterns) {
        if (subjectMatchesPattern(channel, pattern)) {
          socket.emit(channel, delivered);
          break;
        }
      }
    }
  }

  async disconnect(): Promise<void> {
    if (this.io) {
      this.io.close();
      this.io = null;
      loggerRegistry.info('[lt-events:socketio] disconnected');
    }
  }
}
