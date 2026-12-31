import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { localDay, localTime } from '../core/quiet.ts';
import { CENTRAL_VERSION, OWNER_TIMEZONE } from './central.ts';
import { HOME_VERSION } from './db.ts';
import { centralFile, legacyFile } from './homes.ts';
import { isServerRunning } from './pid.ts';
import { copySqlite, settleSqlite, userVersion } from './sqlite.ts';

// A backup is one file: a small SQLite database that holds a copy of each database of the server.

const KEEP = 14;
/** The local time from which the backup of the day is due. */
const DUE_AT = '03:30';
const HOUR = 60 * 60 * 1000;
const NAME = /^sabad-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.db$/;
/** The names inside a backup, which are also the paths below the data folder. */
const INSIDE = /^(central|homes\/\d{1,15})\.db$/;

/** Why a file cannot take the place of the databases. */
type BackupProblem = 'damaged' | 'foreign' | 'newer';

const PROBLEMS: Record<BackupProblem, string> = {
  damaged: 'این فایل پایگاه داده‌ی سالمی نیست',
  foreign: 'این فایل پشتیبان آشپزباشی نیست',
  newer: 'این پشتیبان با نسخه‌ی تازه‌تری از برنامه ساخته شده است؛ اول برنامه را به‌روز کنید',
};

const RUNNING = 'اول سرور را خاموش کنید';

/** Says in Persian why nothing was restored. */
export class RestoreError extends Error {}

/** In UTC, like '20261228-233000'. */
function stamp(time: number): string {
  return new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
}

/** The full paths, the newest first. */
export function listBackups(dataDir: string): string[] {
  const dir = join(dataDir, 'backups');
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter((name) => NAME.test(name));
  return names.sort().reverse().map((name) => join(dir, name));
}

/** Whether there is anything to back up. */
export function hasData(dataDir: string): boolean {
  return existsSync(centralFile(dataDir)) || existsSync(legacyFile(dataDir));
}

/** The databases of the server, by their names in a backup. */
function databases(dataDir: string): { name: string; file: string }[] {
  const dir = join(dataDir, 'homes');
  const homes = existsSync(dir) ? readdirSync(dir).map((name) => `homes/${name}`) : [];
  return ['central.db', ...homes].filter((name) => INSIDE.test(name)).map((name) => ({ name, file: join(dataDir, name) }));
}

/** Makes a backup, also while a server is running, and deletes the oldest ones. Returns the path of the new file. */
export async function backupNow(dataDir: string, now: number): Promise<string> {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, `sabad-${stamp(now)}.db`);
  // Under another name until it is whole, so that half a backup never counts as one.
  const unfinished = `${file}.${process.pid}.tmp`;
  const copy = `${unfinished}.copy.tmp`;
  try {
    // Created by ourselves, so that it is never readable by others.
    writeFileSync(unfinished, '', { mode: 0o600, flag: 'wx' });
    // A server from before the accounts, which is about to be updated: its only database is the backup, as it was then.
    if (!existsSync(centralFile(dataDir))) copySqlite(legacyFile(dataDir), unfinished);
    else {
      const sql = new DatabaseSync(unfinished);
      try {
        sql.exec('CREATE TABLE files (name TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT');
        const add = sql.prepare('INSERT INTO files (name, content) VALUES (?, ?)');
        // The accounts first: a home that is made meanwhile is then only left over, and none is missing.
        for (const { name, file } of databases(dataDir)) {
          // Deleted a moment ago.
          if (!existsSync(file)) continue;
          writeFileSync(copy, '', { mode: 0o600 });
          copySqlite(file, copy);
          add.run(name, readFileSync(copy));
          rmSync(copy, { force: true });
          // The server goes on answering in between.
          await nextTurn();
        }
      } finally {
        sql.close();
      }
    }
    flush(unfinished);
    renameSync(unfinished, file);
  } finally {
    for (const left of [unfinished, `${unfinished}-journal`, copy]) rmSync(left, { force: true });
  }
  for (const old of listBackups(dataDir).slice(KEEP)) rmSync(old, { force: true });
  deleteUnfinished(dir);
  return file;
}

/** What a process that was killed has left behind. */
function deleteUnfinished(dir: string) {
  for (const name of readdirSync(dir).filter((name) => name.endsWith('.tmp'))) {
    const file = join(dir, name);
    const changedAt = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    // A recent one may be the work of another process.
    if (changedAt !== undefined && changedAt < Date.now() - HOUR) rmSync(file, { force: true });
  }
}

/** SQLite does not wait until the copy is on the disk. */
function flush(file: string) {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Makes the backup of this day when it is due and there is none yet. */
export async function dailyBackup(dataDir: string, now: number): Promise<string | null> {
  if (localTime(now, OWNER_TIMEZONE) < DUE_AT) return null;
  // Without a home there is nothing to save yet.
  if (databases(dataDir).length < 2) return null;
  const last = lastBackupAt(dataDir);
  if (last !== null && localDay(last, OWNER_TIMEZONE) === localDay(now, OWNER_TIMEZONE)) return null;
  return backupNow(dataDir, now);
}

export function lastBackupAt(dataDir: string): number | null {
  const [newest] = listBackups(dataDir);
  return newest === undefined ? null : madeAt(newest);
}

function madeAt(file: string): number {
  const [year, month, day, hour, minute, second] = file.slice(file.lastIndexOf('sabad-')).match(NAME)!.slice(1).map(Number);
  return Date.UTC(year!, month! - 1, day, hour, minute, second);
}

/**
 * Puts a backup in the place of the databases. Returns the folder where the earlier ones are now, or null when
 * there were none. On a RestoreError nothing has changed.
 */
export function restoreBackup(dataDir: string, source: string, now: number): string | null {
  if (isServerRunning(dataDir)) throw new RestoreError(RUNNING);
  if (!statSync(source, { throwIfNoEntry: false })?.isFile()) throw new RestoreError(`این فایل پیدا نشد: ${source}`);

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  // What is checked is the copy, so that nothing can change between the check and the use.
  const work = join(dataDir, `restore-${process.pid}.tmp`);
  try {
    mkdirSync(work, { mode: 0o700 });
    const problem = unpack(source, work, now);
    if (problem) throw new RestoreError(`${PROBLEMS[problem]}: ${source}`);
    const earlier = setAside(dataDir, now);
    for (const name of ['homes', 'central.db', 'sabad.db']) {
      if (existsSync(join(work, name))) renameSync(join(work, name), join(dataDir, name));
    }
    return earlier;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Takes a backup apart into a folder that looks like the data folder, and says what is wrong with it. */
function unpack(source: string, work: string, now: number): BackupProblem | null {
  const whole = join(work, 'sabad.db');
  copyFileSync(source, whole);
  chmodSync(whole, 0o600);
  let names: string[];
  try {
    const sql = new DatabaseSync(whole);
    try {
      if (!isSound(sql)) return 'damaged';
      // One home from before the accounts; the server makes it the first one when it starts.
      if (!hasTable(sql, 'files')) return prepareHome(sql, now);
      names = sql.prepare('SELECT name FROM files').all().map(({ name }) => String(name));
      // The name becomes a path.
      if (!names.includes('central.db') || !names.every((name) => INSIDE.test(name))) return 'foreign';
      mkdirSync(join(work, 'homes'), { mode: 0o700 });
      const get = sql.prepare('SELECT content FROM files WHERE name = ?');
      for (const name of names) writeFileSync(join(work, name), get.get(name)!.content as Uint8Array, { mode: 0o600 });
    } finally {
      sql.close();
    }
    for (const name of names) {
      const sql = new DatabaseSync(join(work, name));
      try {
        if (!isSound(sql)) return 'damaged';
        const problem = name === 'central.db' ? checkVersion(sql, 'accounts', CENTRAL_VERSION) : prepareHome(sql, now);
        if (problem) return problem;
      } finally {
        sql.close();
      }
      flush(join(work, name));
    }
  } catch {
    return 'damaged';
  }
  rmSync(whole);
  return null;
}

function isSound(sql: DatabaseSync): boolean {
  const rows = sql.prepare('PRAGMA integrity_check').all();
  return rows.length === 1 && rows[0]!.integrity_check === 'ok';
}

function hasTable(sql: DatabaseSync, name: string): boolean {
  return sql.prepare(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?`).get(name) !== undefined;
}

function checkVersion(sql: DatabaseSync, table: string, newest: number): BackupProblem | null {
  const version = userVersion(sql);
  if (!hasTable(sql, table) || version < 1) return 'foreign';
  return version > newest ? 'newer' : null;
}

function prepareHome(sql: DatabaseSync, now: number): BackupProblem | null {
  const problem = checkVersion(sql, 'home', HOME_VERSION);
  if (problem) return problem;
  // A device may already know the next revs, with other content. The seconds since 1970 are ahead of any
  // rev that was reached by counting changes, and of the one an earlier restore has set.
  sql.prepare(`UPDATE settings SET value = max(CAST(value AS INTEGER), ?) WHERE key = 'rev'`).run(Math.floor(now / 1000));
  return null;
}

/** Moves the databases into a folder of their own, which it returns; null when there are none. */
function setAside(dataDir: string, now: number): string | null {
  const found = [...databases(dataDir), { name: 'sabad.db', file: legacyFile(dataDir) }].filter(({ file }) => existsSync(file));
  if (found.length === 0) return null;
  // All are asked before the first one moves.
  if (found.some(({ file }) => isInUse(file))) throw new RestoreError(RUNNING);
  const earlier = freeName(dataDir, now);
  mkdirSync(join(earlier, 'homes'), { recursive: true, mode: 0o700 });
  for (const { name, file } of found) {
    // SQLite deletes the last changes when it opens a damaged database; they may still help to rescue it.
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(file + suffix)) renameSync(file + suffix, join(earlier, name + suffix));
    }
  }
  rmSync(join(dataDir, 'homes'), { recursive: true, force: true });
  return earlier;
}

function isInUse(file: string): boolean {
  if (existsSync(`${file}-wal`)) {
    const kept = `${file}-wal.kept`;
    copyFileSync(`${file}-wal`, kept);
    const status = settleSqlite(file);
    if (status === 'damaged') renameSync(kept, `${file}-wal`);
    else rmSync(kept, { force: true });
    return status === 'in use';
  }
  return settleSqlite(file) === 'in use';
}

/** Two restores within a second must not overwrite what the first one has kept. */
function freeName(dataDir: string, now: number): string {
  const name = join(dataDir, `before-restore-${stamp(now)}`);
  return existsSync(name) ? freeName(dataDir, now + 1000) : name;
}
