import { resolve } from 'node:path';
import { z } from 'zod';

export type Config = {
  port: number;
  host: string;
  dataDir: string;
  /** Origin the members use, or null when PUBLIC_URL is not set. */
  publicUrl: string | null;
  trustProxy: boolean;
  /** How a push service can reach whoever runs this server: an https or a mailto address. */
  vapidSubject: string;
};

export class ConfigError extends Error {}

const PORT_MESSAGE = 'PORT باید عددی از 1 تا 65535 باشد.';
const PUBLIC_URL_MESSAGE =
  'PUBLIC_URL باید با http:// یا https:// شروع شود و مسیر نداشته باشد؛ مثل https://sabad.example.com';
const VAPID_SUBJECT_MESSAGE =
  'VAPID_SUBJECT باید نشانی https:// یا mailto: باشد؛ مثل mailto:admin@example.com';

const envSchema = z.object({
  PORT: z
    .string()
    .regex(/^\d+$/, PORT_MESSAGE)
    .transform(Number)
    .refine((port) => port >= 1 && port <= 65535, PORT_MESSAGE)
    .default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATA_DIR: z.string().default('./data'),
  PUBLIC_URL: z
    .string()
    .refine(isOrigin, PUBLIC_URL_MESSAGE)
    .transform((url) => new URL(url).origin)
    .nullable()
    .default(null),
  TRUST_PROXY: z.enum(['0', '1'], 'TRUST_PROXY باید 0 یا 1 باشد.').default('0'),
  VAPID_SUBJECT: z.string().trim().refine(isContact, VAPID_SUBJECT_MESSAGE).optional(),
});

function isOrigin(text: string): boolean {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return url.href === `${url.origin}/`;
}

function isContact(text: string): boolean {
  return /^(https:\/\/|mailto:[^\s@]+@)[^\s@]+$/i.test(text) && URL.canParse(text);
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  // An empty value counts as not set.
  const filled = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));
  const result = envSchema.safeParse(filled);
  if (!result.success) {
    const problems = new Set(result.error.issues.map((issue) => `- ${issue.message}`));
    throw new ConfigError(`پیکربندی نادرست است:\n${[...problems].join('\n')}`);
  }
  const { PORT, HOST, DATA_DIR, PUBLIC_URL, TRUST_PROXY, VAPID_SUBJECT } = result.data;
  return {
    port: PORT,
    host: HOST,
    dataDir: resolve(DATA_DIR),
    publicUrl: PUBLIC_URL,
    trustProxy: TRUST_PROXY === '1',
    vapidSubject: VAPID_SUBJECT ?? (PUBLIC_URL?.startsWith('https:') ? PUBLIC_URL : 'mailto:admin@example.com'),
  };
}

/** The configuration of this process; when it is wrong, says so and stops. */
export function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

/** The address printed to the user and used in links. */
export function baseUrl(config: Config): string {
  return config.publicUrl ?? `http://localhost:${config.port}`;
}
