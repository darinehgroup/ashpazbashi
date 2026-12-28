import { execFile } from 'node:child_process';
import { copyFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { tempDir } from './server.ts';

const root = join(import.meta.dirname, '../..');

/** A folder with the program in it, as someone who installed it has, and with this .env. */
export function installation(t: TestContext, env: string): string {
  const dir = tempDir(t);
  copyFileSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'server'), join(dir, 'server'));
  writeFileSync(join(dir, '.env'), env);
  return dir;
}

/** Runs the real npm script; only .env may say where the data is. */
export function npmRun(
  cwd: string,
  script: string,
  ...args: string[]
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const { DATA_DIR: _, ...env } = process.env;
  return new Promise((resolve) => {
    execFile('npm', ['run', '--silent', script, '--', ...args], { cwd, env }, (error, stdout, stderr) =>
      resolve({ exitCode: Number(error?.code ?? 0), stdout, stderr }),
    );
  });
}
