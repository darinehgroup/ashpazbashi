import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Home, Member, Role } from '../core/api.ts';

// All SQL of the server lives in this file. All times are integer UTC milliseconds.

export type CodeKind = 'setup' | 'invite' | 'device' | 'phone';

export type CodeRow = {
  id: number;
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

export type Db = ReturnType<typeof openDb>;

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
];

export function openDb(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const file = join(dataDir, 'sabad.db');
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

  return {
    tx,
    close: () => sql.close(),

    /** Call once in every transaction that changes what the members see. */
    bumpRev() {
      sql.prepare(`UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev'`).run();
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

    createCode(kind: CodeKind, codeHash: string, now: number, expiresAt: number | null) {
      sql
        .prepare('INSERT INTO codes (kind, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(kind, codeHash, now, expiresAt);
    },
    getCode(kind: CodeKind, codeHash: string): CodeRow | undefined {
      return sql
        .prepare(
          `SELECT id, expires_at, consumed_at, revoked_at
           FROM codes WHERE kind = ? AND code_hash = ?`,
        )
        .get(kind, codeHash) as CodeRow | undefined;
    },
    consumeCode(id: number, now: number) {
      sql.prepare('UPDATE codes SET consumed_at = ? WHERE id = ?').run(now, id);
    },
    deleteCodes(kind: CodeKind) {
      sql.prepare('DELETE FROM codes WHERE kind = ?').run(kind);
    },

    addEvent(event: { memberId: number; type: string; itemId?: number; detail: object }, now: number) {
      sql
        .prepare('INSERT INTO events (member_id, type, item_id, detail, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(event.memberId, event.type, event.itemId ?? null, JSON.stringify(event.detail), now);
    },
  };
}
