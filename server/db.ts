import type { DatabaseSync } from 'node:sqlite';
import type {
  AccessKey,
  FailureReason,
  HistoryEvent,
  Home,
  Invite,
  Item,
  ItemEvent,
  Member,
  Notifications,
  NotificationSettings,
  OpRequest,
  OpResult,
  PlanStatus,
  Purchase,
  PushMessage,
  Role,
} from '../core/api.ts';
import { nameKey } from '../core/normalize.ts';
import type { Lot, LotState } from '../core/pantry.ts';
import type { Dish, PlanTask } from '../core/plan.ts';
import type { Recipe } from '../core/recipes.ts';
import { type BoughtState, type ItemState, NEW_ITEM } from '../core/stock.ts';
import { openSqlite } from './sqlite.ts';

// All SQL about what is inside one home: each home has a database of its own. The accounts, the plans and whatever
// else is about the whole program is in central.ts. All times are integer UTC milliseconds.

export type CodeKind = 'invite' | 'device';

export type CodeRow = {
  id: number;
  /** Whose device a device code signs in. */
  member_id: number | null;
  created_by: number | null;
  expires_at: number | null;
  consumed_at: number | null;
  revoked_at: number | null;
};

/** How a session began. */
export type SignInWay = 'password' | 'own code' | 'admin code';
const WAYS: SignInWay[] = ['password', 'own code', 'admin code'];

export type SessionRow = {
  member_id: number;
  by_code: number;
  created_at: number;
  name: string;
  role: Role;
  removed_at: number | null;
  expires_at: number;
};

export type ItemRow = { id: number; name: string; version: number; state: ItemState };

export type PurchaseRow = { id: number; itemId: number; boughtAt: number; voidedAt: number | null; bought: BoughtState };

export type Operation = {
  opId: string;
  memberId: number;
  type: OpRequest['type'];
  itemId: number;
  itemVersionAfter: number;
  /** The item before the operation; null when undo does not apply to it. */
  undo: ItemState | null;
  result: OpResult;
  createdAt: number;
};

export type SubscriptionRow = { endpoint: string; p256dh: string; auth: string };

/** Who gets news, and the last event they have been told about. */
export type Recipient = Omit<NotificationSettings, 'notifyPush'> & { id: number; cursor: number };

/** news tells what changed in the home, a reminder that a step of a plan is due; a test is sent by hand. */
export type DeliveryKind = 'news' | 'reminder' | 'test';

export type Delivery = {
  id: number;
  memberId: number;
  kind: DeliveryKind;
  /** The ones that failed. */
  attempts: number;
  payload: PushMessage;
};

/** Where a lot comes from or what ended it: a purchase, an operation, a request or a plan, like 'purchase:12'. */
export type Cause = `${'purchase' | 'op' | 'request' | 'plan'}:${string | number}`;

export type LotRow = Lot & { itemId: number };

export type PlanRow = {
  id: number;
  requestId: string;
  title: string;
  serveAt: number;
  status: PlanStatus;
  madeBy: number;
  /** The recipes as they were when the plan was made. */
  dishes: Dish[];
};

export type TaskRow = PlanTask & { doneAt: number | null; doneBy: number | null };

/** What a plan has put on the shopping list, and what it needs to take it off again. */
export type ShoppingRow = {
  /** The key of the need. */
  key: string;
  itemId: number;
  wantId: string;
  /** The item was not on the list before, so the plan alone wants it. */
  isNew: boolean;
  /** The item belonged to the home before the plan. */
  wasTracked: boolean;
  quantityBefore: string;
  quantityAfter: string;
  buyBy: number;
};

export type Db = ReturnType<typeof openDb>;

type Row = Record<string, unknown>;

const STATE_COLUMNS = `i.stock, i.tracked, i.wanted, i.want_id AS wantId, i.quantity, i.note,
  i.added_by AS addedBy, i.added_at AS addedAt`;

const SELECT_ITEMS = `
  SELECT i.id, i.name, ${STATE_COLUMNS}, i.updated_at AS updatedAt,
    count(p.id) FILTER (WHERE p.voided_at IS NULL) AS buyCount,
    max(p.bought_at) FILTER (WHERE p.voided_at IS NULL) AS lastBoughtAt
  FROM items i LEFT JOIN purchases p ON p.item_id = i.id`;

const SELECT_PURCHASES = `
  SELECT p.id, p.item_id AS itemId, i.name AS itemName, p.buyer_id AS buyerId, p.bought_at AS boughtAt, p.quantity
  FROM purchases p JOIN items i ON i.id = p.item_id`;

/** When a member m gets news. */
const NEWS_ON = 'm.notify_push = 1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.member_id = m.id)';

const SELECT_LOTS = `
  SELECT id, item_id AS itemId, place, amount, unit, expires_on AS expiresOn, guessed FROM lots`;

const SELECT_PLANS = `
  SELECT id, request_id AS requestId, title, serve_at AS serveAt, status, made_by AS madeBy, dishes FROM plans`;

function toLotRow(row: Row): LotRow {
  return { ...row, guessed: row.guessed === 1 } as LotRow;
}

function toPlanRow(row: Row): PlanRow {
  return { ...row, dishes: JSON.parse(row.dishes as string) } as PlanRow;
}

/** SQLite has no booleans. */
function withBooleans<T>(row: Row): T {
  return { ...row, tracked: row.tracked === 1, wanted: row.wanted === 1 } as T;
}

function toItemRow(row: Row | undefined): ItemRow | undefined {
  if (!row) return undefined;
  const { id, name, version, ...state } = row;
  return { id, name, version, state: withBooleans<ItemState>(state) } as ItemRow;
}

// Append only: PRAGMA user_version is the number of migrations already applied.
const migrations: ((sql: DatabaseSync) => void)[] = [
  (sql) =>
    sql.exec(`
      CREATE TABLE home (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        name TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
        created_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE members (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
        phone TEXT,
        phone_verified_at INTEGER,
        notify_push INTEGER NOT NULL DEFAULT 0,
        notify_sms INTEGER NOT NULL DEFAULT 0,
        quiet_enabled INTEGER NOT NULL DEFAULT 1,
        quiet_start TEXT NOT NULL DEFAULT '22:30',
        quiet_end TEXT NOT NULL DEFAULT '07:30',
        push_cursor INTEGER NOT NULL DEFAULT 0,
        sms_cursor INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        removed_at INTEGER
      ) STRICT;

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        member_id INTEGER NOT NULL REFERENCES members(id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX sessions_member ON sessions(member_id);

      CREATE TABLE codes (
        id INTEGER PRIMARY KEY,
        code_hash TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('setup', 'invite', 'device', 'phone')),
        member_id INTEGER REFERENCES members(id),
        created_by INTEGER REFERENCES members(id),
        payload TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        consumed_at INTEGER,
        revoked_at INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      -- Phone codes have only 5 digits, so two of them may be equal.
      CREATE UNIQUE INDEX codes_hash ON codes(code_hash) WHERE kind <> 'phone';

      CREATE TABLE events (
        id INTEGER PRIMARY KEY,
        member_id INTEGER REFERENCES members(id),
        type TEXT NOT NULL,
        item_id INTEGER,
        detail TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
      INSERT INTO settings (key, value) VALUES ('rev', '0');
    `),
  (sql) =>
    sql.exec(`
      CREATE TABLE items (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        stock TEXT NOT NULL CHECK (stock IN ('have', 'low', 'out')),
        tracked INTEGER NOT NULL CHECK (tracked IN (0, 1)),
        wanted INTEGER NOT NULL CHECK (wanted IN (0, 1)),
        want_id TEXT,
        quantity TEXT NOT NULL,
        note TEXT NOT NULL,
        added_by INTEGER REFERENCES members(id),
        added_at INTEGER,
        updated_at INTEGER NOT NULL,
        version INTEGER NOT NULL,
        CHECK (wanted = (want_id IS NOT NULL)),
        -- The two rules of core/stock.ts.
        CHECK (stock = 'have' OR (tracked = 1 AND wanted = 1))
      ) STRICT;

      CREATE TABLE purchases (
        id INTEGER PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES items(id),
        buyer_id INTEGER NOT NULL REFERENCES members(id),
        bought_at INTEGER NOT NULL,
        quantity TEXT NOT NULL,
        note TEXT NOT NULL,
        prev_stock TEXT NOT NULL CHECK (prev_stock IN ('have', 'low', 'out')),
        prev_added_by INTEGER REFERENCES members(id),
        want_id TEXT NOT NULL,
        voided_at INTEGER,
        voided_by INTEGER REFERENCES members(id)
      ) STRICT;
      CREATE INDEX purchases_item ON purchases(item_id);
      -- A request is bought once, unless the purchase is undone.
      CREATE UNIQUE INDEX purchases_want ON purchases(want_id) WHERE voided_at IS NULL;

      CREATE TABLE operations (
        op_id TEXT PRIMARY KEY,
        member_id INTEGER NOT NULL REFERENCES members(id),
        type TEXT NOT NULL,
        item_id INTEGER NOT NULL REFERENCES items(id),
        item_version_after INTEGER NOT NULL,
        undo TEXT,
        result TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX operations_created ON operations(created_at);
    `),
  (sql) => {
    const update = sql.prepare('UPDATE members SET name_key = ? WHERE id = ?');
    for (const { id, name } of sql.prepare('SELECT id, name FROM members').all()) {
      update.run(nameKey(name as string), id!);
    }
    // The name of a removed member is free again.
    sql.exec('CREATE UNIQUE INDEX members_active_name ON members(name_key) WHERE removed_at IS NULL');
  },
  (sql) =>
    sql.exec(`
      CREATE TABLE push_subscriptions (
        id INTEGER PRIMARY KEY,
        member_id INTEGER NOT NULL REFERENCES members(id),
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX push_subscriptions_member ON push_subscriptions(member_id);

      CREATE TABLE deliveries (
        -- Never used twice: a row may be deleted while it is being sent.
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        member_id INTEGER NOT NULL REFERENCES members(id),
        channel TEXT NOT NULL CHECK (channel IN ('push', 'sms')),
        kind TEXT NOT NULL CHECK (kind IN ('news', 'test')),
        -- Both are null for a test.
        from_event_id INTEGER REFERENCES events(id),
        to_event_id INTEGER REFERENCES events(id),
        payload TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'capped')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        -- Null when the scheduler has nothing to do with it (any more).
        next_attempt_at INTEGER,
        created_at INTEGER NOT NULL,
        sent_at INTEGER,
        failed_at INTEGER,
        UNIQUE (member_id, channel, from_event_id, to_event_id)
      ) STRICT;
      CREATE INDEX deliveries_pending ON deliveries(next_attempt_at) WHERE status = 'pending';
    `),
  (sql) =>
    sql.exec(`
      CREATE TABLE lots (
        id INTEGER PRIMARY KEY,
        item_id INTEGER NOT NULL REFERENCES items(id),
        place TEXT NOT NULL CHECK (place IN ('fridge', 'freezer', 'cabinet', 'storeroom', 'counter')),
        amount REAL CHECK (amount > 0),
        unit TEXT,
        -- A local day, like 2026-12-31.
        expires_on TEXT,
        guessed INTEGER NOT NULL CHECK (guessed IN (0, 1)),
        added_by INTEGER NOT NULL REFERENCES members(id),
        added_at INTEGER NOT NULL,
        -- What brought it and what ended it, so that undoing that undoes this too.
        cause TEXT NOT NULL,
        -- The request that recorded it, which may come twice; null for a purchase from the list.
        request_id TEXT,
        ended_at INTEGER,
        ended_by TEXT,
        CHECK ((amount IS NULL) = (unit IS NULL)),
        CHECK ((ended_at IS NULL) = (ended_by IS NULL))
      ) STRICT;
      CREATE INDEX lots_item ON lots(item_id) WHERE ended_at IS NULL;
      CREATE INDEX lots_cause ON lots(cause);
      CREATE INDEX lots_request ON lots(request_id) WHERE request_id IS NOT NULL;
      CREATE INDEX lots_ended ON lots(ended_by) WHERE ended_by IS NOT NULL;

      CREATE TABLE recipes (
        id INTEGER PRIMARY KEY,
        data TEXT NOT NULL,
        made_by INTEGER NOT NULL REFERENCES members(id),
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      ) STRICT;

      CREATE TABLE plans (
        id INTEGER PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        serve_at INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'cooked', 'cancelled')),
        made_by INTEGER NOT NULL REFERENCES members(id),
        dishes TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        ended_at INTEGER
      ) STRICT;
      CREATE INDEX plans_open ON plans(serve_at) WHERE status = 'open';

      CREATE TABLE plan_tasks (
        plan_id INTEGER NOT NULL REFERENCES plans(id),
        key TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('hands', 'heat', 'rest', 'thaw')),
        starts_at INTEGER NOT NULL,
        ends_at INTEGER NOT NULL,
        text TEXT NOT NULL,
        dish TEXT NOT NULL,
        part TEXT NOT NULL,
        remind INTEGER NOT NULL CHECK (remind IN (0, 1)),
        chill INTEGER NOT NULL CHECK (chill IN (0, 1)),
        done_at INTEGER,
        done_by INTEGER REFERENCES members(id),
        reminded_at INTEGER,
        PRIMARY KEY (plan_id, key)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE plan_shopping (
        plan_id INTEGER NOT NULL REFERENCES plans(id),
        key TEXT NOT NULL,
        item_id INTEGER NOT NULL REFERENCES items(id),
        want_id TEXT NOT NULL,
        is_new INTEGER NOT NULL CHECK (is_new IN (0, 1)),
        was_tracked INTEGER NOT NULL CHECK (was_tracked IN (0, 1)),
        quantity_before TEXT NOT NULL,
        quantity_after TEXT NOT NULL,
        buy_by INTEGER NOT NULL,
        reminded_at INTEGER,
        PRIMARY KEY (plan_id, key)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE access_keys (
        id INTEGER PRIMARY KEY,
        key_hash TEXT NOT NULL UNIQUE,
        member_id INTEGER NOT NULL REFERENCES members(id),
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      ) STRICT;

      CREATE TABLE ai_calls (
        id INTEGER PRIMARY KEY,
        member_id INTEGER NOT NULL REFERENCES members(id),
        kind TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX ai_calls_created ON ai_calls(created_at);

      -- The same table as before, which now takes reminders too.
      CREATE TABLE new_deliveries (
        -- Never used twice: a row may be deleted while it is being sent.
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        member_id INTEGER NOT NULL REFERENCES members(id),
        channel TEXT NOT NULL CHECK (channel IN ('push', 'sms')),
        kind TEXT NOT NULL CHECK (kind IN ('news', 'reminder', 'test')),
        -- Both are null unless it is news.
        from_event_id INTEGER REFERENCES events(id),
        to_event_id INTEGER REFERENCES events(id),
        payload TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'capped')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        -- Null when the scheduler has nothing to do with it (any more).
        next_attempt_at INTEGER,
        created_at INTEGER NOT NULL,
        sent_at INTEGER,
        failed_at INTEGER,
        UNIQUE (member_id, channel, from_event_id, to_event_id)
      ) STRICT;
      INSERT INTO new_deliveries SELECT * FROM deliveries;
      DROP TABLE deliveries;
      ALTER TABLE new_deliveries RENAME TO deliveries;
      CREATE INDEX deliveries_pending ON deliveries(next_attempt_at) WHERE status = 'pending';
    `),
  // SMS is gone, and with it every number that was kept for it. Phone numbers belong to the accounts of central.ts.
  (sql) =>
    sql.exec(`
      DELETE FROM deliveries WHERE channel = 'sms';
      DELETE FROM codes WHERE kind IN ('phone', 'setup');
      ALTER TABLE members DROP COLUMN phone;
      ALTER TABLE members DROP COLUMN phone_verified_at;
      ALTER TABLE members DROP COLUMN notify_sms;
      ALTER TABLE members DROP COLUMN sms_cursor;
      -- Counted for the whole program in central.ts.
      DROP TABLE ai_calls;
      -- How the session began: 0 with the password, 1 with a code of the member, 2 with a code of the admin.
      ALTER TABLE sessions ADD COLUMN by_code INTEGER NOT NULL DEFAULT 0 CHECK (by_code IN (0, 1, 2));
    `),
];

/** The version of a home's database that this program makes. */
export const HOME_VERSION = migrations.length;

/** Opens the database of one home, and makes it when there is none. */
export function openDb(file: string) {
  const { sql, tx } = openSqlite(file, migrations);

  /** What there is of an item at home now, the oldest first. */
  function getLots(itemId: number): LotRow[] {
    return sql.prepare(`${SELECT_LOTS} WHERE item_id = ? AND ended_at IS NULL ORDER BY id`).all(itemId).map(toLotRow);
  }

  /** An item without lots says nothing about them: most of what a home follows is only 'have' or 'out'. */
  function withLots(item: Item, lots: LotRow[]): Item {
    return lots.length ? { ...item, lots: lots.map(({ itemId: _, ...lot }) => lot) } : item;
  }

  return {
    tx,
    close: () => sql.close(),

    getRev(): number {
      const row = sql.prepare(`SELECT CAST(value AS INTEGER) AS rev FROM settings WHERE key = 'rev'`).get();
      return (row as { rev: number }).rev;
    },
    /** Call once in every transaction that changes what the members see. */
    bumpRev() {
      sql.prepare(`UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev'`).run();
    },

    getSetting(key: string): string | undefined {
      return sql.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value as string | undefined;
    },
    addSetting(key: string, value: string) {
      sql.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, value);
    },

    /** Its number is known only outside; see describeHome in homes.ts. */
    getHome(): Omit<Home, 'id'> | undefined {
      return sql.prepare('SELECT name, timezone FROM home').get() as Omit<Home, 'id'> | undefined;
    },
    createHome(name: string, now: number) {
      sql.prepare('INSERT INTO home (id, name, created_at) VALUES (1, ?, ?)').run(name, now);
    },

    createMember(member: { name: string; nameKey: string; role: Role }, now: number): Member {
      const { lastInsertRowid } = sql
        .prepare('INSERT INTO members (name, name_key, role, created_at) VALUES (?, ?, ?, ?)')
        .run(member.name, member.nameKey, member.role, now);
      return { id: Number(lastInsertRowid), name: member.name, role: member.role };
    },
    /** Finds only an active member; so do the next two. */
    findMember(id: number): Member | undefined {
      return sql.prepare('SELECT id, name, role FROM members WHERE id = ? AND removed_at IS NULL').get(id) as
        | Member
        | undefined;
    },
    findMemberByKey(nameKey: string): Member | undefined {
      return sql.prepare('SELECT id, name, role FROM members WHERE name_key = ? AND removed_at IS NULL').get(nameKey) as
        | Member
        | undefined;
    },
    /** The next admin, when the one before has left. */
    makeAdmin(id: number) {
      sql.prepare(`UPDATE members SET role = 'admin' WHERE id = ?`).run(id);
    },
    findAdmin(): Member | undefined {
      return sql.prepare(`SELECT id, name, role FROM members WHERE role = 'admin' AND removed_at IS NULL`).get() as
        | Member
        | undefined;
    },
    /** Ends the access of a member; the name stays, for the history. */
    removeMember(id: number, now: number) {
      sql
        .prepare(
          'UPDATE members SET removed_at = ?, notify_push = 0 WHERE id = ?',
        )
        .run(now, id);
      sql.prepare('DELETE FROM sessions WHERE member_id = ?').run(id);
      sql.prepare('DELETE FROM codes WHERE member_id = ? AND consumed_at IS NULL').run(id);
      sql.prepare('DELETE FROM push_subscriptions WHERE member_id = ?').run(id);
      sql.prepare('DELETE FROM access_keys WHERE member_id = ?').run(id);
      sql.prepare(`DELETE FROM deliveries WHERE member_id = ? AND status = 'pending'`).run(id);
    },
    /** Also the removed ones. */
    getMembers(): (Member & { removed: boolean })[] {
      const rows = sql.prepare('SELECT id, name, role, removed_at IS NOT NULL AS removed FROM members ORDER BY id').all();
      return rows.map((row) => ({ ...row, removed: row.removed === 1 }) as Member & { removed: boolean });
    },

    createSession(tokenHash: string, memberId: number, way: SignInWay, now: number, expiresAt: number) {
      sql
        .prepare('INSERT INTO sessions (token_hash, member_id, by_code, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(tokenHash, memberId, WAYS.indexOf(way), now, expiresAt);
    },
    getSession(tokenHash: string): SessionRow | undefined {
      return sql
        .prepare(
          `SELECT s.member_id, s.by_code, s.created_at, s.expires_at, m.name, m.role, m.removed_at
           FROM sessions s JOIN members m ON m.id = s.member_id
           WHERE s.token_hash = ?`,
        )
        .get(tokenHash) as SessionRow | undefined;
    },
    extendSession(tokenHash: string, expiresAt: number) {
      sql.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(expiresAt, tokenHash);
    },
    deleteSession(tokenHash: string) {
      sql.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    },
    deleteSessionsOf(memberId: number, except = '') {
      sql.prepare('DELETE FROM sessions WHERE member_id = ? AND token_hash <> ?').run(memberId, except);
    },
    /** The ones that began with a code of the admin. */
    deleteLentSessionsOf(memberId: number) {
      sql.prepare('DELETE FROM sessions WHERE member_id = ? AND by_code = 2').run(memberId);
    },

    /** Returns the id. memberId is whose code it is, createdBy who made it. */
    createCode(
      code: {
        kind: CodeKind;
        codeHash: string;
        memberId?: number;
        createdBy?: number;
        expiresAt: number | null;
      },
      now: number,
    ): number {
      const { lastInsertRowid } = sql
        .prepare(
          'INSERT INTO codes (kind, code_hash, member_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          code.kind,
          code.codeHash,
          code.memberId ?? null,
          code.createdBy ?? null,
          now,
          code.expiresAt,
        );
      return Number(lastInsertRowid);
    },
    /** A code of a removed member is as good as none. */
    getCode(kind: CodeKind, codeHash: string): CodeRow | undefined {
      return sql
        .prepare(
          `SELECT c.id, c.member_id, c.created_by, c.expires_at, c.consumed_at, c.revoked_at
           FROM codes c LEFT JOIN members m ON m.id = c.member_id
           WHERE c.kind = ? AND c.code_hash = ? AND m.removed_at IS NULL`,
        )
        .get(kind, codeHash) as CodeRow | undefined;
    },
    consumeCode(id: number, now: number) {
      sql.prepare('UPDATE codes SET consumed_at = ? WHERE id = ?').run(now, id);
    },
    getOpenCodes(now: number): { codeHash: string; expiresAt: number }[] {
      return sql
        .prepare('SELECT code_hash AS codeHash, expires_at AS expiresAt FROM codes WHERE consumed_at IS NULL AND expires_at > ?')
        .all(now) as { codeHash: string; expiresAt: number }[];
    },
    /** The invites that still work. */
    getInvites(now: number): Invite[] {
      return sql
        .prepare(
          `SELECT id, created_at AS createdAt, expires_at AS expiresAt FROM codes
           WHERE kind = 'invite' AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY id`,
        )
        .all(now) as Invite[];
    },
    /** Tells whether the invite still worked until now. */
    revokeInvite(id: number, now: number): boolean {
      const { changes } = sql
        .prepare(
          `UPDATE codes SET revoked_at = ?
           WHERE id = ? AND kind = 'invite' AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
        )
        .run(now, id, now);
      return changes === 1;
    },
    revokeDeviceCodes(memberId: number, now: number) {
      sql
        .prepare(
          `UPDATE codes SET revoked_at = ?
           WHERE kind = 'device' AND member_id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
        )
        .run(now, memberId);
    },

    addEvent(event: { memberId: number; type: string; itemId?: number; detail: object }, now: number) {
      sql
        .prepare('INSERT INTO events (member_id, type, item_id, detail, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(event.memberId, event.type, event.itemId ?? null, JSON.stringify(event.detail), now);
    },
    /** Events of items and members with an id below before, newest first. */
    getHistory(options: { before: number; limit: number; onlyPurchases: boolean }): HistoryEvent[] {
      const rows = sql
        .prepare(
          `SELECT e.id, e.type, e.member_id AS memberId, m.name AS memberName, e.item_id AS itemId,
             e.created_at AS at, e.detail, p.voided_at AS voidedAt, v.name AS voidedByName
           FROM events e
           JOIN members m ON m.id = e.member_id
           LEFT JOIN purchases p ON e.type = 'item_bought' AND p.id = e.detail ->> 'purchaseId'
           LEFT JOIN members v ON v.id = p.voided_by
           WHERE (e.item_id IS NOT NULL OR e.type IN ('member_joined', 'member_left', 'member_removed'))
             AND e.id < ? AND (e.type = 'item_bought' OR NOT ?)
           ORDER BY e.id DESC LIMIT ?`,
        )
        .all(options.before, Number(options.onlyPurchases), options.limit);
      return rows.map(({ voidedAt, voidedByName, itemId, ...event }) => {
        const detail = JSON.parse(event.detail as string);
        if (itemId === null) return { ...event, detail } as HistoryEvent;
        if (event.type === 'item_bought') Object.assign(detail, { voided: voidedAt !== null, voidedByName, voidedAt });
        return { ...event, itemId, itemName: detail.itemName, detail } as HistoryEvent;
      });
    },

    /** 0 when there is none. */
    getLastEventId(): number {
      return sql.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get()!.id as number;
    },
    /** The events after this one that put an item on the list or took it off, oldest first. */
    getListEvents(after: number): ItemEvent[] {
      const rows = sql
        .prepare(
          `SELECT e.id, e.type, e.member_id AS memberId, m.name AS memberName, e.item_id AS itemId,
             e.created_at AS at, e.detail
           FROM events e JOIN members m ON m.id = e.member_id
           WHERE e.id > ? AND e.item_id IS NOT NULL AND e.detail ->> 'wantedBefore' <> e.detail ->> 'wantedAfter'
           ORDER BY e.id`,
        )
        .all(after);
      return rows.map((event) => {
        const detail = JSON.parse(event.detail as string);
        return { ...event, itemName: detail.itemName, detail } as ItemEvent;
      });
    },

    getNotificationSettings(memberId: number): NotificationSettings {
      const row = sql
        .prepare(
          `SELECT notify_push AS notifyPush, quiet_enabled AS quietEnabled, quiet_start AS quietStart, quiet_end AS quietEnd
           FROM members WHERE id = ?`,
        )
        .get(memberId)!;
      return { ...row, notifyPush: row.notifyPush === 1, quietEnabled: row.quietEnabled === 1 } as NotificationSettings;
    },
    setNotificationSettings(memberId: number, settings: NotificationSettings) {
      const { notifyPush, quietEnabled, quietStart, quietEnd } = settings;
      sql
        .prepare('UPDATE members SET notify_push = ?, quiet_enabled = ?, quiet_start = ?, quiet_end = ? WHERE id = ?')
        .run(Number(notifyPush), Number(quietEnabled), quietStart, quietEnd, memberId);
    },
    /** The active members who want news and have a device for it. */
    getRecipients(): Recipient[] {
      const rows = sql
        .prepare(
          `SELECT m.id, m.quiet_enabled AS quietEnabled, m.quiet_start AS quietStart, m.quiet_end AS quietEnd,
             m.push_cursor AS cursor
           FROM members m WHERE m.removed_at IS NULL AND ${NEWS_ON} ORDER BY m.id`,
        )
        .all();
      return rows.map((row) => ({ ...row, quietEnabled: row.quietEnabled === 1 }) as Recipient);
    },
    /** The member has been told about everything up to this event. */
    setCursor(memberId: number, eventId: number) {
      sql.prepare('UPDATE members SET push_cursor = ? WHERE id = ?').run(eventId, memberId);
    },

    /** An address belongs to the member who registered it last. */
    saveSubscription(memberId: number, { endpoint, p256dh, auth }: SubscriptionRow, now: number) {
      sql
        .prepare(
          `INSERT INTO push_subscriptions (member_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh,
             auth = excluded.auth, created_at = excluded.created_at`,
        )
        .run(memberId, endpoint, p256dh, auth, now);
    },
    /** Of any member. */
    hasSubscription(endpoint: string): boolean {
      return sql.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint = ?').get(endpoint) !== undefined;
    },
    /** The newest first. */
    getSubscriptions(memberId: number): SubscriptionRow[] {
      return sql
        .prepare(
          `SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE member_id = ?
           ORDER BY created_at DESC, id DESC`,
        )
        .all(memberId) as SubscriptionRow[];
    },
    deleteSubscription(memberId: number, endpoint: string) {
      sql.prepare('DELETE FROM push_subscriptions WHERE member_id = ? AND endpoint = ?').run(memberId, endpoint);
    },
    deleteSubscriptionsOf(memberId: number) {
      sql.prepare('DELETE FROM push_subscriptions WHERE member_id = ?').run(memberId);
    },

    /** News has events. A test is sent by the caller at once; the scheduler leaves it alone. */
    createDelivery(
      delivery: Pick<Delivery, 'memberId' | 'kind' | 'payload'> & { events?: { from: number; to: number } },
      now: number,
    ): Delivery {
      const { memberId, kind, payload, events } = delivery;
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO deliveries
             (member_id, channel, kind, from_event_id, to_event_id, payload, status, next_attempt_at, created_at)
           VALUES (?, 'push', ?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(
          memberId,
          kind,
          events?.from ?? null,
          events?.to ?? null,
          JSON.stringify(payload),
          kind === 'test' ? null : now,
          now,
        );
      return { id: Number(lastInsertRowid), memberId, kind, payload, attempts: 0 };
    },
    /**
     * When the notifier has to look at this home again, if nothing happens meanwhile: 0 for "soon, there is news
     * that has not been told yet", null for "never". The two spans say how long before its time a reminder comes.
     */
    getNextWork(stepAhead: number, shoppingAhead: number): number | null {
      const last = sql.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get()!.id as number;
      const isWaiting = sql.prepare(`SELECT 1 FROM members m WHERE m.removed_at IS NULL AND ${NEWS_ON} AND m.push_cursor < ? LIMIT 1`).get(last);
      if (isWaiting) return 0;
      const row = sql
        .prepare(
          `SELECT min(at) AS at FROM (
             SELECT min(next_attempt_at) AS at FROM deliveries WHERE status = 'pending'
             UNION ALL SELECT min(t.starts_at) - ? FROM plan_tasks t JOIN plans p ON p.id = t.plan_id
               WHERE p.status = 'open' AND t.remind = 1 AND t.reminded_at IS NULL AND t.done_at IS NULL
             UNION ALL SELECT min(s.buy_by) - ? FROM plan_shopping s JOIN plans p ON p.id = s.plan_id
               JOIN items i ON i.id = s.item_id
               WHERE p.status = 'open' AND s.reminded_at IS NULL AND i.want_id = s.want_id)`,
        )
        .get(stepAhead, shoppingAhead);
      return (row?.at as number | null | undefined) ?? null;
    },
    getDueDeliveries(now: number): Delivery[] {
      const rows = sql
        .prepare(
          `SELECT id, member_id AS memberId, kind, payload, attempts FROM deliveries
           WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id`,
        )
        .all(now);
      return rows.map((row) => ({ ...row, payload: JSON.parse(row.payload as string) }) as Delivery);
    },
    deliverySent(id: number, now: number) {
      sql.prepare(`UPDATE deliveries SET status = 'sent', sent_at = ?, next_attempt_at = NULL WHERE id = ?`).run(now, id);
    },
    /** Without a next attempt the delivery has failed for good. */
    deliveryFailed(id: number, reason: FailureReason, nextAttemptAt: number | null, now: number) {
      const failed = nextAttemptAt === null;
      sql
        .prepare(
          `UPDATE deliveries SET attempts = attempts + 1, last_error = ?, status = ?, next_attempt_at = ?, failed_at = ?
           WHERE id = ?`,
        )
        .run(reason, failed ? 'failed' : 'pending', nextAttemptAt, failed ? now : null, id);
    },
    deletePendingNews(memberId: number) {
      sql.prepare(`DELETE FROM deliveries WHERE member_id = ? AND kind = 'news' AND status = 'pending'`).run(memberId);
    },
    countTests(memberId: number, since: number): number {
      return sql
        .prepare(`SELECT count(*) AS n FROM deliveries WHERE member_id = ? AND kind = 'test' AND created_at > ?`)
        .get(memberId, since)!.n as number;
    },
    /** The latest failure, unless something got through afterwards. */
    getLastFailure(memberId: number, since: number): Notifications['lastFailure'] {
      const row = sql
        .prepare(
          `SELECT f.failed_at AS at, f.last_error AS reason FROM deliveries f
           WHERE f.member_id = ? AND f.status = 'failed' AND f.failed_at >= ? AND NOT EXISTS (
             SELECT 1 FROM deliveries s
             WHERE s.member_id = f.member_id AND s.status = 'sent'
               AND (s.sent_at, s.id) > (f.failed_at, f.id)
           )
           ORDER BY f.failed_at DESC, f.id DESC LIMIT 1`,
        )
        .get(memberId, since);
      return (row as Notifications['lastFailure'] | undefined) ?? null;
    },

    /** Items that are tracked, on the list, or were bought at least once. */
    getItems(): Item[] {
      const lots = Map.groupBy(sql.prepare(`${SELECT_LOTS} WHERE ended_at IS NULL ORDER BY id`).all().map(toLotRow), ({ itemId }) => itemId);
      return sql
        .prepare(`${SELECT_ITEMS} GROUP BY i.id HAVING i.tracked = 1 OR i.wanted = 1 OR count(p.id) > 0 ORDER BY i.id`)
        .all()
        .map((row) => withLots(withBooleans<Item>(row), lots.get(row.id as number) ?? []));
    },
    getItem(id: number): Item {
      const item = withBooleans<Item>(sql.prepare(`${SELECT_ITEMS} WHERE i.id = ? GROUP BY i.id`).get(id)!);
      return withLots(item, getLots(id));
    },
    findItem(id: number): ItemRow | undefined {
      return toItemRow(sql.prepare(`SELECT i.id, i.name, i.version, ${STATE_COLUMNS} FROM items i WHERE i.id = ?`).get(id));
    },
    findItemByKey(nameKey: string): ItemRow | undefined {
      return toItemRow(
        sql.prepare(`SELECT i.id, i.name, i.version, ${STATE_COLUMNS} FROM items i WHERE i.name_key = ?`).get(nameKey),
      );
    },
    /** The item stays hidden until updateItem gives it a state. */
    createItem(name: string, nameKey: string, now: number): ItemRow {
      const { stock, quantity, note } = NEW_ITEM;
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO items (name, name_key, stock, tracked, wanted, quantity, note, updated_at, version)
           VALUES (?, ?, ?, 0, 0, ?, ?, ?, 0)`,
        )
        .run(name, nameKey, stock, quantity, note, now);
      return { id: Number(lastInsertRowid), name, version: 0, state: NEW_ITEM };
    },
    updateItem(id: number, state: ItemState, now: number) {
      sql
        .prepare(
          `UPDATE items SET stock = ?, tracked = ?, wanted = ?, want_id = ?, quantity = ?, note = ?,
             added_by = ?, added_at = ?, updated_at = ?, version = version + 1
           WHERE id = ?`,
        )
        .run(
          state.stock,
          Number(state.tracked),
          Number(state.wanted),
          state.wantId,
          state.quantity,
          state.note,
          state.addedBy,
          state.addedAt,
          now,
          id,
        );
    },

    createPurchase(itemId: number, buyerId: number, bought: BoughtState, now: number): number {
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO purchases (item_id, buyer_id, bought_at, quantity, note, prev_stock, prev_added_by, want_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(itemId, buyerId, now, bought.quantity, bought.note, bought.stock, bought.addedBy, bought.wantId);
      return Number(lastInsertRowid);
    },
    getPurchase(id: number): Purchase {
      return sql.prepare(`${SELECT_PURCHASES} WHERE p.id = ?`).get(id) as Purchase;
    },
    /** The purchase that answered this request, unless it was undone. */
    findPurchaseOf(itemId: number, wantId: string): Purchase | undefined {
      return sql
        .prepare(`${SELECT_PURCHASES} WHERE p.item_id = ? AND p.want_id = ? AND p.voided_at IS NULL`)
        .get(itemId, wantId) as Purchase | undefined;
    },
    getRecentPurchases(since: number, limit: number): Purchase[] {
      return sql
        .prepare(
          `${SELECT_PURCHASES} WHERE p.bought_at >= ? AND p.voided_at IS NULL
           ORDER BY p.bought_at DESC, p.id DESC LIMIT ?`,
        )
        .all(since, limit) as Purchase[];
    },
    findPurchase(id: number): PurchaseRow | undefined {
      const row = sql
        .prepare(
          `SELECT id, item_id AS itemId, bought_at AS boughtAt, voided_at AS voidedAt,
             prev_stock AS stock, want_id AS wantId, quantity, note, prev_added_by AS addedBy
           FROM purchases WHERE id = ?`,
        )
        .get(id);
      if (!row) return undefined;
      const { itemId, boughtAt, voidedAt, stock, wantId, quantity, note, addedBy } = row;
      return { id, itemId, boughtAt, voidedAt, bought: { stock, wantId, quantity, note, addedBy } } as PurchaseRow;
    },
    voidPurchase(id: number, memberId: number, now: number) {
      sql.prepare('UPDATE purchases SET voided_at = ?, voided_by = ? WHERE id = ?').run(now, memberId, id);
    },

    addOperation(op: Operation) {
      sql
        .prepare(
          `INSERT INTO operations (op_id, member_id, type, item_id, item_version_after, undo, result, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          op.opId,
          op.memberId,
          op.type,
          op.itemId,
          op.itemVersionAfter,
          op.undo && JSON.stringify(op.undo),
          JSON.stringify(op.result),
          op.createdAt,
        );
    },
    findOperation(opId: string): Operation | undefined {
      const row = sql
        .prepare(
          `SELECT op_id AS opId, member_id AS memberId, type, item_id AS itemId,
             item_version_after AS itemVersionAfter, undo, result, created_at AS createdAt
           FROM operations WHERE op_id = ?`,
        )
        .get(opId);
      if (!row) return undefined;
      return {
        ...row,
        undo: row.undo === null ? null : JSON.parse(row.undo as string),
        result: JSON.parse(row.result as string),
      } as Operation;
    },
    deleteOperationsBefore(time: number) {
      sql.prepare('DELETE FROM operations WHERE created_at < ?').run(time);
    },

    getLots,
    findLot(id: number): LotRow | undefined {
      const row = sql.prepare(`${SELECT_LOTS} WHERE id = ? AND ended_at IS NULL`).get(id);
      return row && toLotRow(row);
    },
    createLot(itemId: number, lot: LotState, by: { memberId: number; cause: Cause; requestId?: string }, now: number) {
      sql
        .prepare(
          `INSERT INTO lots (item_id, place, amount, unit, expires_on, guessed, added_by, added_at, cause, request_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          itemId,
          lot.place,
          lot.amount,
          lot.unit,
          lot.expiresOn,
          Number(lot.guessed),
          by.memberId,
          now,
          by.cause,
          by.requestId ?? null,
        );
    },
    updateLot(id: number, { place, amount, unit, expiresOn, guessed }: LotState) {
      sql
        .prepare('UPDATE lots SET place = ?, amount = ?, unit = ?, expires_on = ?, guessed = ? WHERE id = ?')
        .run(place, amount, unit, expiresOn, Number(guessed), id);
    },
    endLot(id: number, cause: Cause, now: number) {
      sql.prepare('UPDATE lots SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL').run(now, cause, id);
    },
    endLotsOf(itemId: number, cause: Cause, now: number) {
      sql.prepare('UPDATE lots SET ended_at = ?, ended_by = ? WHERE item_id = ? AND ended_at IS NULL').run(now, cause, itemId);
    },
    /** What this has brought goes, and what it has ended comes back. */
    undoLots(cause: Cause, by: Cause, now: number) {
      sql.prepare('UPDATE lots SET ended_at = ?, ended_by = ? WHERE cause = ? AND ended_at IS NULL').run(now, by, cause);
      sql.prepare('UPDATE lots SET ended_at = NULL, ended_by = NULL WHERE ended_by = ?').run(cause);
    },
    /** The items that this request has recorded something for. */
    getItemsOfRequest(requestId: string): number[] {
      const rows = sql.prepare('SELECT DISTINCT item_id AS id FROM lots WHERE request_id = ? ORDER BY item_id').all(requestId);
      return rows.map(({ id }) => id as number);
    },

    /** The recipes that the home has written itself, the newest first. */
    getRecipes(): Recipe[] {
      const rows = sql.prepare('SELECT id, data FROM recipes WHERE deleted_at IS NULL ORDER BY id DESC').all();
      return rows.map(({ id, data }) => ({ ...JSON.parse(data as string), id: `home-${id}` }) as Recipe);
    },
    createRecipe(recipe: Omit<Recipe, 'id'>, memberId: number, now: number): string {
      const { lastInsertRowid } = sql
        .prepare('INSERT INTO recipes (data, made_by, created_at) VALUES (?, ?, ?)')
        .run(JSON.stringify(recipe), memberId, now);
      return `home-${lastInsertRowid}`;
    },
    /** Tells whether there was one. */
    deleteRecipe(id: number, now: number): boolean {
      return sql.prepare('UPDATE recipes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, id).changes === 1;
    },

    createPlan(plan: Omit<PlanRow, 'id' | 'status'>, tasks: PlanTask[], now: number): number {
      const { requestId, title, serveAt, madeBy, dishes } = plan;
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO plans (request_id, title, serve_at, status, made_by, dishes, created_at)
           VALUES (?, ?, ?, 'open', ?, ?, ?)`,
        )
        .run(requestId, title, serveAt, madeBy, JSON.stringify(dishes), now);
      const add = sql.prepare(
        `INSERT INTO plan_tasks (plan_id, key, kind, starts_at, ends_at, text, dish, part, remind, chill)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const { key, kind, startsAt, endsAt, text, dish, part, remind, chill } of tasks) {
        add.run(lastInsertRowid, key, kind, startsAt, endsAt, text, dish, part, Number(remind), Number(chill));
      }
      return Number(lastInsertRowid);
    },
    findPlan(id: number): PlanRow | undefined {
      const row = sql.prepare(`${SELECT_PLANS} WHERE id = ?`).get(id);
      return row && toPlanRow(row);
    },
    findPlanByRequest(requestId: string): PlanRow | undefined {
      const row = sql.prepare(`${SELECT_PLANS} WHERE request_id = ?`).get(requestId);
      return row && toPlanRow(row);
    },
    /** The next meal first. */
    getOpenPlans(): PlanRow[] {
      return sql.prepare(`${SELECT_PLANS} WHERE status = 'open' ORDER BY serve_at, id`).all().map(toPlanRow);
    },
    /** The latest first. */
    getEndedPlans(limit: number): PlanRow[] {
      return sql.prepare(`${SELECT_PLANS} WHERE status <> 'open' ORDER BY ended_at DESC, id DESC LIMIT ?`).all(limit).map(toPlanRow);
    },
    endPlan(id: number, status: Exclude<PlanStatus, 'open'>, now: number) {
      sql.prepare('UPDATE plans SET status = ?, ended_at = ? WHERE id = ?').run(status, now, id);
    },
    /** In the order of their start. */
    getTasks(planId: number): TaskRow[] {
      const rows = sql
        .prepare(
          `SELECT key, kind, starts_at AS startsAt, ends_at AS endsAt, text, dish, part, remind, chill,
             done_at AS doneAt, done_by AS doneBy
           FROM plan_tasks WHERE plan_id = ? ORDER BY starts_at, ends_at, key`,
        )
        .all(planId);
      return rows.map((row) => ({ ...row, remind: row.remind === 1, chill: row.chill === 1 }) as TaskRow);
    },
    /** Tells whether the plan has such a task. */
    tickTask(planId: number, key: string, done: { at: number; by: number } | null): boolean {
      const { changes } = sql
        .prepare('UPDATE plan_tasks SET done_at = ?, done_by = ? WHERE plan_id = ? AND key = ?')
        .run(done?.at ?? null, done?.by ?? null, planId, key);
      return changes === 1;
    },
    addShopping(planId: number, row: ShoppingRow) {
      sql
        .prepare(
          `INSERT INTO plan_shopping
             (plan_id, key, item_id, want_id, is_new, was_tracked, quantity_before, quantity_after, buy_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          planId,
          row.key,
          row.itemId,
          row.wantId,
          Number(row.isNew),
          Number(row.wasTracked),
          row.quantityBefore,
          row.quantityAfter,
          row.buyBy,
        );
    },
    getShopping(planId: number): ShoppingRow[] {
      const rows = sql
        .prepare(
          `SELECT key, item_id AS itemId, want_id AS wantId, is_new AS isNew, was_tracked AS wasTracked,
             quantity_before AS quantityBefore, quantity_after AS quantityAfter, buy_by AS buyBy
           FROM plan_shopping WHERE plan_id = ? ORDER BY buy_by, key`,
        )
        .all(planId);
      return rows.map((row) => ({ ...row, isNew: row.isNew === 1, wasTracked: row.wasTracked === 1 }) as ShoppingRow);
    },
    /** An open plan that put this request on the list too, the earliest first. */
    findShoppingOf(wantId: string): { planId: number; key: string } | undefined {
      return sql
        .prepare(
          `SELECT s.plan_id AS planId, s.key FROM plan_shopping s JOIN plans p ON p.id = s.plan_id
           WHERE s.want_id = ? AND p.status = 'open' ORDER BY s.plan_id, s.key LIMIT 1`,
        )
        .get(wantId) as { planId: number; key: string } | undefined;
    },
    inheritShopping({ planId, key }: { planId: number; key: string }, wasTracked: boolean) {
      sql
        .prepare('UPDATE plan_shopping SET is_new = 1, was_tracked = ? WHERE plan_id = ? AND key = ?')
        .run(Number(wasTracked), planId, key);
    },
    /** Steps that begin until then and that nobody has been told about or has done. */
    getDueTasks(until: number): { planId: number; madeBy: number; key: string; text: string; dish: string; startsAt: number }[] {
      return sql
        .prepare(
          `SELECT p.id AS planId, p.made_by AS madeBy, t.key, t.text, t.dish, t.starts_at AS startsAt
           FROM plan_tasks t JOIN plans p ON p.id = t.plan_id
           WHERE p.status = 'open' AND t.remind = 1 AND t.reminded_at IS NULL AND t.done_at IS NULL AND t.starts_at <= ?
           ORDER BY t.starts_at, t.key`,
        )
        .all(until) as { planId: number; madeBy: number; key: string; text: string; dish: string; startsAt: number }[];
    },
    /** What plans want bought until then, is still on the list, and nobody has been told about. */
    getDueShopping(until: number): { planId: number; title: string; key: string; itemName: string; buyBy: number }[] {
      return sql
        .prepare(
          `SELECT p.id AS planId, p.title, s.key, i.name AS itemName, s.buy_by AS buyBy
           FROM plan_shopping s JOIN plans p ON p.id = s.plan_id JOIN items i ON i.id = s.item_id
           WHERE p.status = 'open' AND s.reminded_at IS NULL AND s.buy_by <= ? AND i.want_id = s.want_id
           ORDER BY s.buy_by, i.name`,
        )
        .all(until) as { planId: number; title: string; key: string; itemName: string; buyBy: number }[];
    },
    setReminded(table: 'plan_tasks' | 'plan_shopping', planId: number, key: string, now: number) {
      sql.prepare(`UPDATE ${table} SET reminded_at = ? WHERE plan_id = ? AND key = ?`).run(now, planId, key);
    },

    createAccessKey(keyHash: string, memberId: number, name: string, now: number): AccessKey {
      const { lastInsertRowid } = sql
        .prepare('INSERT INTO access_keys (key_hash, member_id, name, created_at) VALUES (?, ?, ?, ?)')
        .run(keyHash, memberId, name, now);
      return { id: Number(lastInsertRowid), name, createdAt: now, lastUsedAt: null };
    },
    getAccessKeys(memberId: number): AccessKey[] {
      return sql
        .prepare(
          `SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM access_keys
           WHERE member_id = ? ORDER BY id`,
        )
        .all(memberId) as AccessKey[];
    },
    findAccessKey(keyHash: string): { id: number; memberId: number; usedAt: number } | undefined {
      return sql
        .prepare(
          `SELECT id, member_id AS memberId, coalesce(last_used_at, created_at) AS usedAt FROM access_keys
           WHERE key_hash = ?`,
        )
        .get(keyHash) as { id: number; memberId: number; usedAt: number } | undefined;
    },
    accessKeyUsed(id: number, now: number) {
      sql.prepare('UPDATE access_keys SET last_used_at = ? WHERE id = ?').run(now, id);
    },
    /** Tells whether the member had such a key. */
    deleteAccessKey(memberId: number, id: number): boolean {
      return sql.prepare('DELETE FROM access_keys WHERE id = ? AND member_id = ?').run(id, memberId).changes === 1;
    },
    deleteAccessKeysOf(memberId: number) {
      sql.prepare('DELETE FROM access_keys WHERE member_id = ?').run(memberId);
    },
  };
}
