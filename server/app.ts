import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { VapidKeys } from 'web-push';
import type { ApiError } from '../core/api.ts';
import type { Ai } from './ai/ai.ts';
import { createAiService } from './ai/service.ts';
import { hashCode, homeOf, isApp, newCode, readSession, type Session } from './auth.ts';
import { dailyBackup } from './backup.ts';
import { createBilling } from './billing.ts';
import { type Central, openCentral } from './central.ts';
import { type Clock, systemClock } from './clock.ts';
import { baseUrl, type Config } from './config.ts';
import { HttpError } from './errors.ts';
import { adoptLegacyHome, centralFile, createHomes, type Homes, type Shared } from './homes.ts';
import { createLimiter, type Limit } from './limiter.ts';
import { mcpRoutes } from './mcp.ts';
import { DEFAULT_TIMING, type Timing } from './notifier.ts';
import { trustOneProxy } from './proxy.ts';
import { accountRoutes } from './routes/account.ts';
import { aiRoutes } from './routes/ai.ts';
import { deviceRoutes } from './routes/device.ts';
import { keyRoutes } from './routes/keys.ts';
import { memberRoutes } from './routes/members.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { opsRoutes } from './routes/ops.ts';
import { panelRoutes } from './routes/panel.ts';
import { pantryRoutes } from './routes/pantry.ts';
import { planRoutes } from './routes/plans.ts';
import { recipeRoutes } from './routes/recipes.ts';
import { sessionRoutes } from './routes/session.ts';
import { stateRoutes } from './routes/state.ts';
import { streamRoutes } from './routes/stream.ts';
import type { Senders } from './senders/sender.ts';
import { loadVapidKeys } from './senders/webpush.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on every /api route that is not in PUBLIC_ROUTES. */
    session: Session | null;
  }
  interface FastifyInstance {
    homes: Homes;
    central: Central;
  }
}

export type AppOptions = {
  config: Config;
  /** Gets the keys of this server, which are in its database. */
  senders: (vapidKeys: VapidKeys) => Senders;
  /** Takes the place of the one that is set up in the panel or in the environment. */
  ai?: Ai | undefined;
  clock?: Clock;
  /** Gets the link to the panel as soon as the server listens, only while the panel has no password yet. */
  onPanelLink?: (link: string) => void;
  limits?: { attempts?: Limit };
  timing?: Partial<Timing>;
  /** How often the server looks whether the backup of the day is due. */
  backupCheckMs?: number;
  /** Folder of the built interface. */
  webDir?: string;
  /** Where the log goes; stderr by default. */
  logStream?: { write(line: string): void };
};

const ATTEMPTS: Limit = { max: 10, windowMs: 10 * 60 * 1000 };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** How long the first link to the panel works; the server prints a new one at each start. */
const PANEL_LINK_MS = 7 * DAY;
const WEB_DIR = join(import.meta.dirname, '../dist/web');

// Route patterns that work without a session. Every other /api route answers 401.
const PUBLIC_ROUTES = new Set([
  '/api/health',
  '/api/session',
  '/api/codes/check',
  '/api/signup',
  '/api/login',
  '/api/auth/device',
  '/api/device',
]);

/** What members do with the program, which the panel counts as use. */
const USES = /^\/api\/(ops|pantry|lots|plans|recipes)(\/|$)/;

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
  const apiUrl = config.apiUrl ?? publicUrl;
  const https = publicUrl.startsWith('https:');
  const central = openCentral(centralFile(config.dataDir));
  const limiter = createLimiter(options.limits?.attempts ?? ATTEMPTS, () => clock.now());
  // Before the keys: those of a server from before the accounts are in its only home.
  adoptLegacyHome(config.dataDir, central, clock.now());
  const vapidKeys = loadVapidKeys(central);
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

  const ai = createAiService({ central, clock, account: config.ai, fixed: options.ai });
  const billing = createBilling({ central, clock, baseUrl: config.bazaarUrl, log: app.log });
  const { appOrigins } = config;
  const common = { central, clock, limiter, ai, billing, pushKey: vapidKeys.publicKey, publicUrl, apiUrl, https, appOrigins };
  const homes = createHomes({ dataDir: config.dataDir, shared: common, senders: options.senders(vapidKeys), timing, log: app.log });
  const shared: Shared = { ...common, homes };
  app.decorate('homes', homes);
  app.decorate('central', central);

  function setSecurityHeaders(reply: FastifyReply) {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (https) reply.header('strict-transport-security', 'max-age=31536000');
  }

  app.decorateRequest('session', null);
  app.addHook('onRequest', async (_request, reply) => setSecurityHeaders(reply));
  // Before the server waits for its open connections.
  app.addHook('preClose', async () => homes.closeStreams());
  app.addHook('onClose', async () => {
    clearInterval(cleaning);
    clearInterval(ticking);
    clearInterval(backingUp);
    clearInterval(renewing);
    await homes.closeAll();
    await backup?.catch(() => {});
    central.close();
  });
  app.setErrorHandler<FastifyError | HttpError>(sendError);
  app.setNotFoundHandler(notFound);

  app.register(
    async (api) => {
      api.addHook('onRequest', async (request, reply) => {
        reply.header('cache-control', 'no-store');
        const route = request.routeOptions.url ?? '';
        const isPanel = route.startsWith('/api/panel/');
        const fromApp = isApp(shared, request) && !isPanel;
        if (fromApp) allowApp(request, reply);
        // The question of a browser whether our app may ask at all.
        if (request.method === 'OPTIONS') return;
        if (request.method !== 'GET') assertSafeRequest(request, fromApp ? request.headers.origin! : config.publicUrl);
        // The panel has a hook and sessions of its own. The route pattern, not the address: an encoded address cannot
        // pass for a public one.
        if (isPanel || PUBLIC_ROUTES.has(route)) return;
        request.session = readSession(shared, request, reply);
        if (!request.session) throw unauthenticated();
      });
      // The body may arrive long after the headers; a session that ended meanwhile does nothing more.
      api.addHook('preHandler', async (request) => {
        if (request.session && !homeOf(request).db.getSession(request.session.tokenHash)) throw unauthenticated();
      });
      api.addHook('onResponse', async (request, reply) => {
        if (!request.session || request.method === 'GET' || reply.statusCode >= 400) return;
        if (USES.test(request.routeOptions.url ?? '')) central.countChange(homeOf(request).homeId, clock.now());
      });
      sessionRoutes(api, shared);
      accountRoutes(api, shared);
      deviceRoutes(api, shared);
      stateRoutes(api);
      streamRoutes(api);
      opsRoutes(api);
      notificationRoutes(api);
      pantryRoutes(api);
      recipeRoutes(api);
      planRoutes(api);
      aiRoutes(api);
      keyRoutes(api);
      // Scopes of their own, because their hooks refuse everyone but the admin of the home, and but the owner.
      api.register(async (admin) => memberRoutes(admin));
      api.register(async (panel) => panelRoutes(panel, shared, { dataDir: config.dataDir }), { prefix: '/panel' });
      api.options('/*', (_request, reply) => reply.code(204).send());
      // Unknown addresses belong to this scope too; otherwise the static files would answer them.
      api.all('/', notFound);
      api.route({ method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], url: '/*', handler: notFound });
    },
    { prefix: '/api' },
  );
  // Outside /api: programs come here with a key, not a browser with a cookie.
  app.register(async (scope) => mcpRoutes(scope, shared));

  if (existsSync(join(webDir, 'index.html'))) {
    const assets = join(webDir, 'assets/');
    app.register(fastifyStatic, {
      root: webDir,
      // /panel without the slash at its end
      redirect: true,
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

  /** Something that is done again and again; an error must not stop the server, and the next round tries again. */
  function regularly(what: string, everyMs: number, action: () => void | Promise<void>, atOnce = true): NodeJS.Timeout {
    const run = async () => {
      try {
        await action();
      } catch (error) {
        app.log.error(error, `${what} failed`);
      }
    };
    if (atOnce) void run();
    return setInterval(run, everyMs).unref();
  }
  let cleaning: NodeJS.Timeout | undefined;
  let ticking: NodeJS.Timeout | undefined;
  let backingUp: NodeJS.Timeout | undefined;
  let renewing: NodeJS.Timeout | undefined;
  let backup: Promise<void> | undefined;

  async function backUp() {
    const file = await dailyBackup(config.dataDir, clock.now());
    if (file) app.log.info({ file }, 'backup made');
  }

  /** One at a time: with many homes it may take a while. */
  function backUpOnce(): Promise<void> {
    backup ??= backUp().finally(() => (backup = undefined));
    return backup;
  }

  // Only once we listen: a new link ends the old one, and a start that fails because the port is
  // taken must not end the link of the server that is running there.
  app.addHook('onListen', () => {
    cleaning = regularly('cleaning', DAY, () => {
      central.deleteOld(clock.now());
      homes.deleteOldOperations(clock.now());
    });
    ticking = regularly('news', timing.tickMs, () => homes.tick(clock.now()), false);
    renewing = regularly('renewing', HOUR, () => billing.renew());
    backingUp = regularly('backup', options.backupCheckMs ?? HOUR, backUpOnce);
    if (central.getOwnerHash() === undefined) options.onPanelLink?.(makePanelLink(central, publicUrl, clock.now()));
  });

  return app;
}

/** The only link with which the owner can choose the password of the panel. */
export function makePanelLink(central: Central, publicUrl: string, now: number): string {
  const code = newCode();
  central.setOwnerCode(hashCode('owner', code), now + PANEL_LINK_MS);
  return `${publicUrl}/panel/#${code}`;
}

/** Lets the pages of our app, which come from the phone, read the answers. They have no cookies here. */
function allowApp(request: FastifyRequest, reply: FastifyReply) {
  reply.header('access-control-allow-origin', request.headers.origin!);
  reply.header('vary', 'Origin');
  reply.header('access-control-expose-headers', 'etag, retry-after');
  if (request.method !== 'OPTIONS') return;
  reply.header('access-control-allow-methods', 'GET, POST, PATCH, DELETE');
  reply.header('access-control-allow-headers', 'authorization, content-type, if-none-match');
  reply.header('access-control-max-age', '7200');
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
