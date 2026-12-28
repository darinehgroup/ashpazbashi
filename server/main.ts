import { buildApp } from './app.ts';
import { baseUrl, readConfig } from './config.ts';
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
  onSetupLink: (link) => (setupLink = link),
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.port, host: config.host });
console.log(`سبد خانه روی ${baseUrl(config)} آماده است`);
if (setupLink) console.log(`پیوند راه‌اندازی (یک‌بارمصرف): ${setupLink}`);
