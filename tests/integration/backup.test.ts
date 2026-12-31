import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import type { State } from '../../core/api.ts';
import { backupNow, dailyBackup, listBackups, RestoreError, restoreBackup } from '../../server/backup.ts';
import { installation, npmRun } from '../helpers/install.ts';
import { DAY, fakeClock, makeLegacy, newPhone, setupHome, START, startTestServer, tempDir, type TestServer } from '../helpers/server.ts';

const SECOND = 1000;
/** A moment in Tehran. */
const at = (time: string) => Date.parse(`${time}+03:30`);
const mode = (path: string) => statSync(path).mode & 0o777;

async function add(server: TestServer, cookie: string, name: string) {
  const response = await server.post('/api/ops', { opId: randomUUID(), type: 'add', name }, { cookie });
  assert.equal(response.status, 200);
}

async function stateOf(server: TestServer, cookie: string): Promise<State> {
  const response = await server.request('/api/state', { cookie });
  assert.equal(response.status, 200);
  return (await response.json()) as State;
}

const names = (state: State) => state.items.map((item) => item.name).sort();

/** Runs a query on a database file that no server uses. */
function query(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all().map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

/** Takes one database out of a backup. */
function unpacked(t: TestContext, backup: string, name = 'homes/1.db'): string {
  const file = join(tempDir(t), 'one.db');
  writeFileSync(file, query(backup, `SELECT content FROM files WHERE name = '${name}'`)[0]!.content as Uint8Array);
  return file;
}

/** The data folder of a server that has stopped, with one item in it. */
async function stoppedHome(t: TestContext) {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  await add(server, cookie, 'شیر');
  await server.close();
  return { dataDir: server.dataDir, cookie, current: join(server.dataDir, 'homes/1.db') };
}

test('npm run backup and npm run restore, with the DATA_DIR of .env', { timeout: 60_000 }, async (t) => {
  const server = await startTestServer(t);
  const { dataDir } = server;
  const dir = installation(t, `DATA_DIR=${dataDir}\n`);
  const current = join(dataDir, 'homes/1.db');
  const cookie = await setupHome(server);
  await add(server, cookie, 'شیر');
  assert.match((await npmRun(dir, 'restore')).stdout, /هنوز پشتیبانی نیست/);

  const backup = await npmRun(dir, 'backup');
  assert.equal(backup.exitCode, 0, backup.stderr);
  const file = backup.stdout.trimEnd();
  assert.match(file, /\/backups\/sabad-\d{8}-\d{6}\.db$/);
  assert.deepEqual(listBackups(dataDir), [file]);
  assert.equal(mode(file), 0o600);
  assert.equal(mode(join(dataDir, 'backups')), 0o700);

  await add(server, cookie, 'نان');
  const before = await stateOf(server, cookie);
  const refused = await npmRun(dir, 'restore', file);
  assert.equal(refused.exitCode, 1);
  assert.equal(refused.stderr, 'اول سرور را خاموش کنید\n');
  await add(server, cookie, 'پنیر');
  assert.deepEqual(readdirSync(dataDir).sort(), ['backups', 'central.db', 'central.db-shm', 'central.db-wal', 'homes']);
  await server.close();

  const list = await npmRun(dir, 'restore');
  assert.equal(list.exitCode, 0);
  assert.ok(list.stdout.split('\n').includes(file));

  const restored = await npmRun(dir, 'restore', file);
  assert.equal(restored.exitCode, 0, restored.stderr);
  const earlier = readdirSync(dataDir).filter((name) => name.startsWith('before-'));
  assert.equal(earlier.length, 1);
  assert.match(earlier[0]!, /^before-restore-\d{8}-\d{6}$/);
  assert.ok(restored.stdout.includes(earlier[0]!));
  assert.deepEqual(readdirSync(dataDir).sort(), ['backups', 'central.db', 'homes', earlier[0]!].sort());
  assert.equal(mode(current), 0o600);
  assert.equal(query(join(dataDir, earlier[0]!, 'homes/1.db'), 'SELECT * FROM items').length, 3);
  // Neither script has made a data folder of its own.
  assert.equal(existsSync(join(dir, 'data')), false);

  const next = await startTestServer(t, { dataDir });
  const after = await stateOf(next, cookie);
  assert.deepEqual(names(after), ['شیر']);
  assert.equal(after.me.name, 'مریم');
  // A device that knows the later state must not take the restored one for old news.
  assert.ok(after.rev > before.rev);
});

test('backup before there is a database says so and creates nothing', async (t) => {
  const dir = installation(t, 'DATA_DIR=./nowhere\n');
  const { exitCode, stdout, stderr } = await npmRun(dir, 'backup');
  assert.equal(exitCode, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /هنوز پایگاه داده‌ای نیست/);
  assert.equal(existsSync(join(dir, 'nowhere')), false);
});

test('a backup from another process is consistent while the server writes', { timeout: 60_000 }, async (t) => {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  const dir = installation(t, `DATA_DIR=${server.dataDir}\n`);
  await add(server, cookie, 'قلم 0');
  let running = true;
  const backup = npmRun(dir, 'backup').finally(() => (running = false));
  let count = 1;
  while (running) await add(server, cookie, `قلم ${count++}`);
  const { exitCode, stdout } = await backup;
  assert.equal(exitCode, 0);

  const file = unpacked(t, stdout.trimEnd());
  assert.deepEqual(query(file, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
  // Whole transactions only: every item has its event and its operation.
  const counts = query(
    file,
    `SELECT (SELECT count(*) FROM items) AS items, (SELECT count(*) FROM events WHERE type = 'item_added') AS events,
       (SELECT count(*) FROM operations) AS operations`,
  )[0]!;
  assert.ok(Number(counts.items) >= 1);
  assert.equal(counts.events, counts.items);
  assert.equal(counts.operations, counts.items);
  assert.equal((await stateOf(server, cookie)).items.length, count);
});

test('only the 14 newest backups stay, and other files are left alone', async (t) => {
  const { dataDir } = await stoppedHome(t);
  const dir = join(dataDir, 'backups');
  const made: string[] = [];
  made.push(await backupNow(dataDir, START));
  writeFileSync(join(dir, 'my-notes.txt'), 'x');
  writeFileSync(join(dir, 'sabad-20200101-000000.db.1.tmp'), 'half a backup of a process that was killed');
  utimesSync(join(dir, 'sabad-20200101-000000.db.1.tmp'), 0, 0);
  for (let i = 1; i < 16; i++) made.push(await backupNow(dataDir, START + i * SECOND));
  assert.deepEqual(listBackups(dataDir), made.slice(2).reverse());
  assert.deepEqual(readdirSync(dir).sort(), ['my-notes.txt', ...made.slice(2).map((file) => basename(file))].sort());
  for (const file of listBackups(dataDir)) assert.equal(mode(file), 0o600);
});

test('a file that is not a sound backup is refused, and the database stays as it is', async (t) => {
  const { dataDir, current } = await stoppedHome(t);
  const files = tempDir(t);
  const good = readFileSync(await backupNow(dataDir, START));
  function make(name: string, content: string | Uint8Array, sql = '') {
    const file = join(files, name);
    writeFileSync(file, content);
    if (!sql) return file;
    const db = new DatabaseSync(file);
    db.exec(sql);
    db.close();
    return file;
  }
  const damaged = Buffer.from(good);
  damaged.fill(0xff, 4096 * 1, 4096 * 6);
  const wrong: [string, RegExp][] = [
    [make('text.db', 'this is not a database\n'.repeat(500)), /سالمی نیست/],
    [make('cut.db', good.subarray(0, good.length / 2)), /سالمی نیست/],
    [make('damaged.db', damaged), /سالمی نیست/],
    [make('empty.db', ''), /پشتیبان آشپزباشی نیست/],
    [make('other.db', '', 'CREATE TABLE a (b)'), /پشتیبان آشپزباشی نیست/],
    [make('newer.db', '', "CREATE TABLE home (id); PRAGMA user_version = 999"), /تازه‌تری/],
    // The names inside become paths.
    [make('evil.db', good, "UPDATE files SET name = '../../evil.db' WHERE name = 'homes/1.db'"), /پشتیبان آشپزباشی نیست/],
    [make('inner.db', good, "UPDATE files SET content = x'00112233445566778899' WHERE name = 'homes/1.db'"), /سالمی نیست/],
    [join(files, 'missing.db'), /پیدا نشد/],
    [files, /پیدا نشد/],
    ['/dev/zero', /پیدا نشد/],
  ];
  const content = readFileSync(current);
  const folder = readdirSync(dataDir);
  for (const [file, message] of wrong) {
    const isRefused = (error: unknown) => error instanceof RestoreError && message.test(error.message);
    assert.throws(() => restoreBackup(dataDir, file, START), isRefused, file);
    assert.deepEqual(readFileSync(current), content, file);
    assert.deepEqual(readdirSync(dataDir), folder, file);
  }

  const { exitCode, stderr } = await npmRun(installation(t, `DATA_DIR=${dataDir}\n`), 'restore', wrong[0]![0]);
  assert.equal(exitCode, 1);
  assert.match(stderr, /سالمی نیست/);
});

test('restore on a new server, without a data folder', async (t) => {
  const { dataDir: old, cookie } = await stoppedHome(t);
  const file = await backupNow(old, START);
  const dataDir = join(tempDir(t), 'data');
  assert.equal(restoreBackup(dataDir, file, START), null);
  assert.equal(mode(dataDir), 0o700);
  assert.equal(mode(join(dataDir, 'central.db')), 0o600);
  assert.equal(mode(join(dataDir, 'homes')), 0o700);
  assert.equal(mode(join(dataDir, 'homes/1.db')), 0o600);
  assert.deepEqual(names(await stateOf(await startTestServer(t, { dataDir }), cookie)), ['شیر']);
});

test('restore keeps what a killed server had not yet moved out of its -wal file', async (t) => {
  const server = await startTestServer(t);
  const cookie = await setupHome(server);
  const file = await backupNow(server.dataDir, START);
  await add(server, cookie, 'شیر');
  // What is on the disk now is what is left when the server is killed now.
  const dataDir = tempDir(t);
  cpSync(server.dataDir, dataDir, { recursive: true, filter: (path) => !path.endsWith('-shm') && !path.includes('backups') });
  const earlier = restoreBackup(dataDir, file, START)!;
  assert.deepEqual(readdirSync(dataDir).sort(), [basename(earlier), 'central.db', 'homes'].sort());
  assert.deepEqual(query(join(earlier, 'homes/1.db'), 'SELECT name FROM items'), [{ name: 'شیر' }]);
  assert.deepEqual(readdirSync(join(dataDir, 'homes')), ['1.db']);
  assert.deepEqual(query(join(dataDir, 'homes/1.db'), 'SELECT name FROM items'), []);
});

test('restore replaces a damaged database, and keeps all of it', async (t) => {
  const { dataDir, current, cookie } = await stoppedHome(t);
  const file = await backupNow(dataDir, START);
  writeFileSync(current, 'damaged '.repeat(1000));
  writeFileSync(`${current}-wal`, 'the last changes');
  const first = restoreBackup(dataDir, file, START)!;
  const kept = join(first, 'homes/1.db');
  assert.match(readFileSync(kept, 'utf8'), /^damaged/);
  assert.equal(readFileSync(`${kept}-wal`, 'utf8'), 'the last changes');
  assert.equal(existsSync(`${current}-wal`), false);
  // Another one in the same second does not overwrite what the first has kept.
  assert.notEqual(restoreBackup(dataDir, file, START), first);
  assert.match(readFileSync(kept, 'utf8'), /^damaged/);
  assert.deepEqual(names(await stateOf(await startTestServer(t, { dataDir }), cookie)), ['شیر']);
});

test('the daily backup is made once a day, from 03:30 in Iran on', async (t) => {
  const { dataDir } = await stoppedHome(t);
  const daily = async (time: string) => (await dailyBackup(dataDir, at(time))) !== null;
  assert.equal(await daily('2026-12-28T00:00:00'), false);
  assert.equal(await daily('2026-12-28T03:29:59'), false);
  assert.equal(await daily('2026-12-28T03:30:00'), true);
  assert.equal(await daily('2026-12-28T04:30:00'), false);
  // In UTC this is still the same day.
  assert.equal(await daily('2026-12-29T03:00:00'), false);
  assert.equal(await daily('2026-12-28T23:59:59'), false);
  assert.equal(await daily('2026-12-29T03:30:00'), true);
  assert.equal(await daily('2026-12-29T23:59:59'), false);
  // A server that was off in the morning catches up later.
  assert.equal(await daily('2026-12-31T18:00:00'), true);
  assert.equal(listBackups(dataDir).length, 3);
});

test('the server makes the backup by itself, and lives on when that fails', { timeout: 30_000 }, async (t) => {
  const clock = fakeClock(at('2026-12-28T03:00:00'));
  const server = await startTestServer(t, { clock, backupCheckMs: 20 });
  const { dataDir } = server;
  const rounds = () => new Promise((resolve) => setTimeout(resolve, 100));
  async function until(isTrue: () => boolean) {
    for (let i = 0; i < 200 && !isTrue(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(isTrue());
  }

  await rounds();
  assert.deepEqual(listBackups(dataDir), []);
  clock.time = at('2026-12-28T12:00:00');
  await setupHome(server);
  await until(() => listBackups(dataDir).length === 1);
  await rounds();
  assert.equal(listBackups(dataDir).length, 1);

  // A file where the folder should be: no backup can be written.
  rmSync(join(dataDir, 'backups'), { recursive: true });
  writeFileSync(join(dataDir, 'backups'), '');
  clock.time += DAY;
  await until(() => server.log().includes('backup failed'));
  const line = server.log().split('\n').find((text) => text.includes('backup failed'))!;
  assert.equal(JSON.parse(line).level, 50);
  assert.equal((await server.request('/api/health')).status, 200);
  rmSync(join(dataDir, 'backups'));
  await until(() => listBackups(dataDir).length === 1);
  await server.close();

  // Also right at the start, not only an hour later.
  clock.time += DAY;
  await startTestServer(t, { clock, dataDir });
  await until(() => listBackups(dataDir).length === 2);
});

test('a backup does not migrate the database, so it is safe between an update and the restart', async (t) => {
  const dataDir = tempDir(t);
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'sabad.db'));
  db.exec(`CREATE TABLE home (id INTEGER PRIMARY KEY); PRAGMA user_version = 1`);
  db.close();
  const file = await backupNow(dataDir, START);
  for (const one of [file, join(dataDir, 'sabad.db')]) {
    assert.deepEqual(query(one, 'PRAGMA user_version'), [{ user_version: 1 }]);
  }
});

test('a backup from before the accounts can still be restored, and its member is still signed in', async (t) => {
  const { dataDir, cookie } = await stoppedHome(t);
  const old = tempDir(t);
  const copy = join(old, 'data');
  cpSync(dataDir, copy, { recursive: true });
  makeLegacy(copy);
  const file = await backupNow(copy, START);
  const now = await stoppedHome(t);
  const earlier = restoreBackup(now.dataDir, file, START)!;
  assert.ok(existsSync(join(earlier, 'central.db')));
  assert.deepEqual(readdirSync(now.dataDir).sort(), [basename(earlier), 'sabad.db'].sort());
  assert.deepEqual(names(await stateOf(await startTestServer(t, { dataDir: now.dataDir }), cookie)), ['شیر']);
});

test('every home is in the backup, also those that nobody has open', async (t) => {
  const server = await startTestServer(t);
  const first = await setupHome(server);
  const second = await setupHome(server, newPhone(), 'علی', 'خانه‌ی علی');
  await add(server, first, 'شیر');
  await add(server, second, 'نان');
  const file = await backupNow(server.dataDir, START);
  assert.deepEqual(query(file, 'SELECT name FROM files ORDER BY name'), [{ name: 'central.db' }, { name: 'homes/1.db' }, { name: 'homes/2.db' }]);
  const dataDir = join(tempDir(t), 'data');
  restoreBackup(dataDir, file, START);
  const next = await startTestServer(t, { dataDir });
  assert.deepEqual(names(await stateOf(next, first)), ['شیر']);
  assert.deepEqual(names(await stateOf(next, second)), ['نان']);
});
