import { chmodSync, mkdirSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { DeviceKind, PlanId, PlanOffer } from '../core/api.ts';
import { DEFAULT_OFFERS, PLAN_IDS } from '../core/plans.ts';
import { localDay } from '../core/quiet.ts';
import { addDays } from '../core/time.ts';
import { type Migrations, openSqlite } from './sqlite.ts';

// All SQL about the whole program: the accounts, which home each belongs to, the plans, and what the panel of the
// owner counts. What is inside a home is in db.ts, in a database of its own. Times are integer UTC milliseconds,
// days are days in Iran, like 2026-12-31.

export const OWNER_TIMEZONE = 'Asia/Tehran';
const DAY = 24 * 60 * 60 * 1000;
const KEEP_AI_MS = 400 * DAY;

export type AccountRow = { id: number; phone: string; passwordHash: string; name: string; blockedAt: number | null };
export type Membership = { accountId: number; homeId: number; memberId: number };
export type HomeRow = { id: number; name: string; plan: PlanId; planUntil: number | null; planSource: PlanSource; wakeAt: number | null };
/** bazaar: a subscription pays for it; gift: the owner has set it in the panel. */
export type PlanSource = 'bazaar' | 'gift';

export type PurchaseRow = {
  /** What Bazaar calls the subscription; it stays the same when it renews. */
  subscription: string;
  /** The last token that was seen of it. */
  token: string;
  homeId: number;
  accountId: number | null;
  product: string;
  validUntil: number;
  renews: boolean;
  checkedAt: number;
};

export type AiCall = {
  homeId: number;
  accountId: number | null;
  kind: string;
  model: string;
};
export type AiOutcome = { failure: string | null; tokensIn: number; tokensOut: number; ms: number };

export type AiSettings = {
  baseUrl: string;
  apiKey: string | null;
  model: string;
  visionModel: string;
  /** Dollars for a million tokens, for the estimate in the panel. */
  priceIn: number;
  priceOut: number;
  /** How many requests all homes together can make in a day: what the owner can lose at most. */
  dailyCap: number;
};
export type BazaarSettings = { packageName: string; apiSecret: string | null };

/** What the panel can change, each as JSON under its name. */
export type Settings = {
  ai: Partial<AiSettings>;
  offers: Partial<Record<PlanId, Partial<PlanOffer>>>;
  bazaar: Partial<BazaarSettings>;
  signup: { open: boolean };
};

export type Central = ReturnType<typeof openCentral>;

const migrations: Migrations = [
  (sql) =>
    sql.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        blocked_at INTEGER
      ) STRICT;

      CREATE TABLE homes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'base', 'pro')),
        -- Null when it does not end.
        plan_until INTEGER,
        plan_source TEXT NOT NULL DEFAULT 'gift' CHECK (plan_source IN ('bazaar', 'gift')),
        created_at INTEGER NOT NULL,
        -- When the notifier has to look at it again; -1 while it is open.
        wake_at INTEGER,
        deleted_at INTEGER
      ) STRICT;
      CREATE INDEX homes_wake ON homes(wake_at) WHERE deleted_at IS NULL AND wake_at IS NOT NULL;

      CREATE TABLE memberships (
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        home_id INTEGER NOT NULL REFERENCES homes(id),
        -- The id inside the database of the home.
        member_id INTEGER NOT NULL,
        used_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, home_id),
        UNIQUE (home_id, member_id)
      ) STRICT, WITHOUT ROWID;

      -- Only where to look for a code; everything else about it is in the database of the home.
      CREATE TABLE codes (
        code_hash TEXT PRIMARY KEY,
        home_id INTEGER NOT NULL REFERENCES homes(id),
        expires_at INTEGER NOT NULL
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE purchases (
        subscription TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        home_id INTEGER NOT NULL REFERENCES homes(id),
        account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
        product TEXT NOT NULL,
        valid_until INTEGER NOT NULL,
        renews INTEGER NOT NULL CHECK (renews IN (0, 1)),
        created_at INTEGER NOT NULL,
        checked_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX purchases_home ON purchases(home_id);

      CREATE TABLE ai_calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        home_id INTEGER NOT NULL,
        account_id INTEGER,
        kind TEXT NOT NULL,
        model TEXT NOT NULL,
        -- 0 when the failure was not the fault of the home, so it does not count for its plan.
        counts INTEGER NOT NULL DEFAULT 1 CHECK (counts IN (0, 1)),
        failure TEXT,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        ms INTEGER,
        day TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX ai_calls_home ON ai_calls(home_id, created_at);
      CREATE INDEX ai_calls_day ON ai_calls(day);

      CREATE TABLE devices (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('web', 'pwa', 'android')),
        version TEXT NOT NULL,
        account_id INTEGER,
        home_id INTEGER,
        created_at INTEGER NOT NULL,
        seen_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE device_days (
        day TEXT NOT NULL,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        account_id INTEGER,
        PRIMARY KEY (day, device_id)
      ) STRICT, WITHOUT ROWID;

      -- How many changes a home has made in a day: the use of the program.
      CREATE TABLE home_days (
        day TEXT NOT NULL,
        home_id INTEGER NOT NULL,
        changes INTEGER NOT NULL,
        PRIMARY KEY (day, home_id)
      ) STRICT, WITHOUT ROWID;

      -- The owner of the program: one, with a password of their own.
      CREATE TABLE owner (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL
      ) STRICT;
      CREATE TABLE owner_codes (code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID;
      CREATE TABLE owner_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID;
      CREATE TABLE owner_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL) STRICT;
    `),
];

export const CENTRAL_VERSION = migrations.length;

const SELECT_HOME = `
  SELECT id, name, plan, plan_until AS planUntil, plan_source AS planSource, wake_at AS wakeAt FROM homes`;
const SELECT_ACCOUNT = `
  SELECT id, phone, password_hash AS passwordHash, name, blocked_at AS blockedAt FROM accounts`;
const SELECT_PURCHASE = `
  SELECT subscription, token, home_id AS homeId, account_id AS accountId, product, valid_until AS validUntil, renews,
    checked_at AS checkedAt FROM purchases`;

const toPurchase = (row: Record<string, unknown>) => ({ ...row, renews: row.renews === 1 }) as PurchaseRow;

export const dayOf = (time: number) => localDay(time, OWNER_TIMEZONE);

export function openCentral(file: string) {
  const { sql, tx } = openSqlite(file, migrations);
  const number = (query: string, ...values: (string | number)[]) => (sql.prepare(query).get(...values)?.n as number | null) ?? 0;

  function getSetting(key: string): string | undefined {
    return sql.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value as string | undefined;
  }

  function read<K extends keyof Settings>(key: K): Settings[K] | undefined {
    const value = getSetting(key);
    return value === undefined ? undefined : (JSON.parse(value) as Settings[K]);
  }

  return {
    tx,
    close: () => sql.close(),

    // ---------- Settings ----------

    getSetting,
    addSetting(key: string, value: string) {
      sql.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, value);
    },
    read,
    write<K extends keyof Settings>(key: K, value: Settings[K]) {
      sql
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
        .run(key, JSON.stringify(value));
    },
    getOffers(): PlanOffer[] {
      const changed = read('offers') ?? {};
      return PLAN_IDS.map((id) => ({ ...DEFAULT_OFFERS[id], ...changed[id], id }));
    },

    // ---------- Accounts ----------

    createAccount(account: { phone: string; passwordHash: string; name: string }, now: number): number {
      const { lastInsertRowid } = sql
        .prepare('INSERT INTO accounts (phone, password_hash, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
        .run(account.phone, account.passwordHash, account.name, now, now);
      return Number(lastInsertRowid);
    },
    findAccount(id: number): AccountRow | undefined {
      return sql.prepare(`${SELECT_ACCOUNT} WHERE id = ?`).get(id) as AccountRow | undefined;
    },
    findAccountByPhone(phone: string): AccountRow | undefined {
      return sql.prepare(`${SELECT_ACCOUNT} WHERE phone = ?`).get(phone) as AccountRow | undefined;
    },
    setPassword(id: number, passwordHash: string) {
      sql.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    },
    setBlocked(id: number, at: number | null) {
      sql.prepare('UPDATE accounts SET blocked_at = ? WHERE id = ?').run(at, id);
    },
    accountSeen(id: number, now: number) {
      sql.prepare('UPDATE accounts SET last_seen_at = ? WHERE id = ?').run(now, id);
    },
    /** What was counted stays, without who it was. */
    deleteAccount(id: number) {
      for (const table of ['device_days', 'devices', 'ai_calls']) sql.prepare(`UPDATE ${table} SET account_id = NULL WHERE account_id = ?`).run(id);
      sql.prepare('DELETE FROM memberships WHERE account_id = ?').run(id);
      sql.prepare('DELETE FROM accounts WHERE id = ?').run(id);
    },

    // ---------- Homes ----------

    createHome(name: string, now: number): number {
      return Number(sql.prepare('INSERT INTO homes (name, created_at, wake_at) VALUES (?, ?, 0)').run(name, now).lastInsertRowid);
    },
    /** A home from before the accounts keeps its number, and everything it could do. */
    adoptHome(id: number, name: string, now: number) {
      sql.prepare(`INSERT INTO homes (id, name, plan, created_at, wake_at) VALUES (?, ?, 'pro', ?, 0)`).run(id, name, now);
    },
    countHomes: () => number('SELECT count(*) AS n FROM homes'),
    findHome(id: number): HomeRow | undefined {
      return sql.prepare(`${SELECT_HOME} WHERE id = ? AND deleted_at IS NULL`).get(id) as HomeRow | undefined;
    },
    deleteHome(id: number, now: number) {
      sql.prepare('DELETE FROM memberships WHERE home_id = ?').run(id);
      sql.prepare('DELETE FROM codes WHERE home_id = ?').run(id);
      sql.prepare(`UPDATE homes SET deleted_at = ?, name = '' WHERE id = ?`).run(now, id);
    },
    setPlan(id: number, plan: PlanId, until: number | null, source: PlanSource) {
      sql.prepare('UPDATE homes SET plan = ?, plan_until = ?, plan_source = ? WHERE id = ?').run(plan, until, source, id);
    },
    makeHomesFolder(dir: string) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700);
    },
    markOpen(id: number) {
      sql.prepare('UPDATE homes SET wake_at = -1 WHERE id = ?').run(id);
    },
    /** The homes that were open when a server was killed may have something to do. */
    wakeUnclosed() {
      sql.exec('UPDATE homes SET wake_at = 0 WHERE wake_at = -1');
    },
    setWakeAt(id: number, at: number | null) {
      sql.prepare('UPDATE homes SET wake_at = ? WHERE id = ?').run(at, id);
    },
    getHomesToWake(now: number, limit: number): number[] {
      return sql
        .prepare('SELECT id FROM homes WHERE deleted_at IS NULL AND wake_at >= 0 AND wake_at <= ? ORDER BY wake_at LIMIT ?')
        .all(now, limit)
        .map(({ id }) => id as number);
    },
    getHomeIds: () => sql.prepare('SELECT id FROM homes WHERE deleted_at IS NULL ORDER BY id').all().map(({ id }) => id as number),

    addMembership({ accountId, homeId, memberId }: Membership, now: number) {
      sql.prepare('INSERT INTO memberships (account_id, home_id, member_id, used_at) VALUES (?, ?, ?, ?)').run(accountId, homeId, memberId, now);
    },
    /** The home that was used last comes first. */
    getMemberships(accountId: number): Membership[] {
      return sql
        .prepare(
          `SELECT account_id AS accountId, home_id AS homeId, member_id AS memberId FROM memberships
           WHERE account_id = ? ORDER BY used_at DESC, home_id`,
        )
        .all(accountId) as Membership[];
    },
    /** Undefined for a member from before the accounts. */
    findAccountOf(homeId: number, memberId: number): AccountRow | undefined {
      return sql
        .prepare(`${SELECT_ACCOUNT} WHERE id = (SELECT account_id FROM memberships WHERE home_id = ? AND member_id = ?)`)
        .get(homeId, memberId) as AccountRow | undefined;
    },
    membershipUsed(accountId: number, homeId: number, now: number) {
      sql
        .prepare(
          `UPDATE memberships SET used_at = max(?1, (SELECT max(used_at) FROM memberships WHERE account_id = ?2) + 1)
           WHERE account_id = ?2 AND home_id = ?3`,
        )
        .run(now, accountId, homeId);
    },
    deleteMembership(homeId: number, memberId: number) {
      sql.prepare('DELETE FROM memberships WHERE home_id = ? AND member_id = ?').run(homeId, memberId);
    },

    addCode(codeHash: string, homeId: number, expiresAt: number, now: number) {
      // Kept for some days after its end, so that the person still learns why it does not work any more.
      sql.prepare('DELETE FROM codes WHERE expires_at < ?').run(now - 30 * DAY);
      sql.prepare('INSERT OR REPLACE INTO codes (code_hash, home_id, expires_at) VALUES (?, ?, ?)').run(codeHash, homeId, expiresAt);
    },
    findHomeOfCode(codeHash: string): number | undefined {
      return sql.prepare('SELECT home_id AS id FROM codes WHERE code_hash = ?').get(codeHash)?.id as number | undefined;
    },

    // ---------- Subscriptions ----------

    findPurchase(subscription: string): PurchaseRow | undefined {
      const row = sql.prepare(`${SELECT_PURCHASE} WHERE subscription = ?`).get(subscription);
      return row && toPurchase(row);
    },
    /** The one of the home that lasts longest. */
    findPurchaseOf(homeId: number): PurchaseRow | undefined {
      const row = sql.prepare(`${SELECT_PURCHASE} WHERE home_id = ? ORDER BY valid_until DESC LIMIT 1`).get(homeId);
      return row && toPurchase(row);
    },
    savePurchase(purchase: Omit<PurchaseRow, 'checkedAt'>, now: number) {
      const { subscription, token, homeId, accountId, product, validUntil, renews } = purchase;
      sql
        .prepare(
          `INSERT INTO purchases (subscription, token, home_id, account_id, product, valid_until, renews, created_at, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (subscription) DO UPDATE SET token = excluded.token, product = excluded.product,
             valid_until = excluded.valid_until, renews = excluded.renews, checked_at = excluded.checked_at`,
        )
        .run(subscription, token, homeId, accountId, product, validUntil, Number(renews), now, now);
    },
    movePurchase(subscription: string, homeId: number) {
      sql.prepare('UPDATE purchases SET home_id = ? WHERE subscription = ?').run(homeId, subscription);
    },
    /** That nothing is known of it any more, or that Bazaar did not answer. */
    purchaseChecked(subscription: string, renews: boolean, now: number) {
      sql.prepare('UPDATE purchases SET renews = ?, checked_at = ? WHERE subscription = ?').run(Number(renews), now, subscription);
    },
    /** Those that should have been renewed by now, and were not asked about lately. */
    getPurchasesToCheck(endsBefore: number, checkedBefore: number): PurchaseRow[] {
      return sql
        .prepare(`${SELECT_PURCHASE} WHERE renews = 1 AND valid_until < ? AND checked_at < ? ORDER BY valid_until LIMIT 50`)
        .all(endsBefore, checkedBefore)
        .map(toPurchase);
    },

    // ---------- What is counted ----------

    startAiCall({ homeId, accountId, kind, model }: AiCall, now: number): number {
      const { lastInsertRowid } = sql
        .prepare('INSERT INTO ai_calls (home_id, account_id, kind, model, day, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(homeId, accountId, kind, model, dayOf(now), now);
      return Number(lastInsertRowid);
    },
    endAiCall(id: number, { failure, tokensIn, tokensOut, ms }: AiOutcome, counts: boolean) {
      sql
        .prepare('UPDATE ai_calls SET failure = ?, tokens_in = ?, tokens_out = ?, ms = ?, counts = ? WHERE id = ?')
        .run(failure, tokensIn, tokensOut, ms, Number(counts), id);
    },
    /** When the requests were made that count for the plan of the home. */
    getAiCallTimes(homeId: number, since: number): number[] {
      return sql
        .prepare('SELECT created_at AS at FROM ai_calls WHERE home_id = ? AND created_at > ? AND counts = 1')
        .all(homeId, since)
        .map(({ at }) => at as number);
    },
    countAiCalls: (day: string) => number('SELECT count(*) AS n FROM ai_calls WHERE day = ?', day),

    hasDevice: (id: string) => sql.prepare('SELECT 1 FROM devices WHERE id = ?').get(id) !== undefined,
    deviceSeen(device: { id: string; kind: DeviceKind; version: string; accountId: number | null; homeId: number | null }, now: number) {
      const { id, kind, version, accountId, homeId } = device;
      sql
        .prepare(
          `INSERT INTO devices (id, kind, version, account_id, home_id, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, version = excluded.version, seen_at = excluded.seen_at,
             account_id = coalesce(excluded.account_id, account_id), home_id = coalesce(excluded.home_id, home_id)`,
        )
        .run(id, kind, version, accountId, homeId, now, now);
      sql
        .prepare(
          `INSERT INTO device_days (day, device_id, account_id) VALUES (?, ?, ?)
           ON CONFLICT DO UPDATE SET account_id = coalesce(excluded.account_id, account_id)`,
        )
        .run(dayOf(now), id, accountId);
    },
    countChange(homeId: number, now: number) {
      sql
        .prepare('INSERT INTO home_days (day, home_id, changes) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET changes = changes + 1')
        .run(dayOf(now), homeId);
    },
    deleteOld(now: number) {
      sql.prepare('DELETE FROM ai_calls WHERE created_at < ?').run(now - KEEP_AI_MS);
      sql.prepare('DELETE FROM device_days WHERE day < ?').run(dayOf(now - KEEP_AI_MS));
      sql.prepare('DELETE FROM home_days WHERE day < ?').run(dayOf(now - KEEP_AI_MS));
      sql.prepare('DELETE FROM owner_sessions WHERE expires_at < ?').run(now);
    },

    // ---------- The owner ----------

    getOwnerHash: () => sql.prepare('SELECT password_hash AS hash FROM owner').get()?.hash as string | undefined,
    setOwnerHash(hash: string) {
      sql.prepare('INSERT INTO owner (id, password_hash) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET password_hash = excluded.password_hash').run(hash);
      // Whoever was in with the old one is out, and no link works any more.
      sql.exec('DELETE FROM owner_sessions; DELETE FROM owner_codes;');
    },
    /** The only link that works from now on. */
    setOwnerCode(codeHash: string, expiresAt: number) {
      sql.exec('DELETE FROM owner_codes');
      sql.prepare('INSERT INTO owner_codes (code_hash, expires_at) VALUES (?, ?)').run(codeHash, expiresAt);
    },
    isOwnerCode: (codeHash: string, now: number) =>
      sql.prepare('SELECT 1 FROM owner_codes WHERE code_hash = ? AND expires_at > ?').get(codeHash, now) !== undefined,
    addOwnerSession(tokenHash: string, expiresAt: number) {
      sql.prepare('INSERT INTO owner_sessions (token_hash, expires_at) VALUES (?, ?)').run(tokenHash, expiresAt);
    },
    isOwnerSession: (tokenHash: string, now: number) =>
      sql.prepare('SELECT 1 FROM owner_sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now) !== undefined,
    deleteOwnerSession(tokenHash: string) {
      sql.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(tokenHash);
    },
    /** What the owner has done in the panel. */
    addLog(text: string, now: number) {
      sql.prepare('INSERT INTO owner_log (at, text) VALUES (?, ?)').run(now, text);
    },

    ...reports(sql, number),
  };
}

/** What the panel shows. */
function reports(sql: DatabaseSync, number: (query: string, ...values: (string | number)[]) => number) {
  /** One row for each of the last days, also where nothing happened. */
  function byDay(query: string, days: string[]): number[] {
    const found = new Map(sql.prepare(query).all(days[0]!).map(({ day, n }) => [day as string, n as number]));
    return days.map((day) => found.get(day) ?? 0);
  }

  return {
    getReport(now: number, length: number) {
      const today = dayOf(now);
      const days = Array.from({ length }, (_, index) => addDays(today, index - length + 1));
      const week = addDays(today, -6);
      const month = addDays(today, -29);
      // Accounts are kept with their time, not their day; the offset of Iran has been the same since 2022.
      const createdDay = `date((created_at + 12600000) / 1000, 'unixepoch')`;
      const devices = sql.prepare('SELECT kind, count(*) AS n FROM devices GROUP BY kind').all() as { kind: DeviceKind; n: number }[];
      const ofKind = (kind: DeviceKind) => devices.find((device) => device.kind === kind)?.n ?? 0;
      const active = (since: string) => number('SELECT count(DISTINCT device_id) AS n FROM device_days WHERE day >= ?', since);
      return {
        accounts: number('SELECT count(*) AS n FROM accounts'),
        homes: number('SELECT count(*) AS n FROM homes WHERE deleted_at IS NULL'),
        members: number('SELECT count(*) AS n FROM memberships'),
        installs: { android: ofKind('android'), pwa: ofKind('pwa') },
        devices: { all: ofKind('android') + ofKind('pwa') + ofKind('web'), web: ofKind('web') },
        active: { day: active(today), week: active(week), month: active(month) },
        activeHomes: {
          day: number('SELECT count(*) AS n FROM home_days WHERE day = ?', today),
          week: number('SELECT count(DISTINCT home_id) AS n FROM home_days WHERE day >= ?', week),
          month: number('SELECT count(DISTINCT home_id) AS n FROM home_days WHERE day >= ?', month),
        },
        paying: number(
          `SELECT count(*) AS n FROM homes WHERE deleted_at IS NULL AND plan <> 'free' AND plan_source = 'bazaar' AND plan_until > ?`,
          now,
        ),
        plans: sql
          .prepare(
            `SELECT CASE WHEN plan_until IS NOT NULL AND plan_until <= ? THEN 'free' ELSE plan END AS plan, count(*) AS n
             FROM homes WHERE deleted_at IS NULL GROUP BY 1`,
          )
          .all(now) as { plan: PlanId; n: number }[],
        versions: sql
          .prepare(`SELECT kind, version, count(*) AS n FROM devices WHERE seen_at > ? GROUP BY kind, version ORDER BY n DESC LIMIT 12`)
          .all(now - 30 * DAY) as { kind: DeviceKind; version: string; n: number }[],
        days: {
          names: days,
          signups: byDay(`SELECT ${createdDay} AS day, count(*) AS n FROM accounts WHERE ${createdDay} >= ? GROUP BY 1`, days),
          installs: byDay(`SELECT ${createdDay} AS day, count(*) AS n FROM devices WHERE kind <> 'web' AND ${createdDay} >= ? GROUP BY 1`, days),
          devices: byDay('SELECT day, count(*) AS n FROM device_days WHERE day >= ? GROUP BY day', days),
          changes: byDay('SELECT day, sum(changes) AS n FROM home_days WHERE day >= ? GROUP BY day', days),
          ai: byDay('SELECT day, count(*) AS n FROM ai_calls WHERE day >= ? GROUP BY day', days),
        },
        ai: {
          today: number('SELECT count(*) AS n FROM ai_calls WHERE day = ?', today),
          ...(sql
            .prepare(
              `SELECT count(*) AS month, coalesce(sum(failure IS NOT NULL), 0) AS failed, coalesce(sum(tokens_in), 0) AS tokensIn,
                 coalesce(sum(tokens_out), 0) AS tokensOut, coalesce(round(avg(ms)), 0) AS averageMs
               FROM ai_calls WHERE day >= ?`,
            )
            .get(month) as { month: number; failed: number; tokensIn: number; tokensOut: number; averageMs: number }),
          kinds: sql
            .prepare(
              `SELECT kind, count(*) AS n, sum(failure IS NOT NULL) AS failed, sum(tokens_in) AS tokensIn, sum(tokens_out) AS tokensOut
               FROM ai_calls WHERE day >= ? GROUP BY kind ORDER BY n DESC`,
            )
            .all(month) as { kind: string; n: number; failed: number; tokensIn: number; tokensOut: number }[],
          failures: sql
            .prepare('SELECT failure, count(*) AS n FROM ai_calls WHERE day >= ? AND failure IS NOT NULL GROUP BY failure ORDER BY n DESC')
            .all(month) as { failure: string; n: number }[],
          homes: sql
            .prepare(
              `SELECT a.home_id AS homeId, coalesce(h.name, '') AS name, count(*) AS n FROM ai_calls a LEFT JOIN homes h ON h.id = a.home_id
               WHERE a.day >= ? GROUP BY a.home_id ORDER BY n DESC LIMIT 5`,
            )
            .all(month) as { homeId: number; name: string; n: number }[],
        },
      };
    },
    /** The newest first; the search is a part of a number or of a name. */
    listAccounts(search: string, limit: number, offset: number) {
      return sql
        .prepare(
          `SELECT a.id, a.phone, a.name, a.created_at AS createdAt, a.last_seen_at AS seenAt, a.blocked_at AS blockedAt,
             (SELECT count(*) FROM memberships m WHERE m.account_id = a.id) AS homes,
             (SELECT count(*) FROM devices d WHERE d.account_id = a.id) AS devices
           FROM accounts a WHERE instr(a.phone, ?1) OR instr(a.name, ?1) ORDER BY a.id DESC LIMIT ?2 OFFSET ?3`,
        )
        .all(search, limit, offset) as {
        id: number; phone: string; name: string; createdAt: number; seenAt: number; blockedAt: number | null; homes: number; devices: number;
      }[];
    },
    listHomes(search: string, now: number, limit: number, offset: number) {
      const month = addDays(dayOf(now), -29);
      return sql
        .prepare(
          `SELECT h.id, h.name, h.plan, h.plan_until AS planUntil, h.plan_source AS planSource, h.created_at AS createdAt,
             (SELECT count(*) FROM memberships m WHERE m.home_id = h.id) AS members,
             (SELECT group_concat(a.phone, ' ') FROM memberships m JOIN accounts a ON a.id = m.account_id WHERE m.home_id = h.id) AS phones,
             (SELECT coalesce(sum(changes), 0) FROM home_days d WHERE d.home_id = h.id AND d.day >= ?1) AS changes,
             (SELECT count(*) FROM ai_calls c WHERE c.home_id = h.id AND c.day >= ?1) AS ai
           FROM homes h
           WHERE h.deleted_at IS NULL AND (instr(h.name, ?2) OR EXISTS (
             SELECT 1 FROM memberships m JOIN accounts a ON a.id = m.account_id WHERE m.home_id = h.id AND instr(a.phone, ?2)))
           ORDER BY h.id DESC LIMIT ?3 OFFSET ?4`,
        )
        .all(month, search, limit, offset) as {
        id: number; name: string; plan: PlanId; planUntil: number | null; planSource: PlanSource; createdAt: number;
        members: number; phones: string | null; changes: number; ai: number;
      }[];
    },
    listPurchases(limit: number) {
      return sql
        .prepare(
          `SELECT p.product, p.home_id AS homeId, h.name AS home, a.phone, p.created_at AS createdAt, p.valid_until AS validUntil, p.renews
           FROM purchases p JOIN homes h ON h.id = p.home_id LEFT JOIN accounts a ON a.id = p.account_id
           ORDER BY p.created_at DESC LIMIT ?`,
        )
        .all(limit)
        .map((row) => ({ ...row, renews: row.renews === 1 })) as {
        product: string; homeId: number; home: string; phone: string | null; createdAt: number; validUntil: number; renews: boolean;
      }[];
    },
    listLog: (limit: number) =>
      sql.prepare('SELECT at, text FROM owner_log ORDER BY id DESC LIMIT ?').all(limit) as { at: number; text: string }[],
  };
}
