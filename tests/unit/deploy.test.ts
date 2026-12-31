// What a deployment is made of: the files name each other. Only the copy commands of the README are run, without a server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { loadConfig } from '../../server/config.ts';

const root = join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const exists = (file: string) => existsSync(join(root, file));

/** The lines below this path of keys in a YAML file, without the spaces around them and the comments. */
function yaml(text: string, ...path: string[]): string[] {
  let lines = text.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'));
  for (const key of path) {
    const indent = lines[0]!.search(/\S/);
    const start = lines.findIndex((line) => line === `${' '.repeat(indent)}${key}:`);
    assert.notEqual(start, -1, `no ${path.join('.')}`);
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => line.search(/\S/) <= indent);
    lines = end === -1 ? rest : rest.slice(0, end);
  }
  return lines.map((line) => line.trim());
}

const compose = read('docker-compose.yml');
const dockerfile = read('Dockerfile');
const envExample = read('.env.example');

test('.env.example sets only PUBLIC_URL and has no secret', () => {
  assert.deepEqual(Object.keys(parseEnv(envExample)), ['PUBLIC_URL']);
  assert.deepEqual(loadConfig(parseEnv(envExample)).warnings, []);
  // The variables that are commented out: what is personal has no value there either.
  const others = new Map([...envExample.matchAll(/^# ([A-Z_]+)=(.*)$/gm)].map((match) => [match[1]!, match[2]!]));
  for (const name of ['SMSIR_API_KEY', 'SMSIR_TEMPLATE_CODE', 'SMSIR_TEMPLATE_NEWS']) assert.equal(others.get(name), '', name);
  // Every variable of the program is explained, and no other.
  const known = [...read('server/config.ts').matchAll(/^  ([A-Z_]+): /gm)].map((match) => match[1]!);
  assert.ok(known.length > 5);
  assert.deepEqual(['PUBLIC_URL', ...others.keys()].sort(), known.sort());
});

test('docker-compose.yml fixes what .env must not change, and opens no port of the app', () => {
  assert.deepEqual(yaml(compose, 'services', 'app', 'environment').sort(), [
    'DATA_DIR: "/data"',
    'HOST: "0.0.0.0"',
    'PORT: "3000"',
    'TRUST_PROXY: "1"',
  ]);
  const app = yaml(compose, 'services', 'app');
  assert.ok(app.includes('env_file: .env'));
  assert.ok(!app.includes('ports:'));
  assert.deepEqual(yaml(compose, 'services', 'app', 'volumes'), ['- app-data:/data']);
});

test('Caddy gets the address and its Caddyfile, and passes the stream on at once', () => {
  assert.deepEqual(yaml(compose, 'services', 'caddy', 'environment'), ['PUBLIC_URL: ${PUBLIC_URL:?}']);
  assert.deepEqual(yaml(compose, 'services', 'caddy', 'ports'), ['- "80:80"', '- "443:443"']);
  const mounts = yaml(compose, 'services', 'caddy', 'volumes');
  assert.ok(mounts.includes('- ./Caddyfile:/etc/caddy/Caddyfile:ro'));
  // Every named volume is declared, and every other mount is a file of the repository.
  const declared = yaml(compose, 'volumes');
  for (const mount of [...mounts, ...yaml(compose, 'services', 'app', 'volumes')]) {
    const source = mount.slice(2).split(':')[0]!;
    assert.ok(source.startsWith('./') ? exists(source) : declared.includes(`${source}:`), source);
  }
  const block = /handle \/api\/stream \{\s+reverse_proxy (\S+) \{\s+flush_interval -1\s+\}\s+\}/;
  assert.match(read('Caddyfile'), /^\{\$PUBLIC_URL\} \{$/m);
  assert.equal(read('Caddyfile').match(block)?.[1], 'app:3000');
  assert.equal(read('deploy/Caddyfile').match(block)?.[1], '127.0.0.1:3000');
});

test('the Dockerfile copies files that are there, runs as node and leaves the settings to compose', () => {
  const copies = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((match) => match[1]!.split(' '));
  assert.ok(copies.length > 4);
  for (const file of copies) assert.ok(exists(file), file);
  const stages = dockerfile.match(/^FROM .+$/gm)!;
  assert.equal(stages.length, 2);
  for (const stage of stages) assert.match(stage, /^FROM node:26\.\d+\.\d+-slim( AS build)?$/);
  const last = dockerfile.slice(dockerfile.lastIndexOf('FROM '));
  assert.match(last, /^USER node$/m);
  assert.match(last, /^VOLUME \/data$/m);
  assert.match(last, /^HEALTHCHECK [^]+\/api\/health/m);
  assert.doesNotMatch(dockerfile, /^(ENV|ARG) .*\b(HOST|PORT|DATA_DIR|TRUST_PROXY)\b/m);
  const ignored = read('.dockerignore').split('\n');
  for (const name of ['node_modules', 'data', '.env', '.git', 'angel', 'tests']) assert.ok(ignored.includes(name), name);
});

test('the systemd unit runs the program as a user of its own', () => {
  const unit = read('deploy/sabad-khaneh.service').split('\n');
  assert.ok(exists(unit.find((line) => line.startsWith('ExecStart='))!.split(' ').at(-1)!));
  for (const line of ['User=sabad', 'Restart=on-failure', 'NoNewPrivileges=true', 'ProtectSystem=strict']) {
    assert.ok(unit.includes(line), line);
  }
  assert.ok(unit.some((line) => line.startsWith('EnvironmentFile=')));
});

test('README.md names only scripts, files and variables that exist', () => {
  const readme = read('README.md');
  const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const used = [...readme.matchAll(/npm run (?:--silent )?([a-z][\w:-]*)/g)].map((match) => match[1]!);
  for (const script of ['build', 'owner-code', 'backup', 'restore', 'test:e2e']) assert.ok(used.includes(script), script);
  for (const script of used) assert.ok(scripts[script], script);
  for (const [file] of readme.matchAll(/\b(?:deploy|server|core|web|tests)\/[\w./-]+\w/g)) assert.ok(exists(file), file);
  for (const [name] of readme.matchAll(/\b(?:SMS|SMSIR|VAPID|ANTHROPIC|AI)_[A-Z_]+\b|\b(?:PUBLIC_URL|DATA_DIR|TRUST_PROXY)\b/g)) {
    assert.ok(envExample.includes(`${name}=`), name);
  }
  assert.equal(readme.match(/^## /gm)?.length, 14);
});

test('the commands of README.md that copy the backups leave a file that only its owner can read', (t) => {
  const commands = read('README.md').split('\n').filter((line) => /\bssh .+ > /.test(line));
  assert.equal(commands.length, 2);
  for (const command of commands) {
    const dir = mkdtempSync(join(tmpdir(), 'sabad-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // Stands in for the server.
    writeFileSync(join(dir, 'ssh'), '#!/bin/sh\necho backups\n', { mode: 0o755 });
    // The umask of most computers.
    execFileSync('sh', ['-c', `umask 022\n${command}`], {
      cwd: dir,
      env: { PATH: `${dir}${delimiter}${process.env.PATH}` },
    });
    const file = join(dir, 'sabad-backups.tar');
    assert.equal(readFileSync(file, 'utf8'), 'backups\n');
    assert.equal(statSync(file).mode & 0o777, 0o600, command);
  }
});
