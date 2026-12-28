import { buildApp } from './app.ts';
import { baseUrl, readConfig } from './config.ts';
import { createWebPushSender } from './senders/webpush.ts';

const config = readConfig();
let setupLink: string | undefined;
const app = buildApp({
  config,
  senders: (vapidKeys) => ({ push: createWebPushSender(config.vapidSubject, vapidKeys) }),
  onSetupLink: (link) => (setupLink = link),
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.port, host: config.host });
console.log(`سبد خانه روی ${baseUrl(config)} آماده است`);
if (setupLink) console.log(`پیوند راه‌اندازی (یک‌بارمصرف): ${setupLink}`);
