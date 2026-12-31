import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CodeStatus, DeviceCode, Member, SessionInfo } from '../core/api.ts';
import type { AccountRow } from './central.ts';
import type { CodeKind, CodeRow, SessionRow, SignInWay } from './db.ts';
import { HttpError } from './errors.ts';
import { type AppContext, describeHome, type Shared } from './homes.ts';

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

export type Session = { tokenHash: string; member: Member; home: AppContext };

/** The home of a request on a route that needs a session. */
export function homeOf(request: FastifyRequest): AppContext {
  return request.session!.home;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A random code in the form XXXX-XXXX-XXXX. */
export function newCode(): string {
  const chars = Array.from({ length: 12 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((part) => part.join('')).join('-');
}

/** Spaces, dashes and letter case do not matter. */
export function hashCode(kind: CodeKind | 'owner', code: string): string {
  return sha256(`${kind}:${code.replace(/[\s-]/g, '').toUpperCase()}`);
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

/** Makes a code that signs another device in as this member, and ends their earlier ones. Call it inside a transaction of the home. */
export function issueDeviceCode({ db, clock, central, homeId }: AppContext, memberId: number, createdBy: number): DeviceCode {
  const now = clock.now();
  const code = newCode();
  const expiresAt = now + DEVICE_CODE_MS;
  const codeHash = hashCode('device', code);
  db.revokeDeviceCodes(memberId, now);
  db.createCode({ kind: 'device', codeHash, memberId, createdBy, expiresAt }, now);
  central.addCode(codeHash, homeId, expiresAt, now);
  return { code, expiresAt };
}

/**
 * Refuses an address with too many wrong codes. Call it inside the handler, which is synchronous:
 * parallel requests cannot slip past the count.
 */
export function assertAllowed({ limiter }: Pick<Shared, 'limiter'>, reply: FastifyReply, key: string, max?: number) {
  const seconds = limiter.retryAfter(key, max);
  if (seconds === 0) return;
  reply.header('retry-after', seconds);
  throw new HttpError(429, 'too_many_attempts', 'تلاش‌ها زیاد شد؛ چند دقیقه‌ی دیگر دوباره امتحان کنید.');
}

/** The home that has given out this code, whether or not it still works. */
export function findCode({ central, homes }: Shared, kind: CodeKind, code: string): { home: AppContext; row: CodeRow } | undefined {
  const hash = hashCode(kind, code);
  const homeId = central.findHomeOfCode(hash);
  const home = homeId === undefined ? undefined : homes.get(homeId);
  const row = home?.db.getCode(kind, hash);
  return home && row && { home, row };
}

/** The valid code with this text, or an error that says why not. Whoever consumes it looks again inside the transaction. */
export function requireCode(shared: Shared, request: FastifyRequest, kind: 'invite' | 'device', code: string) {
  const found = findCode(shared, kind, code);
  const status = codeStatus(found?.row, shared.clock.now());
  if (found && status === 'valid') return found;
  const message = CODE_PROBLEMS[kind][status === 'valid' ? 'invalid' : status];
  if (status !== 'invalid') throw new HttpError(410, `code_${status}`, message);
  shared.limiter.fail(request.ip);
  throw new HttpError(400, 'invalid_code', message);
}

export function assertNotBlocked(account: AccountRow | undefined) {
  if (account?.blockedAt) throw new HttpError(403, 'account_blocked', 'این حساب بسته شده است؛ با پشتیبانی تماس بگیرید.');
}

/** Signs this device in as a member, and makes the answer that tells it so. */
export function signIn(request: FastifyRequest, reply: FastifyReply, home: AppContext, member: Member, way: SignInWay): SessionInfo {
  const { db, clock, central, homeId } = home;
  // The number says which database the session is in.
  const token = `${homeId}.${newToken()}`;
  const now = clock.now();
  db.createSession(hashToken(token), member.id, way, now, now + SESSION_MS);
  const account = central.findAccountOf(homeId, member.id);
  if (account) {
    central.accountSeen(account.id, now);
    central.membershipUsed(account.id, homeId, now);
  }
  const info = { member, home: describeHome(home) };
  // The app keeps the token itself: the browser inside it does not send the cookie of another site.
  if (isApp(home, request)) return { ...info, token };
  setSessionCookie(home, reply, token);
  return info;
}

/** Whether the request comes from our app on a phone and not from a page of this server. */
export function isApp({ appOrigins }: Pick<Shared, 'appOrigins'>, request: FastifyRequest): boolean {
  const { origin } = request.headers;
  return origin !== undefined && appOrigins.includes(origin);
}

/** Finds the session of the request and extends it when needed. */
export function readSession(shared: Shared, request: FastifyRequest, reply: FastifyReply): Session | null {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
  // A cookie says nothing about a page that is not ours.
  const token = bearer ?? (isApp(shared, request) ? undefined : readCookie(request.headers.cookie));
  if (!token) return null;
  // The ones from before the accounts have no number and belong to the first home.
  const home = shared.homes.get(Number(/^(\d{1,15})\./.exec(token)?.[1] ?? 1));
  if (!home) return null;
  const tokenHash = hashToken(token);
  const row = home.db.getSession(tokenHash);
  if (!row) return null;
  const now = home.clock.now();
  if (row.expires_at <= now || row.removed_at !== null) {
    home.db.deleteSession(tokenHash);
    return null;
  }
  if (row.expires_at - now < RENEW_BELOW_MS) {
    home.db.extendSession(tokenHash, now + SESSION_MS);
    if (!bearer) setSessionCookie(home, reply, token);
  }
  return { tokenHash, member: { id: row.member_id, name: row.name, role: row.role }, home };
}

/** How the session of the request began, and when. */
export function sessionRow(request: FastifyRequest): SessionRow {
  const { home, tokenHash } = request.session!;
  return home.db.getSession(tokenHash)!;
}

function setSessionCookie(shared: Shared, reply: FastifyReply, token: string) {
  sendCookie(shared, reply, token, SESSION_MS / 1000);
}

export function clearSessionCookie(shared: Shared, reply: FastifyReply) {
  sendCookie(shared, reply, '', 0);
}

function sendCookie({ https }: Shared, reply: FastifyReply, value: string, maxAge: number) {
  const secure = https ? '; Secure' : '';
  // Fastify collects Set-Cookie headers; only the last decision of a request may go out.
  reply.removeHeader('set-cookie');
  reply.header('set-cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

export function readCookie(header: string | undefined, name = COOKIE): string | undefined {
  const pair = header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

/** Ends every way in that an account has, in all of its homes; the session in the middle of a request may stay. */
export function endAccess({ central, homes, clock }: Shared, accountId: number, except?: string) {
  for (const { homeId, memberId } of central.getMemberships(accountId)) {
    const home = homes.get(homeId);
    if (home) endAccessOf(home, memberId, clock.now(), except);
  }
}

export function endAccessOf({ db, streams }: AppContext, memberId: number, now: number, except?: string) {
  db.tx(() => {
    db.deleteSessionsOf(memberId, except);
    // A code that is still open would let a device back in.
    db.revokeDeviceCodes(memberId, now);
    // A lost device must not go on showing the news of the home.
    db.deleteSubscriptionsOf(memberId);
    db.deleteAccessKeysOf(memberId);
  });
  streams.closeMember(memberId, except);
}
