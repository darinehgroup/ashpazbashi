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
  sms: {
    /** The longest value that a parameter of an SMS may have. */
    paramMax: number;
    /** How many SMS a member gets in a day at most. */
    dailyCap: number;
    /** Null when SMS is not set up. */
    account: SmsAccount | null;
  };
  ai: {
    /** How many requests the home can make to the AI in a day. */
    dailyCap: number;
    /** Null when the AI is not set up. */
    account: AiAccount | null;
  };
  /** What the owner should know when the server starts; it runs all the same. */
  warnings: string[];
};

/** The account of the owner at sms.ir, and their two templates there. */
export type SmsAccount = { apiKey: string; templateCode: number; templateNews: number; baseUrl: string };

/** The service of the AI. One model reads photos, the other one text; a model at home may need no key. */
export type AiAccount = { baseUrl: string; apiKey: string | null; model: string; visionModel: string };

/** What is used when .env has only the key. */
const USUAL_AI = { baseUrl: 'https://api.avalai.ir/v1', model: 'gpt-6-luna', visionModel: 'cf.gemma-4-26b-a4b-it' };

export class ConfigError extends Error {}

const PORT_MESSAGE = 'PORT باید عددی از 1 تا 65535 باشد.';
const PUBLIC_URL_MESSAGE =
  'PUBLIC_URL باید با http:// یا https:// شروع شود و مسیر نداشته باشد؛ مثل https://sabad.example.com';
const VAPID_SUBJECT_MESSAGE =
  'VAPID_SUBJECT باید نشانی https:// یا mailto: باشد؛ مثل mailto:admin@example.com';

const SMSIR_API_KEY_MESSAGE = 'SMSIR_API_KEY نویسه‌ی نادرست دارد؛ آن را دوباره از پنل sms.ir کپی کنید.';
const SMSIR_BASE_URL_MESSAGE =
  'SMSIR_BASE_URL باید با https:// شروع شود و مسیر نداشته باشد؛ http:// فقط برای همین دستگاه پذیرفته است.';

const AI_BASE_URL_MESSAGE =
  'AI_BASE_URL باید نشانی یک سرویس سازگار با OpenAI باشد که با https:// یا http:// شروع می‌شود؛ مثل https://api.openai.com/v1';
const AI_API_KEY_MESSAGE = 'AI_API_KEY نویسه‌ی نادرست دارد؛ آن را دوباره از پنل سرویس کپی کنید.';
const modelMessage = (name: string) => `${name} باید نام مدل باشد، بدون فاصله و درست همان‌طور که سرویس می‌نویسد.`;
const AI_NO_HTTPS_WARNING =
  'AI_BASE_URL با http:// شروع می‌شود؛ کلید و عکس‌ها بدون رمز فرستاده می‌شوند. فقط در شبکه‌ی خانه این کار را بکنید.';

const NO_HTTPS_WARNING =
  'PUBLIC_URL با http:// شروع می‌شود؛ نوتیفیکیشن و نصب روی گوشی بدون HTTPS کار نمی‌کنند.';

/** A whole number from min to max. */
function integer(name: string, min: number, max: number) {
  const message = `${name} باید عددی از ${min} تا ${max} باشد.`;
  return z
    .string()
    .trim()
    .regex(/^\d+$/, message)
    .transform(Number)
    .refine((value) => value >= min && value <= max, message);
}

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
  SMSIR_API_KEY: z.string().trim().regex(/^[\x21-\x7e]+$/, SMSIR_API_KEY_MESSAGE).optional(),
  SMSIR_TEMPLATE_CODE: integer('SMSIR_TEMPLATE_CODE', 1, 999_999_999).optional(),
  SMSIR_TEMPLATE_NEWS: integer('SMSIR_TEMPLATE_NEWS', 1, 999_999_999).optional(),
  SMSIR_BASE_URL: z
    .string()
    .refine((url) => isOrigin(url) && isPrivateTransport(url), SMSIR_BASE_URL_MESSAGE)
    .transform((url) => new URL(url).origin)
    .default('https://api.sms.ir'),
  // The text of a test always fits.
  SMS_PARAM_MAX: integer('SMS_PARAM_MAX', 15, 100).default(25),
  SMS_DAILY_CAP: integer('SMS_DAILY_CAP', 1, 1000).default(10),
  AI_BASE_URL: z.string().trim().refine(isServiceUrl, AI_BASE_URL_MESSAGE).transform(cutServiceUrl).optional(),
  AI_API_KEY: z.string().trim().regex(/^[\x21-\x7e]+$/, AI_API_KEY_MESSAGE).optional(),
  AI_MODEL: z.string().trim().regex(/^[\x21-\x7e]{1,200}$/, modelMessage('AI_MODEL')).optional(),
  AI_VISION_MODEL: z.string().trim().regex(/^[\x21-\x7e]{1,200}$/, modelMessage('AI_VISION_MODEL')).optional(),
  AI_DAILY_CAP: integer('AI_DAILY_CAP', 1, 10_000).default(50),
});

function isOrigin(text: string): boolean {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return url.href === `${url.origin}/`;
}

function isServiceUrl(text: string): boolean {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const { username, password, search, hash } = new URL(text);
  return !username && !password && !search && !hash;
}

/** Services write their address with or without the last part, which the program adds itself. */
function cutServiceUrl(url: string): string {
  return new URL(url).href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

/** Whether nobody on the way can read what is sent there. */
function isPrivateTransport(url: string): boolean {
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
  const { PORT, HOST, DATA_DIR, PUBLIC_URL, TRUST_PROXY, VAPID_SUBJECT, SMS_PARAM_MAX, SMS_DAILY_CAP } = result.data;
  const { account, warnings } = readSmsAccount(result.data);
  const ai = readAiAccount(result.data);
  warnings.push(...ai.warnings);
  if (PUBLIC_URL && !isPrivateTransport(PUBLIC_URL)) warnings.push(NO_HTTPS_WARNING);
  return {
    port: PORT,
    host: HOST,
    dataDir: resolve(DATA_DIR),
    publicUrl: PUBLIC_URL,
    trustProxy: TRUST_PROXY === '1',
    vapidSubject: VAPID_SUBJECT ?? (PUBLIC_URL?.startsWith('https:') ? PUBLIC_URL : 'mailto:admin@example.com'),
    sms: { paramMax: SMS_PARAM_MAX, dailyCap: SMS_DAILY_CAP, account },
    ai: { dailyCap: result.data.AI_DAILY_CAP, account: ai.account },
    warnings,
  };
}

function readSmsAccount(env: z.infer<typeof envSchema>): { account: SmsAccount | null; warnings: string[] } {
  const { SMSIR_API_KEY, SMSIR_TEMPLATE_CODE, SMSIR_TEMPLATE_NEWS, SMSIR_BASE_URL: baseUrl } = env;
  if (SMSIR_API_KEY && SMSIR_TEMPLATE_CODE && SMSIR_TEMPLATE_NEWS) {
    const account = { apiKey: SMSIR_API_KEY, templateCode: SMSIR_TEMPLATE_CODE, templateNews: SMSIR_TEMPLATE_NEWS, baseUrl };
    return { account, warnings: [] };
  }
  const needed = Object.entries({ SMSIR_API_KEY, SMSIR_TEMPLATE_CODE, SMSIR_TEMPLATE_NEWS });
  const missing = needed.filter(([, value]) => !value).map(([name]) => name);
  if (missing.length === needed.length) return { account: null, warnings: [] };
  return { account: null, warnings: [`پیامک خاموش است، چون این متغیرها خالی‌اند: ${missing.join('، ')}`] };
}

function readAiAccount(env: z.infer<typeof envSchema>): { account: AiAccount | null; warnings: string[] } {
  const { AI_BASE_URL: baseUrl = USUAL_AI.baseUrl, AI_API_KEY: apiKey = null, AI_MODEL, AI_VISION_MODEL } = env;
  const isUsual = baseUrl === USUAL_AI.baseUrl;
  const missing = isUsual ? (apiKey ? '' : 'AI_API_KEY') : AI_MODEL ? '' : 'AI_MODEL';
  if (missing) {
    const isUnused = !env.AI_BASE_URL && !AI_MODEL && !AI_VISION_MODEL;
    return { account: null, warnings: isUnused ? [] : [`هوش مصنوعی خاموش است، چون این متغیر خالی است: ${missing}`] };
  }
  const model = AI_MODEL ?? USUAL_AI.model;
  // Another service does not know the usual models.
  const visionModel = AI_VISION_MODEL ?? (isUsual ? USUAL_AI.visionModel : model);
  return { account: { baseUrl, apiKey, model, visionModel }, warnings: isPrivateTransport(baseUrl) ? [] : [AI_NO_HTTPS_WARNING] };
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
