import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CodeStatus, Member } from '../core/api.ts';
import type { AppContext } from './app.ts';
import type { CodeKind, CodeRow } from './db.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COOKIE = 'sabad_sid';
const DAY = 24 * 60 * 60 * 1000;
const SESSION_MS = 90 * DAY;
const RENEW_BELOW_MS = 89 * DAY;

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
    db.createCode('setup', hashCode('setup', code), clock.now(), null);
    return code;
  });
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
