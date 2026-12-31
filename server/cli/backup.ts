// npm run backup: a backup right now, also while the server is running. Prints only the path of the file.
import { backupNow, hasData } from '../backup.ts';
import { systemClock } from '../clock.ts';
import { readConfig } from '../config.ts';

const { dataDir } = readConfig();
if (hasData(dataDir)) {
  try {
    console.log(await backupNow(dataDir, systemClock.now()));
  } catch (error) {
    console.error(`پشتیبان گرفته نشد: ${(error as Error).message}`);
    process.exitCode = 1;
  }
} else {
  console.error(`هنوز پایگاه داده‌ای نیست که پشتیبان گرفته شود: ${dataDir}`);
  process.exitCode = 1;
}
