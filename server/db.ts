import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Channel,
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
  Purchase,
  PushMessage,
  Role,
} from '../core/api.ts';
import { nameKey } from '../core/normalize.ts';
import type { NewsSms } from '../core/smsText.ts';
import { type BoughtState, type ItemState, NEW_ITEM } from '../core/stock.ts';

// All SQL of the server lives in this file. All times are integer UTC milliseconds.

export type CodeKind = 'setup' | 'invite' | 'device' | 'phone';

export type CodeRow = {
  id: number;
  /** Whose device a device code signs in. */
  member_id: number | null;
  expires_at: number | null;
  consumed_at: number | null;
  revoked_at: number | null;
};

export type SessionRow = {
  member_id: number;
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

/** Who gets news on a channel, and the last event they have been told about. */
export type Recipient = Omit<NotificationSettings, 'notifyPush' | 'notifySms'> & { id: number; cursor: number };

type DeliveryRow = {
  id: number;
  memberId: number;
  kind: 'news' | 'test';
  /** The ones that failed. */
  attempts: number;
};

export type PushDelivery = DeliveryRow & { channel: 'push'; payload: PushMessage };
export type SmsDelivery = DeliveryRow & { channel: 'sms'; payload: NewsSms };
export type Delivery = PushDelivery | SmsDelivery;

/** What there is to say on a channel. */
export type Message = Pick<PushDelivery, 'channel' | 'payload'> | Pick<SmsDelivery, 'channel' | 'payload'>;

/** Who waits for this code. The salt makes the hashes of two equal codes differ. */
export type PhoneCodePayload = { phone: string; salt: string };

export type PhoneCodeRow = { id: number; codeHash: string; attempts: number } & PhoneCodePayload;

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

const CURSOR: Record<Channel, string> = { push: 'push_cursor', sms: 'sms_cursor' };

/** When a member m gets news on the channel. */
const CHANNEL_ON: Record<Channel, string> = {
  push: 'm.notify_push = 1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.member_id = m.id)',
  sms: 'm.notify_sms = 1 AND m.phone IS NOT NULL AND m.phone_verified_at IS NOT NULL',
};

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
];

/** Where the database is inside the data folder. */
export function dbFile(dataDir: string): string {
  return join(dataDir, 'sabad.db');
}

/**
 * Writes a consistent copy of the database into the target, an empty file, also while a server is using it.
 * It does not migrate: a backup before an update must not change the database under the old server.
 */
export function copyDb(dataDir: string, target: string) {
  const sql = new DatabaseSync(dbFile(dataDir), { readOnly: true, timeout: 5000 });
  try {
    sql.prepare('VACUUM INTO ?').run(target);
  } finally {
    sql.close();
  }
}

/** Why a file cannot take the place of the database. */
export type BackupProblem = 'damaged' | 'foreign' | 'newer';

/** Checks this copy of a backup and makes it ready to take the place of the database. */
export function prepareBackup(file: string, now: number): BackupProblem | null {
  const sql = new DatabaseSync(file);
  try {
    const rows = sql.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || rows[0]!.integrity_check !== 'ok') return 'damaged';
    const { user_version: version } = sql.prepare('PRAGMA user_version').get() as { user_version: number };
    const hasHome = sql.prepare(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'home'`).get();
    if (!hasHome || version < 1) return 'foreign';
    if (version > migrations.length) return 'newer';
    // A device may already know the next revs, with other content. The seconds since 1970 are ahead of any
    // rev that was reached by counting changes, and of the one an earlier restore has set.
    sql
      .prepare(`UPDATE settings SET value = max(CAST(value AS INTEGER), ?) WHERE key = 'rev'`)
      .run(Math.floor(now / 1000));
    return null;
  } catch {
    return 'damaged';
  } finally {
    sql.close();
  }
}

/** In the lowest byte of an error code; the rest says more precisely what is busy. */
const SQLITE_BUSY = 5;

/**
 * Moves the changes that are still in the -wal file into the database file itself. Says 'in use' when
 * another process has the database open, also one in another container, whose process id means nothing here.
 */
export function settleDb(dataDir: string): 'settled' | 'in use' | 'damaged' {
  const sql = new DatabaseSync(dbFile(dataDir), { timeout: 1000 });
  try {
    // Leaving WAL needs the database for ourselves.
    const mode = sql.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode;
    return mode === 'delete' ? 'settled' : 'in use';
  } catch (error) {
    const code = (error as { errcode?: number }).errcode ?? 0;
    return code % 256 === SQLITE_BUSY ? 'in use' : 'damaged';
  } finally {
    sql.close();
  }
}

export function openDb(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const file = dbFile(dataDir);
  // Create the file ourselves, so it is never readable by others; -wal and -shm copy its mode.
  closeSync(openSync(file, 'a', 0o600));
  chmodSync(file, 0o600);

  const sql = new DatabaseSync(file);

  /** Runs fn, which must be synchronous, in one write transaction. */
  function tx<T>(fn: () => T): T {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      sql.exec('COMMIT');
      return result;
    } catch (error) {
      if (sql.isTransaction) sql.exec('ROLLBACK');
      throw error;
    }
  }

  function userVersion(): number {
    return (sql.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  try {
    sql.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
    `);
    // The version is read again inside each transaction: another process may be migrating too.
    while (userVersion() < migrations.length) {
      tx(() => {
        const version = userVersion();
        const migration = migrations[version];
        if (!migration) return;
        migration(sql);
        sql.exec(`PRAGMA user_version = ${version + 1}`);
      });
    }
    if (userVersion() > migrations.length) {
      throw new Error('پایگاه داده با نسخه‌ی تازه‌تری از برنامه ساخته شده است؛ برنامه را به‌روز کنید.');
    }
  } catch (error) {
    sql.close();
    throw error;
  }

  /** No earlier phone code of the member works any more. The rows stay, because the limits count them, without the number. */
  function endPhoneCodes(memberId: number, now: number) {
    sql
      .prepare(
        `UPDATE codes SET payload = NULL, revoked_at = CASE WHEN consumed_at IS NULL THEN coalesce(revoked_at, ?) END
         WHERE kind = 'phone' AND member_id = ?`,
      )
      .run(now, memberId);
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

    getHome(): Home | undefined {
      return sql.prepare('SELECT name, timezone FROM home').get() as Home | undefined;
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
    findAdmin(): Member | undefined {
      return sql.prepare(`SELECT id, name, role FROM members WHERE role = 'admin' AND removed_at IS NULL`).get() as
        | Member
        | undefined;
    },
    /** Ends the access of a member; the name stays, for the history. */
    removeMember(id: number, now: number) {
      sql
        .prepare(
          `UPDATE members SET removed_at = ?, phone = NULL, phone_verified_at = NULL, notify_push = 0, notify_sms = 0
           WHERE id = ?`,
        )
        .run(now, id);
      sql.prepare('DELETE FROM sessions WHERE member_id = ?').run(id);
      sql.prepare(`DELETE FROM codes WHERE member_id = ? AND consumed_at IS NULL AND kind <> 'phone'`).run(id);
      // These still count for the limit of the whole home, but the number goes.
      endPhoneCodes(id, now);
      sql.prepare('DELETE FROM push_subscriptions WHERE member_id = ?').run(id);
      sql.prepare(`DELETE FROM deliveries WHERE member_id = ? AND status = 'pending'`).run(id);
    },
    /** Also the removed ones. */
    getMembers(): (Member & { removed: boolean })[] {
      const rows = sql.prepare('SELECT id, name, role, removed_at IS NOT NULL AS removed FROM members ORDER BY id').all();
      return rows.map((row) => ({ ...row, removed: row.removed === 1 }) as Member & { removed: boolean });
    },

    createSession(tokenHash: string, memberId: number, now: number, expiresAt: number) {
      sql
        .prepare('INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(tokenHash, memberId, now, expiresAt);
    },
    getSession(tokenHash: string): SessionRow | undefined {
      return sql
        .prepare(
          `SELECT s.member_id, s.expires_at, m.name, m.role, m.removed_at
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
    deleteSessionsOf(memberId: number) {
      sql.prepare('DELETE FROM sessions WHERE member_id = ?').run(memberId);
    },

    /** Returns the id. memberId is whose code it is, createdBy who made it. */
    createCode(
      code: {
        kind: CodeKind;
        codeHash: string;
        memberId?: number;
        createdBy?: number;
        payload?: PhoneCodePayload;
        expiresAt: number | null;
      },
      now: number,
    ): number {
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO codes (kind, code_hash, member_id, created_by, payload, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          code.kind,
          code.codeHash,
          code.memberId ?? null,
          code.createdBy ?? null,
          code.payload ? JSON.stringify(code.payload) : null,
          now,
          code.expiresAt,
        );
      return Number(lastInsertRowid);
    },
    /** A code of a removed member is as good as none. */
    getCode(kind: CodeKind, codeHash: string): CodeRow | undefined {
      return sql
        .prepare(
          `SELECT c.id, c.member_id, c.expires_at, c.consumed_at, c.revoked_at
           FROM codes c LEFT JOIN members m ON m.id = c.member_id
           WHERE c.kind = ? AND c.code_hash = ? AND m.removed_at IS NULL`,
        )
        .get(kind, codeHash) as CodeRow | undefined;
    },
    consumeCode(id: number, now: number) {
      sql.prepare('UPDATE codes SET consumed_at = ? WHERE id = ?').run(now, id);
    },
    deleteCodes(kind: CodeKind) {
      sql.prepare('DELETE FROM codes WHERE kind = ?').run(kind);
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

    /** Every phone code since then, of all members and also the ones that are over, oldest first. */
    getPhoneCodeTimes(since: number): { memberId: number; at: number }[] {
      return sql
        .prepare(
          `SELECT member_id AS memberId, created_at AS at FROM codes
           WHERE kind = 'phone' AND created_at > ? ORDER BY created_at, id`,
        )
        .all(since) as { memberId: number; at: number }[];
    },
    /** The one phone code of the member that still works. */
    getPhoneCode(memberId: number, now: number): PhoneCodeRow | undefined {
      const row = sql
        .prepare(
          `SELECT id, code_hash AS codeHash, attempts, payload FROM codes
           WHERE kind = 'phone' AND member_id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
           ORDER BY id DESC LIMIT 1`,
        )
        .get(memberId, now);
      if (!row) return undefined;
      const { payload, ...rest } = row;
      return { ...rest, ...JSON.parse(payload as string) } as PhoneCodeRow;
    },
    countWrongAttempt(codeId: number) {
      sql.prepare('UPDATE codes SET attempts = attempts + 1 WHERE id = ?').run(codeId);
    },
    endPhoneCodes,

    /** The number of the member, for themselves only. */
    getPhone(memberId: number): { phone: string | null; phoneVerified: boolean } {
      const row = sql.prepare('SELECT phone, phone_verified_at AS verifiedAt FROM members WHERE id = ?').get(memberId)!;
      return { phone: row.phone as string | null, phoneVerified: row.phone !== null && row.verifiedAt !== null };
    },
    /** Only for a number that the member has just verified. */
    setPhone(memberId: number, phone: string, now: number) {
      sql.prepare('UPDATE members SET phone = ?, phone_verified_at = ? WHERE id = ?').run(phone, now, memberId);
    },
    deletePhone(memberId: number) {
      sql
        .prepare('UPDATE members SET phone = NULL, phone_verified_at = NULL, notify_sms = 0 WHERE id = ?')
        .run(memberId);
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
           WHERE (e.item_id IS NOT NULL OR e.type IN ('member_joined', 'member_removed'))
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
          `SELECT notify_push AS notifyPush, notify_sms AS notifySms, quiet_enabled AS quietEnabled,
             quiet_start AS quietStart, quiet_end AS quietEnd
           FROM members WHERE id = ?`,
        )
        .get(memberId)!;
      return {
        ...row,
        notifyPush: row.notifyPush === 1,
        notifySms: row.notifySms === 1,
        quietEnabled: row.quietEnabled === 1,
      } as NotificationSettings;
    },
    setNotificationSettings(memberId: number, settings: NotificationSettings) {
      const { notifyPush, notifySms, quietEnabled, quietStart, quietEnd } = settings;
      sql
        .prepare(
          `UPDATE members SET notify_push = ?, notify_sms = ?, quiet_enabled = ?, quiet_start = ?, quiet_end = ?
           WHERE id = ?`,
        )
        .run(Number(notifyPush), Number(notifySms), Number(quietEnabled), quietStart, quietEnd, memberId);
    },
    /** The active members who have the channel on. */
    getRecipients(channel: Channel): Recipient[] {
      const rows = sql
        .prepare(
          `SELECT m.id, m.quiet_enabled AS quietEnabled, m.quiet_start AS quietStart, m.quiet_end AS quietEnd,
             m.${CURSOR[channel]} AS cursor
           FROM members m WHERE m.removed_at IS NULL AND ${CHANNEL_ON[channel]} ORDER BY m.id`,
        )
        .all();
      return rows.map((row) => ({ ...row, quietEnabled: row.quietEnabled === 1 }) as Recipient);
    },
    /** The member has been told about everything up to this event. */
    setCursor(memberId: number, channel: Channel, eventId: number) {
      sql.prepare(`UPDATE members SET ${CURSOR[channel]} = ? WHERE id = ?`).run(eventId, memberId);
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

    /**
     * Without events it is a test, which the caller sends at once; the scheduler leaves it alone.
     * A capped one is only written down and never sent.
     */
    createDelivery(
      delivery: Message & { memberId: number; events?: { from: number; to: number }; capped?: boolean },
      now: number,
    ): Delivery {
      const { memberId, channel, payload, events, capped = false } = delivery;
      const kind = events ? 'news' : 'test';
      const { lastInsertRowid } = sql
        .prepare(
          `INSERT INTO deliveries
             (member_id, channel, kind, from_event_id, to_event_id, payload, status, next_attempt_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          memberId,
          channel,
          kind,
          events?.from ?? null,
          events?.to ?? null,
          JSON.stringify(payload),
          capped ? 'capped' : 'pending',
          events && !capped ? now : null,
          now,
        );
      return { id: Number(lastInsertRowid), memberId, channel, kind, payload, attempts: 0 } as Delivery;
    },
    getDueDeliveries(now: number): Delivery[] {
      const rows = sql
        .prepare(
          `SELECT id, member_id AS memberId, channel, kind, payload, attempts FROM deliveries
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
    deletePendingNews(memberId: number, channel: Channel) {
      sql
        .prepare(`DELETE FROM deliveries WHERE member_id = ? AND channel = ? AND kind = 'news' AND status = 'pending'`)
        .run(memberId, channel);
    },
    /** When the SMS of the member were made that count for the daily cap: news and tests, sent or on their way. */
    getSmsTimes(memberId: number, since: number): number[] {
      return sql
        .prepare(
          `SELECT created_at AS at FROM deliveries
           WHERE member_id = ? AND channel = 'sms' AND status IN ('pending', 'sent') AND created_at > ?`,
        )
        .all(memberId, since)
        .map(({ at }) => at as number);
    },
    countTests(memberId: number, since: number): number {
      return sql
        .prepare(`SELECT count(*) AS n FROM deliveries WHERE member_id = ? AND kind = 'test' AND created_at > ?`)
        .get(memberId, since)!.n as number;
    },
    /** The latest failure on a channel where nothing got through afterwards. */
    getLastFailure(memberId: number, since: number): Notifications['lastFailure'] {
      const row = sql
        .prepare(
          `SELECT f.channel, f.failed_at AS at, f.last_error AS reason FROM deliveries f
           WHERE f.member_id = ? AND f.status = 'failed' AND f.failed_at >= ? AND NOT EXISTS (
             SELECT 1 FROM deliveries s
             WHERE s.member_id = f.member_id AND s.channel = f.channel AND s.status = 'sent'
               AND (s.sent_at, s.id) > (f.failed_at, f.id)
           )
           ORDER BY f.failed_at DESC, f.id DESC LIMIT 1`,
        )
        .get(memberId, since);
      return (row as Notifications['lastFailure'] | undefined) ?? null;
    },

    /** Items that are tracked, on the list, or were bought at least once. */
    getItems(): Item[] {
      return sql
        .prepare(`${SELECT_ITEMS} GROUP BY i.id HAVING i.tracked = 1 OR i.wanted = 1 OR count(p.id) > 0 ORDER BY i.id`)
        .all()
        .map((row) => withBooleans<Item>(row));
    },
    getItem(id: number): Item {
      return withBooleans<Item>(sql.prepare(`${SELECT_ITEMS} WHERE i.id = ? GROUP BY i.id`).get(id)!);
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
  };
}
