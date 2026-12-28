import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CodeStatus, DeviceCode, Member } from '../core/api.ts';
import type { AppContext } from './app.ts';
import type { CodeKind, CodeRow, PhoneCodePayload, PhoneCodeRow } from './db.ts';
import { HttpError } from './errors.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COOKIE = 'sabad_sid';
const DAY = 24 * 60 * 60 * 1000;
const SESSION_MS = 90 * DAY;
const RENEW_BELOW_MS = 89 * DAY;
const DEVICE_CODE_MS = 10 * 60 * 1000;

const CODE_PROBLEMS: Record<'invite' | 'device', Record<Exclude<CodeStatus, 'valid'>, string>> = {
  invite: {
    invalid: 'این پیوند دعوت معتبر نیست؛ از مدیر خانه پیوند تازه بخواهید.',
    used: 'این دعوت قبلاً استفاده شده است. از مدیر خانه دعوت تازه بخواهید.',
    expired: 'مهلت ۴۸ ساعته‌ی این دعوت تمام شده است. از مدیر خانه دعوت تازه بخواهید.',
    revoked: 'مدیر خانه این دعوت را لغو کرده است.',
  },
  device: {
    invalid: 'این کد درست نیست؛ آن را دوباره نگاه کنید و بنویسید.',
    used: 'این کد قبلاً استفاده شده است؛ کد تازه بگیرید.',
    expired: 'مهلت ۱۰ دقیقه‌ای این کد تمام شده است؛ کد تازه بگیرید.',
    revoked: 'این کد باطل شده است؛ از تازه‌ترین کد استفاده کنید یا کد تازه بگیرید.',
  },
};

export type Session = { tokenHash: string; member: Member };

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A random code in the form XXXX-XXXX-XXXX. */
export function newCode(): string {
  const chars = Array.from({ length: 12 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((part) => part.join('')).join('-');
}

/** Spaces, dashes and letter case do not matter. */
export function hashCode(kind: CodeKind, code: string): string {
  return sha256(`${kind}:${code.replace(/[\s-]/g, '').toUpperCase()}`);
}

/** The 5 digits of an SMS. */
export function newPhoneCode(): string {
  return String(randomInt(100_000)).padStart(5, '0');
}

/** Few digits are easy to guess from a plain hash, so every phone code has a salt of its own. */
export function hashPhoneCode(code: string, { salt }: Pick<PhoneCodePayload, 'salt'>): string {
  return sha256(`phone:${salt}:${code}`);
}

export function isPhoneCode(code: string, row: PhoneCodeRow): boolean {
  return timingSafeEqual(Buffer.from(hashPhoneCode(code, row)), Buffer.from(row.codeHash));
}

export function newSalt(): string {
  return randomBytes(16).toString('hex');
}

export function codeStatus(row: CodeRow | undefined, now: number): CodeStatus {
  if (!row) return 'invalid';
  if (row.consumed_at !== null) return 'used';
  if (row.revoked_at !== null) return 'revoked';
  if (row.expires_at !== null && row.expires_at <= now) return 'expired';
  return 'valid';
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return sha256(token);
}

/** Makes the only valid setup code, or returns null when the home already exists. */
export function issueSetupCode({ db, clock }: AppContext): string | null {
  return db.tx(() => {
    if (db.getHome()) return null;
    const code = newCode();
    db.deleteCodes('setup');
    db.createCode({ kind: 'setup', codeHash: hashCode('setup', code), expiresAt: null }, clock.now());
    return code;
  });
}

/** Makes a code that signs another device in as this member, and ends their earlier ones. Call it inside a transaction. */
export function issueDeviceCode(
  { db, clock }: Pick<AppContext, 'db' | 'clock'>,
  memberId: number,
  createdBy: number,
): DeviceCode {
  const now = clock.now();
  const code = newCode();
  const expiresAt = now + DEVICE_CODE_MS;
  db.revokeDeviceCodes(memberId, now);
  db.createCode({ kind: 'device', codeHash: hashCode('device', code), memberId, createdBy, expiresAt }, now);
  return { code, expiresAt };
}

/**
 * Refuses an address with too many wrong codes. Call it inside the handler, which is synchronous:
 * parallel requests cannot slip past the count.
 */
export function assertAllowed({ limiter }: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const seconds = limiter.retryAfter(request.ip);
  if (seconds === 0) return;
  reply.header('retry-after', seconds);
  throw new HttpError(429, 'too_many_attempts', 'تلاش‌ها زیاد شد؛ چند دقیقه‌ی دیگر دوباره امتحان کنید.');
}

/** The valid code with this text, or an error that says why not. Call it in the transaction that consumes the code. */
export function requireCode(
  { db, clock, limiter }: AppContext,
  request: FastifyRequest,
  kind: 'invite' | 'device',
  code: string,
): CodeRow {
  const row = db.getCode(kind, hashCode(kind, code));
  const status = codeStatus(row, clock.now());
  if (status === 'valid') return row!;
  const message = CODE_PROBLEMS[kind][status];
  if (status !== 'invalid') throw new HttpError(410, `code_${status}`, message);
  limiter.fail(request.ip);
  throw new HttpError(400, 'invalid_code', message);
}

/** Stores a new session and returns its token; the caller sends it with setSessionCookie. */
export function createSession({ db, clock }: AppContext, memberId: number): string {
  const token = newToken();
  const now = clock.now();
  db.createSession(hashToken(token), memberId, now, now + SESSION_MS);
  return token;
}

/** Finds the session of the request and extends it when needed. */
export function readSession(ctx: AppContext, request: FastifyRequest, reply: FastifyReply): Session | null {
  const token = readCookie(request.headers.cookie);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = ctx.db.getSession(tokenHash);
  if (!row) return null;
  const now = ctx.clock.now();
  if (row.expires_at <= now || row.removed_at !== null) {
    ctx.db.deleteSession(tokenHash);
    return null;
  }
  if (row.expires_at - now < RENEW_BELOW_MS) {
    ctx.db.extendSession(tokenHash, now + SESSION_MS);
    setSessionCookie(ctx, reply, token);
  }
  return { tokenHash, member: { id: row.member_id, name: row.name, role: row.role } };
}

export function setSessionCookie(ctx: AppContext, reply: FastifyReply, token: string) {
  sendCookie(ctx, reply, token, SESSION_MS / 1000);
}

export function clearSessionCookie(ctx: AppContext, reply: FastifyReply) {
  sendCookie(ctx, reply, '', 0);
}

function sendCookie(ctx: AppContext, reply: FastifyReply, value: string, maxAge: number) {
  const secure = ctx.https ? '; Secure' : '';
  // Fastify collects Set-Cookie headers; only the last decision of a request may go out.
  reply.removeHeader('set-cookie');
  reply.header('set-cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

function readCookie(header: string | undefined): string | undefined {
  const pair = header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}
