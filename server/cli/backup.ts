// npm run backup: a backup right now, also while the server is running. Prints only the path of the file.
import { existsSync } from 'node:fs';
import { backupNow } from '../backup.ts';
import { systemClock } from '../clock.ts';
import { readConfig } from '../config.ts';
import { dbFile } from '../db.ts';

const { dataDir } = readConfig();
if (existsSync(dbFile(dataDir))) {
  try {
    console.log(backupNow(dataDir, systemClock.now()));
  } catch (error) {
    console.error(`پشتیبان گرفته نشد: ${(error as Error).message}`);
    process.exitCode = 1;
  }
} else {
  console.error(`هنوز پایگاه داده‌ای نیست که پشتیبان گرفته شود: ${dbFile(dataDir)}`);
  process.exitCode = 1;
}
