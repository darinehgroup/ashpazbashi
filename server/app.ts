import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { VapidKeys } from 'web-push';
import type { ApiError } from '../core/api.ts';
import type { Ai } from './ai/ai.ts';
import { issueSetupCode, newPhoneCode, readSession, type Session } from './auth.ts';
import { dailyBackup } from './backup.ts';
import { type Clock, systemClock } from './clock.ts';
import { baseUrl, type Config } from './config.ts';
import { type Db, openDb } from './db.ts';
import { HttpError } from './errors.ts';
import { createLimiter, type Limit, type Limiter } from './limiter.ts';
import { createNotifier, DEFAULT_TIMING, type Notifier, type Timing } from './notifier.ts';
import { mcpRoutes } from './mcp.ts';
import { trustOneProxy } from './proxy.ts';
import { adminRoutes } from './routes/admin.ts';
import { aiRoutes } from './routes/ai.ts';
import { joinRoutes } from './routes/join.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { keyRoutes } from './routes/keys.ts';
import { opsRoutes } from './routes/ops.ts';
import { pantryRoutes } from './routes/pantry.ts';
import { phoneRoutes } from './routes/phone.ts';
import { planRoutes } from './routes/plans.ts';
import { recipeRoutes } from './routes/recipes.ts';
import { sessionRoutes } from './routes/session.ts';
import { setupRoutes } from './routes/setup.ts';
import { stateRoutes } from './routes/state.ts';
import { streamRoutes } from './routes/stream.ts';
import type { Senders, SmsSender } from './senders/sender.ts';
import { loadVapidKeys } from './senders/webpush.ts';
import { createStreams, type Streams } from './streams.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on every /api route that is not in PUBLIC_ROUTES. */
    session: Session | null;
  }
  interface FastifyInstance {
    notifier: Notifier;
  }
}

export type AppOptions = {
  config: Config;
  /** Gets the keys of this server, which are in its database. */
  senders: (vapidKeys: VapidKeys) => Senders;
  /** Without it the AI is not set up, and everything that does not need it works all the same. */
  ai?: Ai | undefined;
  clock?: Clock;
  /** Gets the setup link as soon as the server listens, only when there is no home yet. */
  onSetupLink?: (link: string) => void;
  limits?: { attempts?: Limit };
  timing?: Partial<Timing>;
  /** How often the server looks whether the backup of the day is due. */
  backupCheckMs?: number;
  /** Makes the codes that verify a phone number; random ones by default. */
  newPhoneCode?: () => string;
  /** Folder of the built interface. */
  webDir?: string;
  /** Where the log goes; stderr by default. */
  logStream?: { write(line: string): void };
};

/** What the routes work with. */
export type AppContext = {
  db: Db;
  clock: Clock;
  limiter: Limiter;
  streams: Streams;
  notifier: Notifier;
  /** Undefined when SMS is not set up. */
  sms: SmsSender | undefined;
  smsCap: number;
  /** Undefined when the AI is not set up. */
  ai: Ai | undefined;
  aiCap: number;
  newPhoneCode: () => string;
  /** The public one of the VAPID keys. */
  pushKey: string;
  publicUrl: string;
  https: boolean;
};

const ATTEMPTS: Limit = { max: 10, windowMs: 10 * 60 * 1000 };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEEP_OPERATIONS_MS = 30 * DAY;
const WEB_DIR = join(import.meta.dirname, '../dist/web');

// Route patterns that work without a session. Every other /api route answers 401.
const PUBLIC_ROUTES = new Set([
  '/api/health',
  '/api/session',
  '/api/codes/check',
  '/api/setup',
  '/api/join',
  '/api/auth/device',
]);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export function buildApp(options: AppOptions): FastifyInstance {
  const { config, clock = systemClock, webDir = WEB_DIR } = options;
  const publicUrl = baseUrl(config);
  const https = publicUrl.startsWith('https:');
  const db = openDb(config.dataDir);
  const limiter = createLimiter(options.limits?.attempts ?? ATTEMPTS, () => clock.now());
  const streams = createStreams(db, clock);
  const vapidKeys = loadVapidKeys(db);
  const timing = { ...DEFAULT_TIMING, ...options.timing };

  const app = Fastify({
    // false ignores X-Forwarded-For.
    trustProxy: config.trustProxy && trustOneProxy,
    bodyLimit: 16 * 1024,
    requestTimeout: 30_000,
    logger: {
      stream: options.logStream ?? process.stderr,
      // Only these fields of a request are logged: no body, headers or query.
      serializers: {
        req: (request) => ({
          method: request.method,
          path: request.url?.split('?')[0],
          remoteAddress: request.ip,
        }),
      },
    },
    // A malformed address never reaches the hooks and handlers below.
    frameworkErrors: (error, request, reply) => {
      setSecurityHeaders(reply);
      sendError(error, request, reply);
    },
  });

  const senders = options.senders(vapidKeys);
  const notifier = createNotifier({ db, senders, sms: config.sms, timing, log: app.log });
  const ctx: AppContext = {
    db,
    clock,
    limiter,
    streams,
    notifier,
    sms: senders.sms,
    smsCap: config.sms.dailyCap,
    ai: options.ai,
    aiCap: config.ai.dailyCap,
    newPhoneCode: options.newPhoneCode ?? newPhoneCode,
    pushKey: vapidKeys.publicKey,
    publicUrl,
    https,
  };
  app.decorate('notifier', notifier);

  function setSecurityHeaders(reply: FastifyReply) {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (https) reply.header('strict-transport-security', 'max-age=31536000');
  }

  app.decorateRequest('session', null);
  app.addHook('onRequest', async (_request, reply) => setSecurityHeaders(reply));
  // Before the server waits for its open connections.
  app.addHook('preClose', async () => streams.closeAll());
  app.addHook('onClose', async () => {
    clearInterval(cleaning);
    clearInterval(ticking);
    clearInterval(backingUp);
    await notifier.idle();
    db.close();
  });
  app.setErrorHandler<FastifyError | HttpError>(sendError);
  app.setNotFoundHandler(notFound);

  app.register(
    async (api) => {
      api.addHook('onRequest', async (request, reply) => {
        reply.header('cache-control', 'no-store');
        if (request.method !== 'GET') assertSafeRequest(request, config.publicUrl);
        // The route pattern, not the address: an encoded address cannot pass for a public one.
        if (PUBLIC_ROUTES.has(request.routeOptions.url ?? '')) return;
        request.session = readSession(ctx, request, reply);
        if (!request.session) throw unauthenticated();
      });
      // The body may arrive long after the headers; a session that ended meanwhile does nothing more.
      api.addHook('preHandler', async (request) => {
        if (request.session && !db.getSession(request.session.tokenHash)) throw unauthenticated();
      });
      sessionRoutes(api, ctx);
      setupRoutes(api, ctx);
      stateRoutes(api, ctx);
      streamRoutes(api, ctx);
      opsRoutes(api, ctx);
      joinRoutes(api, ctx);
      notificationRoutes(api, ctx);
      phoneRoutes(api, ctx);
      pantryRoutes(api, ctx);
      recipeRoutes(api, ctx);
      planRoutes(api, ctx);
      aiRoutes(api, ctx);
      keyRoutes(api, ctx);
      // A scope of its own, because its hook refuses everyone but the admin.
      api.register(async (admin) => adminRoutes(admin, ctx));
      // Unknown addresses belong to this scope too; otherwise the static files would answer them.
      api.all('/', notFound);
      api.all('/*', notFound);
    },
    { prefix: '/api' },
  );
  // Outside /api: programs come here with a key, not a browser with a cookie.
  app.register(async (scope) => mcpRoutes(scope, ctx));

  if (existsSync(join(webDir, 'index.html'))) {
    const assets = join(webDir, 'assets/');
    app.register(fastifyStatic, {
      root: webDir,
      cacheControl: false,
      setHeaders: (reply, path) => {
        reply.header('cache-control', path.startsWith(assets) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  } else {
    app.get('/', (_request, reply) =>
      reply.code(503).type('text/plain; charset=utf-8').send('ابتدا npm run build را اجرا کنید'),
    );
  }

  function deleteOldOperations() {
    try {
      db.deleteOperationsBefore(clock.now() - KEEP_OPERATIONS_MS);
    } catch (error) {
      // The next round tries again; this must never stop the server.
      app.log.error(error);
    }
  }
  let cleaning: NodeJS.Timeout | undefined;
  app.addHook('onListen', () => {
    deleteOldOperations();
    cleaning = setInterval(deleteOldOperations, DAY).unref();
  });

  let ticking: NodeJS.Timeout | undefined;
  app.addHook('onListen', () => {
    // An error must not stop the server; the next tick tries again.
    const tick = () => void notifier.tick(clock.now()).catch((error) => app.log.error(error));
    ticking = setInterval(tick, timing.tickMs).unref();
  });

  function backUp() {
    try {
      const home = db.getHome();
      const file = home && dailyBackup(config.dataDir, home.timezone, clock.now());
      if (file) app.log.info({ file }, 'backup made');
    } catch (error) {
      // The next round tries again; a full disk, for example, must not stop the server.
      app.log.error(error, 'backup failed');
    }
  }
  let backingUp: NodeJS.Timeout | undefined;
  app.addHook('onListen', () => {
    backUp();
    backingUp = setInterval(backUp, options.backupCheckMs ?? HOUR).unref();
  });

  // Only once we listen: a new code ends the old one, and a start that fails because the port is
  // taken must not end the code of the server that is running there.
  app.addHook('onListen', () => {
    const code = issueSetupCode(ctx);
    if (code) options.onSetupLink?.(`${publicUrl}/#/setup/${code}`);
  });

  return app;
}

function unauthenticated() {
  return new HttpError(401, 'unauthenticated', 'وارد نشده‌اید.');
}

/** Refuses changes that do not come from our own pages. */
function assertSafeRequest(request: FastifyRequest, publicUrl: string | null) {
  const { origin, host } = request.headers;
  // HTTP/1.0 allows a request without a Host; then there is no origin to compare with.
  const expected = publicUrl ?? (host ? `http://${host}` : undefined);
  if (expected === undefined || origin !== expected) {
    throw new HttpError(403, 'bad_origin', 'این درخواست از نشانی خود برنامه نیامده است.');
  }
  const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') {
    throw new HttpError(415, 'unsupported_media_type', 'درخواست باید از نوع application/json باشد.');
  }
}

function notFound(_request: FastifyRequest, reply: FastifyReply) {
  const body: ApiError = { error: 'not_found', message: 'چنین نشانی‌ای وجود ندارد.' };
  reply.code(404).send(body);
}

function sendError(error: FastifyError | HttpError, request: FastifyRequest, reply: FastifyReply) {
  const { status, ...body } = describeError(error);
  if (status >= 500) request.log.error(error);
  reply.code(status).send(body satisfies ApiError);
}

function describeError(error: FastifyError | HttpError): ApiError & { status: number } {
  if (error instanceof HttpError) return { status: error.status, error: error.code, message: error.message };
  const status = error.statusCode ?? 500;
  if (status === 413) return { status, error: 'body_too_large', message: 'درخواست بیش از حد بزرگ است.' };
  if (status >= 400 && status < 500) return { status, error: 'invalid_request', message: 'درخواست نادرست است.' };
  return { status: 500, error: 'server_error', message: 'خطایی در سرور رخ داد؛ دوباره امتحان کنید.' };
}
