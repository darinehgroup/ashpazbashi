import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { ApiError, OpRequest, PlanId, SubscriptionRequest } from '../../core/api.ts';
import { nameKey } from '../../core/normalize.ts';
import { type AppOptions, buildApp } from '../../server/app.ts';
import { hashToken, newToken } from '../../server/auth.ts';
import type { Delivery, SubscriptionRow } from '../../server/db.ts';
import { homeFile } from '../../server/homes.ts';
import { createFakeSender } from '../../server/senders/fake.ts';

export const START = Date.UTC(2026, 11, 28);
export const DAY = 24 * 60 * 60 * 1000;
/** Where the pages of the Android app come from. */
export const APP_ORIGIN = 'https://localhost';
export const PASSWORD = 'ghormeh-sabzi';
export const MARYAM = '09121111111';

type Options = Partial<Omit<AppOptions, 'config' | 'onPanelLink'>> & {
  /** Reuse the folder of an earlier server, to test a restart. */
  dataDir?: string;
  /** Likewise the port, so that an open page finds the new server. Without it, any free one. */
  port?: number;
  publicUrl?: string;
  trustProxy?: boolean;
  apiUrl?: string;
  bazaarUrl?: string;
  /** How many requests each home can make to the AI in a day; without it, enough for any test. */
  aiCap?: number;
};

type RequestOptions = {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** The Cookie header, e.g. the result of cookieOf(). */
  cookie?: string;
  /** Added to the defaults; undefined removes a default header. */
  headers?: Record<string, string | undefined>;
};

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;

/** A clock that only moves when the test moves it. */
export function fakeClock(time = START) {
  return { time, now(): number { return this.time; } };
}

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'sabad-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Starts the real server on a free port. It stops, and its temporary folder goes, when the test ends. */
export async function startTestServer(t: TestContext, options: Options = {}) {
  const { publicUrl = null, trustProxy = false, port = 0, dataDir = join(tempDir(t), 'data') } = options;
  const { apiUrl = null, bazaarUrl = 'http://127.0.0.1:9', aiCap = 50 } = options;
  let panelLink: string | undefined;
  let log = '';
  const push = createFakeSender<Delivery, SubscriptionRow>();
  const app = buildApp({
    logStream: { write: (line) => (log += line) },
    senders: () => ({ push }),
    ...options,
    config: {
      port: 0,
      host: '127.0.0.1',
      dataDir,
      publicUrl,
      trustProxy,
      vapidSubject: 'mailto:admin@example.com',
      apiUrl,
      appOrigins: [APP_ORIGIN],
      bazaarUrl,
      ai: null,
      warnings: [],
    },
    onPanelLink: (link) => (panelLink = link),
  });
  if (app.central.read('offers') === undefined) app.central.write('offers', { free: { aiDaily: aiCap } });
  // Fastify adds the plugins later, so this hook still sees every route.
  const routes: string[] = [];
  app.addHook('onRoute', ({ method, url }) => void routes.push(...[method].flat().map((name) => `${name} ${url}`)));
  t.after(() => app.close());
  await app.listen({ port, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  function request(path: string, { method = 'GET', body, cookie, headers }: RequestOptions = {}) {
    const all = {
      cookie,
      ...(method === 'GET' ? {} : { origin: publicUrl ?? url, 'content-type': 'application/json' }),
      ...headers,
    };
    const sent = Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined);
    return fetch(url + path, {
      method,
      headers: sent,
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  return {
    app,
    /** Stands in for the push services: remembers what was sent, and can be told to fail. */
    push,
    /** What the server does every few seconds, now. */
    tick: (now: number) => app.homes.tick(now),
    url,
    dataDir,
    /** Such as 'GET /api/state'. */
    routes,
    /** Undefined when the panel has a password already. */
    panelLink,
    central: app.central,
    homes: app.homes,
    log: () => log,
    request,
    post: (path: string, body: unknown = {}, options: RequestOptions = {}) =>
      request(path, { method: 'POST', body, ...options }),
    close: () => app.close(),
  };
}

/** The body of an error response. */
export async function errorOf(response: Response): Promise<ApiError> {
  return (await response.json()) as ApiError;
}

/** The name=value part of the cookie a response sets, ready to send back. */
export function cookieOf(response: Response): string {
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/** Makes an account with a home, and returns the cookie of its admin. The first home of a server has the number 1. */
export async function setupHome(server: TestServer, phone = MARYAM, name = 'مریم', homeName = 'خانه‌ی ما'): Promise<string> {
  const response = await server.post('/api/signup', { phone, password: PASSWORD, name, homeName });
  if (response.status !== 200) throw new Error(`no home: ${await response.text()}`);
  return cookieOf(response);
}

let lastPhone = 0;
/** A number that nobody in the tests has yet. */
export const newPhone = () => `0935${String(++lastPhone).padStart(7, '0')}`;

/** Somebody new uses an invite. */
export function signUpWith(server: TestServer, invite: string, name: string, phone = newPhone()) {
  return server.post('/api/signup', { phone, password: PASSWORD, name, invite });
}

/** The databases, and whatever else lies in the data folder. */
export function readFiles(dataDir: string): string[] {
  const names = readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return names.map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'));
}

/** Gives a home a plan, like the panel does. */
export function givePlan(server: TestServer, plan: PlanId, homeId = 1) {
  server.central.setPlan(homeId, plan, null, 'gift');
}

/** Makes the data folder of a stopped server look like the one of a server from before the accounts. */
export function makeLegacy(dataDir: string) {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(join(dataDir, `central.db${suffix}`), { force: true });
    if (existsSync(homeFile(dataDir, 1) + suffix)) renameSync(homeFile(dataDir, 1) + suffix, join(dataDir, `sabad.db${suffix}`));
  }
  rmSync(join(dataDir, 'homes'), { recursive: true });
}

/** A second connection to the database of a home. */
export function openSql(t: TestContext, server: TestServer, homeId = 1): DatabaseSync {
  const sql = new DatabaseSync(homeFile(server.dataDir, homeId));
  t.after(() => sql.close());
  return sql;
}

/** Takes a database back to before the pantry, the recipes, the plans and the keys; the caller sets the version. */
export const WITHOUT_KITCHEN = `
  DROP TABLE lots; DROP TABLE recipes; DROP TABLE plan_tasks; DROP TABLE plan_shopping; DROP TABLE plans;
  DROP TABLE access_keys; ALTER TABLE sessions DROP COLUMN by_code;
  ALTER TABLE members ADD COLUMN phone TEXT; ALTER TABLE members ADD COLUMN phone_verified_at INTEGER;
  ALTER TABLE members ADD COLUMN notify_sms INTEGER NOT NULL DEFAULT 0; ALTER TABLE members ADD COLUMN sms_cursor INTEGER NOT NULL DEFAULT 0;`;

/** Creates a member without an account directly in the database of a home, and returns their cookie. */
export function addMember(sql: DatabaseSync, name: string): string {
  const { lastInsertRowid } = sql
    .prepare(`INSERT INTO members (name, name_key, role, created_at) VALUES (?, ?, 'member', ?)`)
    .run(name, nameKey(name), START);
  const token = newToken();
  sql
    .prepare('INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), lastInsertRowid, START, START + 90 * DAY);
  return `sabad_sid=${token}`;
}

/** What a browser registers with the server. The keys are real, so the messages can be encrypted. */
export function newSubscription(host = 'fcm.googleapis.com'): SubscriptionRequest {
  const p256dh = createECDH('prime256v1').generateKeys('base64url');
  const auth = randomBytes(16).toString('base64url');
  return { endpoint: `https://${host}/fcm/send/${randomUUID()}`, keys: { p256dh, auth } };
}

/** An operation without its opId. */
export type OpInput = OpRequest extends infer Op ? (Op extends OpRequest ? Omit<Op, 'opId'> : never) : never;

export type TestStream = Awaited<ReturnType<typeof openStream>>;

/** Opens GET /api/stream and collects what it sends. It is left alone when the test ends: the server closes it. */
export async function openStream(server: TestServer, cookie: string) {
  const abort = new AbortController();
  const response = await fetch(`${server.url}/api/stream`, { headers: { cookie }, signal: abort.signal });
  if (response.status !== 200) throw new Error(`no stream: ${await response.text()}`);
  let text = '';
  let ended = false;
  let changed = () => {};

  void (async () => {
    try {
      for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        changed();
      }
    } catch {
      // Cut off instead of ended; both are over.
    }
    ended = true;
    changed();
  })();

  async function until(what: string, isTrue: () => boolean) {
    const timeout = AbortSignal.timeout(1000);
    while (!isTrue()) {
      if (timeout.aborted) throw new Error(`Not within a second: ${what}. The stream sent ${JSON.stringify(text)}`);
      await new Promise<void>((resolve) => {
        changed = resolve;
        timeout.addEventListener('abort', () => resolve(), { once: true });
      });
    }
  }

  return {
    response,
    text: () => text,
    isOpen: () => !ended,
    abort: () => abort.abort(),
    /** Waits, at most a second, until the stream has sent exactly this. */
    sent: (expected: string) => until(JSON.stringify(expected), () => text === expected),
    /** Waits, at most a second, until the server has closed the stream. */
    closed: () => until('the end', () => ended),
  };
}

/** What the stream sends for these revs. */
export function changedEvents(...revs: number[]): string {
  return revs.map((rev) => `event: changed\ndata: {"rev":${rev}}\n\n`).join('');
}
