import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// DATA_DIR/server.pid tells npm run restore that a server is using the database.

const pidFile = (dataDir: string) => join(dataDir, 'server.pid');

export function writePid(dataDir: string) {
  writeFileSync(pidFile(dataDir), `${process.pid}\n`, { mode: 0o600 });
}

export function removePid(dataDir: string) {
  rmSync(pidFile(dataDir), { force: true });
}

export function isServerRunning(dataDir: string): boolean {
  const pid = Number(readText(pidFile(dataDir)));
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    // EPERM: it lives, as another user.
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  // A server that was killed leaves its file behind, and its number may since belong to another program;
  // in a container it is always 1. Only Linux has this file; elsewhere the number has to be enough.
  const command = readText(`/proc/${pid}/cmdline`);
  return !command || command.includes('main.ts');
}

/** Empty when it cannot be read. */
function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
