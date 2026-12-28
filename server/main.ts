import { buildApp } from './app.ts';
import { baseUrl, ConfigError, loadConfig } from './config.ts';

function readConfig() {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const config = readConfig();
let setupLink: string | undefined;
const app = buildApp({ config, onSetupLink: (link) => (setupLink = link) });

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.port, host: config.host });
console.log(`سبد خانه روی ${baseUrl(config)} آماده است`);
if (setupLink) console.log(`پیوند راه‌اندازی (یک‌بارمصرف): ${setupLink}`);
