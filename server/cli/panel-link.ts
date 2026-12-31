// npm run panel-link: a new link with which the owner chooses the password of the panel, also when it was forgotten.
// It works on the database itself, also while the server is running.
import { existsSync } from 'node:fs';
import { makePanelLink } from '../app.ts';
import { openCentral } from '../central.ts';
import { systemClock } from '../clock.ts';
import { baseUrl, readConfig } from '../config.ts';
import { centralFile } from '../homes.ts';

const config = readConfig();
const file = centralFile(config.dataDir);
// Opening would create the folder and an empty database.
if (existsSync(file)) {
  const central = openCentral(file);
  try {
    console.log(`پیوند گذاشتن رمز پنل مدیریت (یک‌بارمصرف): ${makePanelLink(central, baseUrl(config), systemClock.now())}`);
  } finally {
    central.close();
  }
} else {
  console.error('سرور هنوز یک بار هم اجرا نشده است؛ اول npm start را بزنید.');
  process.exitCode = 1;
}
