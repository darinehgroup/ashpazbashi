// npm run restore -- FILE: puts a backup in the place of the database, while the server is off.
// Without a file it lists the backups.
import { resolve } from 'node:path';
import { listBackups, restoreBackup } from '../backup.ts';
import { systemClock } from '../clock.ts';
import { readConfig } from '../config.ts';

const { dataDir } = readConfig();
const file = process.argv[2];
if (file) restore(resolve(file));
else list();

function restore(source: string) {
  try {
    const earlier = restoreBackup(dataDir, source, systemClock.now());
    console.log(`بازیابی شد: ${source}`);
    if (earlier) console.log(`پایگاه داده‌ی قبلی اینجا ماند: ${earlier}`);
    console.log('حالا سرور را روشن کنید.');
  } catch (error) {
    // The text of a RestoreError is Persian; anything else, such as a full disk, is told as it is.
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}

function list() {
  const backups = listBackups(dataDir);
  if (backups.length === 0) return console.log('هنوز پشتیبانی نیست.');
  console.log('پشتیبان‌های موجود، تازه‌ترین اول (ساعت‌ها UTC هستند):');
  for (const backup of backups) console.log(backup);
  console.log('برای بازیابی، سرور را خاموش کنید و بنویسید: npm run restore -- مسیر فایل');
}
