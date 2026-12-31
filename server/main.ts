import { createClaude } from './ai/claude.ts';
import { buildApp } from './app.ts';
import { baseUrl, readConfig } from './config.ts';
import { removePid, writePid } from './pid.ts';
import { createSmsIrSender } from './senders/smsir.ts';
import { createWebPushSender } from './senders/webpush.ts';

const config = readConfig();
for (const warning of config.warnings) console.error(`هشدار: ${warning}`);
const { account } = config.sms;
let setupLink: string | undefined;
const app = buildApp({
  config,
  senders: (vapidKeys) => ({
    push: createWebPushSender(config.vapidSubject, vapidKeys),
    sms: account ? createSmsIrSender(account) : undefined,
  }),
  ai: config.ai.account ? createClaude(config.ai.account) : undefined,
  onSetupLink: (link) => (setupLink = link),
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await app.close();
    removePid(config.dataDir);
  });
}

try {
  await app.listen({ port: config.port, host: config.host });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
  console.error(`درگاه ${config.port} دست برنامه‌ی دیگری است. با PORT درگاه دیگری بدهید؛ مثل: PORT=3100 npm start`);
  await app.close();
  process.exit(1);
}
// Not earlier: a start that fails because the port is taken must not claim the place of the running server.
writePid(config.dataDir);
console.log(`سبد خانه روی ${baseUrl(config)} آماده است`);
if (setupLink) console.log(`پیوند راه‌اندازی (یک‌بارمصرف): ${setupLink}`);
