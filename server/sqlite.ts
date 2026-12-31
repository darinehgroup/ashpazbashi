import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Append only: PRAGMA user_version is the number of migrations already applied. */
export type Migrations = readonly ((sql: DatabaseSync) => void)[];

/** Opens a database that only this user can read, and brings it to the newest version. */
export function openSqlite(file: string, migrations: Migrations) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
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

  try {
    sql.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
    `);
    // The version is read again inside each transaction: another process may be migrating too.
    while (userVersion(sql) < migrations.length) {
      tx(() => {
        const version = userVersion(sql);
        const migration = migrations[version];
        if (!migration) return;
        migration(sql);
        sql.exec(`PRAGMA user_version = ${version + 1}`);
      });
    }
    if (userVersion(sql) > migrations.length) {
      throw new Error('پایگاه داده با نسخه‌ی تازه‌تری از برنامه ساخته شده است؛ برنامه را به‌روز کنید.');
    }
  } catch (error) {
    sql.close();
    throw error;
  }
  return { sql, tx };
}

export function userVersion(sql: DatabaseSync): number {
  return sql.prepare('PRAGMA user_version').get()!.user_version as number;
}

/**
 * Writes a consistent copy of a database into the target, an empty file, also while a server is using it.
 * It does not migrate: a backup before an update must not change the database under the old server.
 */
export function copySqlite(file: string, target: string) {
  const sql = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    sql.prepare('VACUUM INTO ?').run(target);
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
export function settleSqlite(file: string): 'settled' | 'in use' | 'damaged' {
  const sql = new DatabaseSync(file, { timeout: 1000 });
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
