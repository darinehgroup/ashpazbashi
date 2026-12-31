import { resolve } from 'node:path';
import { z } from 'zod';
import { USUAL_AI } from './ai/service.ts';

export type Config = {
  port: number;
  host: string;
  dataDir: string;
  /** Origin the members use, or null when PUBLIC_URL is not set. */
  publicUrl: string | null;
  trustProxy: boolean;
  /** How a push service can reach whoever runs this server: an https or a mailto address. */
  vapidSubject: string;
  /** Where the app and the programs with a key find the server, when that is another address than publicUrl. */
  apiUrl: string | null;
  /** The pages of our own app, which come from the phone and not from this server. */
  appOrigins: string[];
  /** Cafe Bazaar; another address only for tests. */
  bazaarUrl: string;
  /** Null when the AI is not set up here; the panel can do that too. */
  ai: AiAccount | null;
  /** What the owner should know when the server starts; it runs all the same. */
  warnings: string[];
};

/** The service of the AI. Photos may have a model of their own; a model at home may need no key. */
export type AiAccount = { baseUrl: string; apiKey: string | null; model: string; visionModel: string };

export class ConfigError extends Error {}

const PORT_MESSAGE = 'PORT باید عددی از 1 تا 65535 باشد.';
const PUBLIC_URL_MESSAGE =
  'PUBLIC_URL باید با http:// یا https:// شروع شود و مسیر نداشته باشد؛ مثل https://sabad.example.com';
const VAPID_SUBJECT_MESSAGE =
  'VAPID_SUBJECT باید نشانی https:// یا mailto: باشد؛ مثل mailto:admin@example.com';

const API_URL_MESSAGE = 'API_URL باید با http:// یا https:// شروع شود و مسیر نداشته باشد؛ مثل https://api.sabad.example.com';
const APP_ORIGINS_MESSAGE = 'APP_ORIGINS باید یک یا چند نشانی بدون مسیر باشد که با ویرگول جدا شده‌اند؛ مثل https://localhost';
const BAZAAR_URL_MESSAGE = 'BAZAAR_URL باید با https:// شروع شود؛ http:// فقط برای همین دستگاه پذیرفته است.';

const AI_BASE_URL_MESSAGE =
  'AI_BASE_URL باید نشانی یک سرویس سازگار با OpenAI باشد که با https:// یا http:// شروع می‌شود؛ مثل https://api.openai.com/v1';
const AI_API_KEY_MESSAGE = 'AI_API_KEY نویسه‌ی نادرست دارد؛ آن را دوباره از پنل سرویس کپی کنید.';
const modelMessage = (name: string) => `${name} باید نام مدل باشد، بدون فاصله و درست همان‌طور که سرویس می‌نویسد.`;
const AI_NO_HTTPS_WARNING =
  'AI_BASE_URL با http:// شروع می‌شود؛ کلید و عکس‌ها بدون رمز فرستاده می‌شوند. فقط در شبکه‌ی خانه این کار را بکنید.';

const NO_HTTPS_WARNING =
  'PUBLIC_URL با http:// شروع می‌شود؛ نوتیفیکیشن و نصب روی گوشی بدون HTTPS کار نمی‌کنند.';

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
  API_URL: z
    .string()
    .refine(isOrigin, API_URL_MESSAGE)
    .transform((url) => new URL(url).origin)
    .nullable()
    .default(null),
  // Capacitor serves the pages of an Android app from there.
  APP_ORIGINS: z
    .string()
    .default('https://localhost')
    .transform((text) => text.split(',').map((origin) => origin.trim()).filter(Boolean))
    .refine((origins) => origins.every(isOrigin), APP_ORIGINS_MESSAGE)
    .transform((origins) => origins.map((origin) => new URL(origin).origin)),
  BAZAAR_URL: z
    .string()
    .refine((url) => isServiceUrl(url) && isPrivateTransport(url), BAZAAR_URL_MESSAGE)
    .transform((url) => url.replace(/\/+$/, ''))
    .default('https://pardakht.cafebazaar.ir/devapi/v2/api'),
  AI_BASE_URL: z.string().trim().refine(isServiceUrl, AI_BASE_URL_MESSAGE).transform(cutServiceUrl).optional(),
  AI_API_KEY: z.string().trim().regex(/^[\x21-\x7e]+$/, AI_API_KEY_MESSAGE).optional(),
  AI_MODEL: z.string().trim().regex(/^[\x21-\x7e]{1,200}$/, modelMessage('AI_MODEL')).optional(),
  AI_VISION_MODEL: z.string().trim().regex(/^[\x21-\x7e]{1,200}$/, modelMessage('AI_VISION_MODEL')).optional(),
});

function isOrigin(text: string): boolean {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return url.href === `${url.origin}/`;
}

export function isServiceUrl(text: string): boolean {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const { username, password, search, hash } = new URL(text);
  return !username && !password && !search && !hash;
}

/** Services write their address with or without the last part, which the program adds itself. */
export function cutServiceUrl(url: string): string {
  return new URL(url).href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

/** Whether nobody on the way can read what is sent there. */
export function isPrivateTransport(url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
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
  const { PORT, HOST, DATA_DIR, PUBLIC_URL, TRUST_PROXY, VAPID_SUBJECT, API_URL, APP_ORIGINS, BAZAAR_URL } = result.data;
  const { account: ai, warnings } = readAiAccount(result.data);
  if (PUBLIC_URL && !isPrivateTransport(PUBLIC_URL)) warnings.push(NO_HTTPS_WARNING);
  return {
    port: PORT,
    host: HOST,
    dataDir: resolve(DATA_DIR),
    publicUrl: PUBLIC_URL,
    trustProxy: TRUST_PROXY === '1',
    vapidSubject: VAPID_SUBJECT ?? (PUBLIC_URL?.startsWith('https:') ? PUBLIC_URL : 'mailto:admin@example.com'),
    apiUrl: API_URL,
    appOrigins: APP_ORIGINS,
    bazaarUrl: BAZAAR_URL,
    ai,
    warnings,
  };
}

function readAiAccount(env: z.infer<typeof envSchema>): { account: AiAccount | null; warnings: string[] } {
  const { AI_BASE_URL: baseUrl = USUAL_AI.baseUrl, AI_API_KEY: apiKey = null, AI_MODEL, AI_VISION_MODEL } = env;
  // Another service does not know the usual model.
  const missing = baseUrl === USUAL_AI.baseUrl ? (apiKey ? '' : 'AI_API_KEY') : AI_MODEL ? '' : 'AI_MODEL';
  if (missing) {
    const isUnused = !env.AI_BASE_URL && !AI_MODEL && !AI_VISION_MODEL;
    return { account: null, warnings: isUnused ? [] : [`هوش مصنوعی خاموش است، چون این متغیر خالی است: ${missing}`] };
  }
  const model = AI_MODEL ?? USUAL_AI.model;
  return { account: { baseUrl, apiKey, model, visionModel: AI_VISION_MODEL ?? model }, warnings: isPrivateTransport(baseUrl) ? [] : [AI_NO_HTTPS_WARNING] };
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
