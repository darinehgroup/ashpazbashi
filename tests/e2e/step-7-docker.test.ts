// The exit test of step 7, the points that need Docker: README.md is followed word by word, once with Docker
// Compose and once on a Linux with systemd (a container). Everything has names of its own, so that a home
// that runs on this machine is left alone, and is deleted at the end. Without Docker these are skipped.
// Needs the network. Not tested, by hand only: a real HTTPS certificate for a domain.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  addItem,
  expectList,
  isPortTaken,
  newPage,
  PLAIN_ENV,
  README,
  ROOT,
  SETUP_LINK,
  setUpHome,
  shell,
  succeed,
  until,
} from '../helpers/program.ts';

const NAME = 'sabad-exit-test';
const EXAMPLE = 'sabad-20261228-000000.db';
const hasDocker = spawnSync('docker', ['compose', 'ls'], { env: PLAIN_ENV }).status === 0;
const skip = hasDocker ? false : 'untested: Docker is not running here';

/** Below the project and not in the temporary folder, which the machine of Docker may not see. */
function sharedDir(t: TestContext, stop: (dir: string) => Promise<unknown>): string {
  mkdirSync(join(ROOT, 'test-results'), { recursive: true });
  const dir = mkdtempSync(join(ROOT, 'test-results', 'step-7-'));
  // In this order: Docker Compose needs its files to stop and delete everything.
  t.after(async () => {
    await stop(dir);
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/** The line, which must be in README.md; there, the name of a backup is an example. */
function documented(line: string, file?: string): string {
  assert.ok(README.includes(line), `not in README.md: ${line}`);
  return file ? line.replace(EXAMPLE, file) : line;
}

test('Docker Compose, with a .env that has local values', { skip, timeout: 1_200_000 }, async (t) => {
  if ((await isPortTaken(80)) || (await isPortTaken(443))) return t.skip('untested: port 80 or 443 is taken on this machine');
  const env = { ...PLAIN_ENV, COMPOSE_PROJECT_NAME: NAME };
  const parent = sharedDir(t, (cwd) =>
    shell('cd sabad-khaneh && docker compose down -v --rmi local --remove-orphans', { cwd, env }),
  );
  const dir = join(parent, 'sabad-khaneh');
  await succeed(`git clone --quiet "${ROOT}" "${dir}"`);
  const here = { cwd: dir, env };
  const run = (line: string, file?: string) => succeed(documented(line, file), here);

  await run('cp .env.example .env');
  await run('chmod 600 .env');
  writeFileSync(join(dir, '.env'), 'PUBLIC_URL=http://localhost\nHOST=127.0.0.1\nDATA_DIR=./data\nTRUST_PROXY=0\n');

  const config = JSON.parse(await succeed('docker compose config --format json', here));
  const { HOST, DATA_DIR, TRUST_PROXY } = config.services.app.environment;
  assert.deepEqual({ HOST, DATA_DIR, TRUST_PROXY }, { HOST: '0.0.0.0', DATA_DIR: '/data', TRUST_PROXY: '1' });
  const usual = JSON.parse(await succeed('docker compose config --format json', { cwd: dir }));
  assert.ok(README.includes(`\`${usual.volumes['app-data'].name}\``), 'the name of the volume in README.md');

  const healthy = () =>
    until(
      'http://localhost/api/health through Caddy',
      async () => {
        const response = await fetch('http://localhost/api/health', { signal: AbortSignal.timeout(2000) }).catch(() => null);
        if (!response?.ok) return false;
        assert.match(response.headers.get('via') ?? '', /Caddy/);
        assert.deepEqual(await response.json(), { ok: true });
        return true;
      },
      60_000,
    );
  await run('docker compose up -d');
  await healthy();
  const running = (await succeed('docker compose ps --services --status running', here)).trim().split('\n').sort();
  assert.deepEqual(running, ['app', 'caddy']);

  // The process of the app itself, not one that exec starts.
  const status = await succeed('docker compose exec -T app cat /proc/1/cmdline /proc/1/status', here);
  assert.match(status, /server\/main\.ts/);
  const uids = status.match(/^Uid:\s+(.+)$/m)![1]!.split(/\s+/).map(Number);
  assert.ok(uids.every((uid) => uid > 0), `runs as ${uids}`);

  const setupLink = (await run('docker compose logs app')).match(SETUP_LINK)?.[0];
  assert.ok(setupLink, 'the setup link is in the log');
  const page = await newPage(t);
  await setUpHome(page, setupLink);
  await addItem(page, 'شیر');

  const container = (await succeed('docker compose ps -q app', here)).trim();
  const mounts = JSON.parse(await succeed(`docker inspect --format '{{json .Mounts}}' ${container}`, here));
  assert.deepEqual(
    mounts.map(({ Type, Name, Destination }: Record<string, string>) => [Type, Name, Destination]),
    [['volume', `${NAME}_app-data`, '/data']],
  );
  assert.match(await succeed('docker compose exec -T app ls /data', here), /^sabad\.db$/m);

  await run('docker compose down');
  await run('docker compose up -d');
  await healthy();
  await expectList(page, ['شیر']);

  // The table of section 7. There is no terminal here, which exec has to know.
  const exec = (script: string) => {
    documented(`docker compose exec app npm run ${script}`);
    return succeed(`docker compose exec -T app npm run ${script}`, here);
  };
  assert.match(await exec('owner-code'), /کد ورود مدیر: \S+/);
  const file = (await exec('backup')).match(/\/data\/backups\/sabad-\d{8}-\d{6}\.db/)![0];
  assert.ok((await exec('restore')).includes(file));

  await addItem(page, 'نان');
  await run('docker compose stop app');
  await run(`docker compose run --rm app npm run restore -- /data/backups/${EXAMPLE}`, basename(file));
  await run('docker compose start app');
  await healthy();
  await expectList(page, ['شیر']);

  // The update, and a copy of the backups that goes to a new server.
  await run('git pull');
  await run('docker compose up -d --build');
  await healthy();
  await expectList(page, ['شیر']);
  await succeed(`${documented('docker compose exec -T app tar cf - -C /data backups')} > sabad-backups.tar`, here);
  await succeed('tar xf sabad-backups.tar', here);
  await succeed(`cp backups/${basename(file)} .`, here);
  await succeed('docker compose down -v', here);
  await run('docker compose stop app');
  await run(
    `docker compose run --rm -T app sh -c 'cat > /tmp/copy.db && npm run restore -- /tmp/copy.db' < ${EXAMPLE}`,
    basename(file),
  );
  await run('docker compose up -d');
  await healthy();
  await expectList(page, ['شیر']);
});

test('README.md without Docker: systemd and Caddy', { skip, timeout: 1_200_000 }, async (t) => {
  const machine = `${NAME}-systemd`;
  const bundle = join(sharedDir(t, () => shell(`docker rm -f -v ${machine}`)), 'sabad.bundle');
  await succeed(`git bundle create --quiet "${bundle}" HEAD $(git symbolic-ref -q HEAD)`);
  const image = readFileSync(join(ROOT, 'Dockerfile'), 'utf8').match(/^FROM (\S+)/m)![1]!;
  // What the README takes for granted: systemd, sudo, git, Node.js as /usr/bin/node, and Caddy.
  const prepare =
    'apt-get update -qq && apt-get install -y -qq --no-install-recommends systemd systemd-sysv sudo git caddy curl ca-certificates' +
    ' && ln -s "$(command -v node)" /usr/bin/node && exec /sbin/init';
  await succeed(
    `docker run -d --name ${machine} -e container=docker --tmpfs /run --tmpfs /run/lock --cap-add SYS_ADMIN` +
      ' --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt writable-cgroups=true' +
      ` ${image} sh -c '${prepare}'`,
  );
  const inside = (script: string) => {
    const quoted = `'${script.replaceAll("'", `'\\''`)}'`;
    return shell(`docker exec ${machine} bash -c ${quoted}`);
  };
  const run = async (script: string) => {
    const { exitCode, stdout, stderr } = await inside(`set -e; cd /opt/sabad-khaneh 2>/dev/null || cd /; ${script}`);
    assert.equal(exitCode, 0, `${script}\n${stdout.slice(-3000)}\n${stderr.slice(-3000)}`);
    return stdout;
  };
  await until(
    'systemd is up',
    async () => {
      const state = await shell(`docker inspect --format '{{.State.Running}}' ${machine}`);
      if (state.stdout.trim() !== 'true') assert.fail((await shell(`docker logs --tail 40 ${machine} 2>&1`)).stdout);
      return /running|degraded/.test((await inside('systemctl is-system-running')).stdout);
    },
    400_000,
  );
  await succeed(`docker cp "${bundle}" ${machine}:/srv/sabad.bundle`);

  // Section 4, block by block. An editor needs a person, so its lines are written by the test.
  const section = README.split(/^## /m).find((part) => part.startsWith('۴. '))!;
  const blocks = [...section.matchAll(/```(?:sh)?\n([^]*?)```/g)].map((match) => match[1]!);
  assert.equal(blocks.length, 4);
  const [install, settings, start, caddy] = blocks as [string, string, string, string];
  // Caddy signs a name under .localhost itself and asks nobody for a certificate.
  const own = settings.replace('sabad.example.com', 'sabad.localhost');
  await run(
    install
      .replace('نشانی-این-مخزن', '/srv/sabad.bundle')
      .replace('sudo nano .env', `sed -i '/^PUBLIC_URL=/d' .env\ncat >> .env <<'END'\n${own}END`),
  );
  await run(start);
  let log = '';
  await until('the setup link is in the log', async () => SETUP_LINK.test((log = await run('sudo journalctl -u sabad-khaneh'))));
  assert.match(log.match(SETUP_LINK)![0], /^https:\/\/sabad\.localhost\//);
  await run(
    caddy.replace('sudo nano /etc/caddy/Caddyfile', "sed -i 's/sabad.example.com/sabad.localhost/' /etc/caddy/Caddyfile"),
  );
  const healthy = () =>
    until('the app through Caddy', async () => /^{"ok":true}$/.test((await inside('curl -sk https://sabad.localhost/api/health')).stdout), 30_000);
  await healthy();
  assert.equal((await run('stat -c %U /proc/$(systemctl show -P MainPID sabad-khaneh)')).trim(), 'sabad');

  const code = log.match(SETUP_LINK)![0].split('/').at(-1)!;
  const post = (path: string, body: object) =>
    run(
      `curl -skf -b /tmp/jar -c /tmp/jar -H 'Origin: https://sabad.localhost' -H 'Content-Type: application/json' ` +
        `-d '${JSON.stringify(body)}' https://sabad.localhost${path}`,
    );
  const items = async () =>
    (JSON.parse(await run('curl -skf -b /tmp/jar https://sabad.localhost/api/state')) as { items: { name: string }[] }).items.map(
      ({ name }) => name,
    );
  await post('/api/setup', { code, homeName: 'خانه‌ی ما', memberName: 'مریم' });
  await post('/api/ops', { opId: crypto.randomUUID(), type: 'add', name: 'شیر' });

  // The other column of the table in section 7, the restore and the update.
  assert.match(await run(documented('sudo -H -u sabad npm run owner-code')), /کد ورود مدیر: \S+/);
  const file = (await run(documented('sudo -H -u sabad npm run backup'))).match(/\/var\/lib\/sabad-khaneh\/backups\/(\S+\.db)/)!;
  assert.ok((await run(documented('sudo -H -u sabad npm run restore'))).includes(file[0]));
  await post('/api/ops', { opId: crypto.randomUUID(), type: 'add', name: 'نان' });
  assert.equal((await items()).length, 2);
  await run(documented('sudo systemctl stop sabad-khaneh'));
  await run(documented(`sudo -H -u sabad npm run restore -- /var/lib/sabad-khaneh/backups/${EXAMPLE}`, file[1]));
  await run(documented('sudo systemctl start sabad-khaneh'));
  await healthy();
  assert.deepEqual(await items(), ['شیر']);
  for (const line of ['sudo git pull', 'sudo npm ci', 'sudo npm run build', 'sudo systemctl restart sabad-khaneh']) {
    await run(documented(line));
  }
  await healthy();
  assert.deepEqual(await items(), ['شیر']);
  assert.match(await run('tar cf - -C /var/lib/sabad-khaneh backups | tar tf -'), /backups\/sabad-/);
});
