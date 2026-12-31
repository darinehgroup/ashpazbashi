import { statfsSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { DeviceCode, PlanId } from '../../core/api.ts';
import type {
  PanelAccounts,
  PanelChanges,
  PanelCheck,
  PanelHomes,
  PanelLog,
  PanelPurchases,
  PanelSession,
  PanelSettings,
  Report,
} from '../../core/panel.ts';
import { PLAN_IDS } from '../../core/plans.ts';
import { latinDigits } from '../../core/text.ts';
import { DAY } from '../../core/time.ts';
import { AiError } from '../ai/ai.ts';
import { assertAllowed, endAccess, hashCode, hashToken, issueDeviceCode, newToken, readCookie } from '../auth.ts';
import { lastBackupAt } from '../backup.ts';
import { cutServiceUrl, isServiceUrl } from '../config.ts';
import { digits, emptyBody, HttpError, parseBody } from '../errors.ts';
import type { Shared } from '../homes.ts';
import { hashPassword, isPassword } from '../passwords.ts';

const COOKIE = 'ashpaz_panel';
const SESSION_MS = 12 * 60 * 60 * 1000;
const PAGE = 30;

const password = z.string().max(400);
const loginBody = z.strictObject({ password });
const setupBody = z.strictObject({ code: z.string().max(100), password });
const listQuery = z.strictObject({ q: z.string().max(100).default(''), page: digits.default(0) });
const reportQuery = z.strictObject({ days: digits.refine((days) => days >= 7 && days <= 90).default(30) });
const planBody = z.strictObject({ plan: z.enum(PLAN_IDS), days: z.int().min(1).max(3650).nullable() });
const blockBody = z.strictObject({ blocked: z.boolean() });
const checkBody = z.strictObject({ what: z.enum(['ai', 'bazaar']) });

const word = z.string().trim().regex(/^[\x21-\x7e]{1,300}$/);
const price = z.number().min(0).max(10_000);
const settingsBody = z.strictObject({
  ai: z
    .strictObject({
      baseUrl: z.string().trim().refine(isServiceUrl).transform(cutServiceUrl),
      model: word,
      visionModel: word,
      priceIn: price,
      priceOut: price,
      dailyCap: z.int().min(0).max(10_000_000),
      apiKey: word.nullable(),
    })
    .partial()
    .optional(),
  offers: z
    .array(
      z.strictObject({
        id: z.enum(PLAN_IDS),
        title: z.string().trim().min(1).max(40),
        aiDaily: z.int().min(0).max(100_000),
        productId: word.nullable(),
        price: z.string().trim().max(60),
      }),
    )
    .optional(),
  bazaar: z.strictObject({ packageName: word, apiSecret: word.nullable() }).partial().optional(),
  signupOpen: z.boolean().optional(),
}) satisfies z.ZodType<PanelChanges, unknown>;

type WithId = { Params: { id: string } };

/** The routes of the panel that need no session. */
export const PUBLIC_PANEL_ROUTES = ['/api/panel/session', '/api/panel/login', '/api/panel/setup'];

/** Everything here is for the one who runs the program, and has nothing to do with the accounts of the members. */
export function panelRoutes(panel: FastifyInstance, shared: Shared, { dataDir }: { dataDir: string }) {
  const { central, homes, clock, limiter, ai, billing, https } = shared;
  const startedAt = clock.now();

  function readToken(request: FastifyRequest): string | undefined {
    const token = readCookie(request.headers.cookie, COOKIE);
    return token && central.isOwnerSession(hashToken(token), clock.now()) ? token : undefined;
  }

  function sendCookie(reply: FastifyReply, value: string, maxAge: number) {
    const secure = https ? '; Secure' : '';
    reply.header('set-cookie', `${COOKIE}=${value}; Path=/api/panel; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
  }

  function open(reply: FastifyReply) {
    const token = newToken();
    central.addOwnerSession(hashToken(token), clock.now() + SESSION_MS);
    sendCookie(reply, token, SESSION_MS / 1000);
  }

  const log = (text: string) => central.addLog(text, clock.now());

  panel.addHook('onRequest', async (request) => {
    if (PUBLIC_PANEL_ROUTES.includes(request.routeOptions.url ?? '')) return;
    if (!readToken(request)) throw new HttpError(401, 'unauthenticated', 'وارد پنل نشده‌اید.');
  });

  panel.get('/session', (request): PanelSession => ({
    ready: central.getOwnerHash() !== undefined,
    signedIn: readToken(request) !== undefined,
  }));

  panel.post('/login', async (request, reply) => {
    const { password } = parseBody(loginBody, request.body);
    const key = `panel:${request.ip}`;
    assertAllowed(shared, reply, key);
    limiter.fail(key);
    const hash = central.getOwnerHash();
    if (!(await isPassword(password, hash)) || !hash) throw new HttpError(400, 'wrong_password', 'رمز درست نیست.');
    limiter.clear(key);
    log('ورود به پنل');
    open(reply);
    return { ok: true };
  });

  /** With the link that the server prints; also for a password that was forgotten. */
  panel.post('/setup', async (request, reply) => {
    const { code, password } = parseBody(setupBody, request.body);
    const key = `panel:${request.ip}`;
    assertAllowed(shared, reply, key);
    const codeHash = hashCode('owner', code);
    const assertCode = () => {
      if (central.isOwnerCode(codeHash, clock.now())) return;
      limiter.fail(key);
      throw new HttpError(400, 'invalid_code', 'این پیوند دیگر کار نمی‌کند؛ روی سرور npm run panel-link را اجرا کنید.');
    };
    assertCode();
    const hash = await hashPassword(password);
    // Another request with the same link may have been faster.
    assertCode();
    central.tx(() => central.setOwnerHash(hash));
    log('رمز پنل گذاشته شد');
    open(reply);
    return { ok: true };
  });

  panel.post('/logout', (request, reply) => {
    parseBody(emptyBody, request.body);
    central.deleteOwnerSession(hashToken(readToken(request)!));
    sendCookie(reply, '', 0);
    return { ok: true };
  });

  panel.get('/report', (request): Report => {
    const { days } = parseBody(reportQuery, request.query);
    const report = central.getReport(clock.now(), days);
    const { priceIn, priceOut, dailyCap } = ai.getSettings();
    const { bavail, bsize } = statfsSync(dataDir);
    return {
      ...report,
      ai: { ...report.ai, dailyCap, cost: (report.ai.tokensIn * priceIn + report.ai.tokensOut * priceOut) / 1_000_000 },
      server: { startedAt, openHomes: homes.countOpen(), diskBytes: bavail * bsize, lastBackupAt: lastBackupAt(dataDir) },
    };
  });

  panel.get('/accounts', (request): PanelAccounts => {
    const { q, page } = parseBody(listQuery, request.query);
    const accounts = central.listAccounts(searched(q), PAGE + 1, page * PAGE);
    return { accounts: accounts.slice(0, PAGE), hasMore: accounts.length > PAGE };
  });

  panel.get('/homes', (request): PanelHomes => {
    const { q, page } = parseBody(listQuery, request.query);
    const found = central.listHomes(searched(q), clock.now(), PAGE + 1, page * PAGE);
    return {
      homes: found.slice(0, PAGE).map(({ phones, ...home }) => ({ ...home, phones: phones?.split(' ') ?? [] })),
      hasMore: found.length > PAGE,
    };
  });

  panel.get('/purchases', (): PanelPurchases => ({ purchases: central.listPurchases(100) }));
  panel.get('/log', (): PanelLog => ({ log: central.listLog(100) }));

  panel.post<WithId>('/accounts/:id/block', (request) => {
    const { blocked } = parseBody(blockBody, request.body);
    const account = findAccount(request.params.id);
    central.setBlocked(account.id, blocked ? clock.now() : null);
    if (blocked) endAccess(shared, account.id);
    log(`${blocked ? 'بستن' : 'باز کردن'} حساب ${account.phone}`);
    return { ok: true };
  });

  /** For somebody who has forgotten the password: the code lets one device in, where a new one can be chosen. */
  panel.post<WithId>('/accounts/:id/code', (request): DeviceCode => {
    parseBody(emptyBody, request.body);
    const account = findAccount(request.params.id);
    for (const { homeId, memberId } of central.getMemberships(account.id)) {
      const home = homes.get(homeId);
      if (!home?.db.findMember(memberId)) continue;
      log(`کد ورود برای ${account.phone}`);
      return home.db.tx(() => issueDeviceCode(home, memberId, memberId));
    }
    throw new HttpError(409, 'no_home', 'این حساب در هیچ خانه‌ای نیست.');
  });

  panel.post<WithId>('/homes/:id/plan', (request) => {
    const { plan, days } = parseBody(planBody, request.body);
    const home = central.findHome(parseBody(digits, request.params.id));
    if (!home) throw new HttpError(404, 'home_not_found', 'چنین خانه‌ای نیست.');
    const until = plan === 'free' || days === null ? null : clock.now() + days * DAY;
    central.setPlan(home.id, plan, until, 'gift');
    log(`پلن خانه‌ی ${home.id} شد «${titleOf(plan)}»${until === null ? '' : ` برای ${days} روز`}`);
    return { ok: true };
  });

  panel.get('/settings', (): PanelSettings => describeSettings());

  panel.patch('/settings', (request): PanelSettings => {
    const changes = parseBody(settingsBody, request.body);
    central.tx(() => {
      if (changes.ai) {
        const next = { ...central.read('ai'), ...changes.ai };
        const before = ai.getSettings();
        // A key belongs to one service: at another address it would only be given away.
        if (changes.ai.baseUrl && changes.ai.baseUrl !== before.baseUrl && changes.ai.apiKey === undefined) next.apiKey = null;
        central.write('ai', next);
      }
      if (changes.offers) {
        const products = changes.offers.map(({ productId }) => productId).filter((id) => id !== null);
        if (new Set(products).size < products.length) throw new HttpError(400, 'same_product', 'شناسه‌ی محصول دو پلن یکی است.');
        const saved = { ...central.read('offers') };
        for (const { id, ...offer } of changes.offers) saved[id] = id === 'free' ? { ...offer, productId: null } : offer;
        central.write('offers', saved);
      }
      if (changes.bazaar) central.write('bazaar', { ...central.read('bazaar'), ...changes.bazaar });
      if (changes.signupOpen !== undefined) central.write('signup', { open: changes.signupOpen });
    });
    // Which ones, never what is in them.
    log(`تغییر تنظیمات: ${Object.keys(changes).join('، ')}`);
    return describeSettings();
  });

  panel.post('/check', async (request): Promise<PanelCheck> => {
    const { what } = parseBody(checkBody, request.body);
    try {
      if (what === 'bazaar') await billing.check();
      else {
        const service = ai.get();
        if (!service) return { ok: false, message: 'کلید ثبت نشده است.' };
        await service.check();
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof AiError || error instanceof HttpError) return { ok: false, message: error.message };
      throw error;
    }
  });

  function describeSettings(): PanelSettings {
    const { apiKey, ...rest } = ai.getSettings();
    const { packageName = '', apiSecret = null } = central.read('bazaar') ?? {};
    return {
      ai: { ...rest, keyEnd: endOf(apiKey) },
      offers: central.getOffers(),
      bazaar: { packageName, secretEnd: endOf(apiSecret) },
      signupOpen: central.read('signup')?.open ?? true,
    };
  }

  function findAccount(id: string) {
    const account = central.findAccount(parseBody(digits, id));
    if (!account) throw new HttpError(404, 'account_not_found', 'چنین حسابی نیست.');
    return account;
  }

  const titleOf = (plan: PlanId) => central.getOffers().find(({ id }) => id === plan)!.title;
}

/** Enough to tell two keys apart, and nothing to use. */
const endOf = (secret: string | null) => (secret ? secret.slice(-4) : null);

/** Numbers may be typed with Persian digits. */
const searched = (text: string) => latinDigits(text).trim();
