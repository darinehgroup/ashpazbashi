// npm run owner-code: a way back in for the admin who has no signed-in device left.
// It works on the database itself, also while the server is running.
import { existsSync } from 'node:fs';
import { issueDeviceCode } from '../auth.ts';
import { systemClock } from '../clock.ts';
import { readConfig } from '../config.ts';
import { dbFile, openDb } from '../db.ts';

function makeCode(dataDir: string): string | null {
  // Opening would create the folder and an empty database.
  if (!existsSync(dbFile(dataDir))) return null;
  const db = openDb(dataDir);
  try {
    return db.tx(() => {
      const admin = db.findAdmin();
      return admin ? issueDeviceCode({ db, clock: systemClock }, admin.id, admin.id).code : null;
    });
  } finally {
    db.close();
  }
}

const code = makeCode(readConfig().dataDir);
if (code) {
  console.log(`کد ورود مدیر: ${code}`);
  console.log('آشپزباشی را در دستگاه خود باز کنید و این کد را تا ۱۰ دقیقه‌ی دیگر در «کد ورود» بنویسید.');
} else {
  console.error('خانه هنوز راه‌اندازی نشده است؛ سرور را اجرا و پیوند راه‌اندازی را باز کنید');
  process.exitCode = 1;
}
