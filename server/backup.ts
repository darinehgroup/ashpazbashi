import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { localDay, localTime } from '../core/quiet.ts';
import { type BackupProblem, copyDb, dbFile, prepareBackup, settleDb } from './db.ts';
import { isServerRunning } from './pid.ts';

const KEEP = 14;
/** The local time from which the backup of the day is due. */
const DUE_AT = '03:30';
const HOUR = 60 * 60 * 1000;
const NAME = /^sabad-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.db$/;

const PROBLEMS: Record<BackupProblem, string> = {
  damaged: 'این فایل پایگاه داده‌ی سالمی نیست',
  foreign: 'این فایل پشتیبان سبد خانه نیست',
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

/** Makes a backup, also while a server is running, and deletes the oldest ones. Returns the path of the new file. */
export function backupNow(dataDir: string, now: number): string {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, `sabad-${stamp(now)}.db`);
  // Under another name until it is whole, so that half a backup never counts as one.
  const unfinished = `${file}.${process.pid}.tmp`;
  try {
    // Created by ourselves, so that it is never readable by others.
    writeFileSync(unfinished, '', { mode: 0o600, flag: 'wx' });
    copyDb(dataDir, unfinished);
    flush(unfinished);
    renameSync(unfinished, file);
  } finally {
    rmSync(unfinished, { force: true });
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

/** Makes the backup of this local day when it is due and there is none yet. */
export function dailyBackup(dataDir: string, timezone: string, now: number): string | null {
  if (localTime(now, timezone) < DUE_AT) return null;
  const today = localDay(now, timezone);
  if (listBackups(dataDir).some((file) => localDay(madeAt(file), timezone) === today)) return null;
  return backupNow(dataDir, now);
}

function madeAt(file: string): number {
  const [year, month, day, hour, minute, second] = file.slice(file.lastIndexOf('sabad-')).match(NAME)!.slice(1).map(Number);
  return Date.UTC(year!, month! - 1, day, hour, minute, second);
}

/**
 * Puts a backup in the place of the database. Returns where the earlier database is now, or null when
 * there was none. On a RestoreError nothing has changed.
 */
export function restoreBackup(dataDir: string, source: string, now: number): string | null {
  if (isServerRunning(dataDir)) throw new RestoreError(RUNNING);
  if (!statSync(source, { throwIfNoEntry: false })?.isFile()) throw new RestoreError(`این فایل پیدا نشد: ${source}`);

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const current = dbFile(dataDir);
  // What is checked is the copy, so that nothing can change between the check and the use.
  const copy = join(dataDir, `restore-${process.pid}.tmp`);
  try {
    copyFileSync(source, copy);
    chmodSync(copy, 0o600);
    const problem = prepareBackup(copy, now);
    if (problem) throw new RestoreError(`${PROBLEMS[problem]}: ${source}`);
    flush(copy);

    const earlier = existsSync(current) ? setAside(dataDir, now) : null;
    // Also when the database itself was missing: its last changes must not end up in the restored one.
    for (const suffix of ['-wal', '-shm']) rmSync(current + suffix, { force: true });
    renameSync(copy, current);
    return earlier;
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(copy + suffix, { force: true });
  }
}

/** Gives the database another name, which it returns. */
function setAside(dataDir: string, now: number): string {
  const current = dbFile(dataDir);
  const earlier = freeName(current, now);
  // SQLite deletes the last changes when it opens a damaged database; they may still help to rescue it.
  if (existsSync(`${current}-wal`)) copyFileSync(`${current}-wal`, `${earlier}-wal`);
  const status = settleDb(dataDir);
  if (status !== 'damaged') rmSync(`${earlier}-wal`, { force: true });
  if (status === 'in use') throw new RestoreError(RUNNING);
  renameSync(current, earlier);
  return earlier;
}

/** Two restores within a second must not overwrite what the first one has kept. */
function freeName(current: string, now: number): string {
  const name = `${current}.before-restore-${stamp(now)}`;
  return existsSync(name) ? freeName(current, now + 1000) : name;
}
