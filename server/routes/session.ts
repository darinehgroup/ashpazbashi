import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ApiError, CodeCheck, DeviceCode, SessionInfo } from '../../core/api.ts';
import {
  assertAllowed,
  assertNotBlocked,
  clearSessionCookie,
  codeStatus,
  endAccess,
  endAccessOf,
  findCode,
  homeOf,
  issueDeviceCode,
  readSession,
  requireCode,
  signIn,
} from '../auth.ts';
import { emptyBody, parseBody } from '../errors.ts';
import { describeHome, type Shared } from '../homes.ts';

const checkBody = z.strictObject({ kind: z.enum(['invite', 'device']), code: z.string() });
const deviceBody = z.strictObject({ code: z.string() });

export function sessionRoutes(api: FastifyInstance, shared: Shared) {
  const { central, clock, limiter } = shared;

  // Asked every 30 seconds by Docker, which would fill the log.
  api.get('/health', { logLevel: 'warn' }, () => ({ ok: true }));

  api.get('/session', (request, reply): SessionInfo | ApiError => {
    const session = readSession(shared, request, reply);
    if (session) return { member: session.member, home: describeHome(session.home) };
    reply.code(401);
    return { error: 'unauthenticated', message: 'وارد نشده‌اید.' };
  });

  api.post('/codes/check', (request, reply): CodeCheck => {
    assertAllowed(shared, reply, request.ip);
    const { kind, code } = parseBody(checkBody, request.body);
    const found = findCode(shared, kind, code);
    const status = codeStatus(found?.row, clock.now());
    if (status === 'invalid') limiter.fail(request.ip);
    // Whoever has a good invite may know where it leads.
    return status === 'valid' && kind === 'invite' ? { status, home: found!.home.db.getHome()!.name } : { status };
  });

  api.post('/auth/device', (request, reply): SessionInfo => {
    assertAllowed(shared, reply, request.ip);
    const { home, row } = requireCode(shared, request, 'device', parseBody(deviceBody, request.body).code);
    const member = home.db.findMember(row.member_id!)!;
    assertNotBlocked(central.findAccountOf(home.homeId, member.id));
    home.db.consumeCode(row.id, clock.now());
    return signIn(request, reply, home, member, row.created_by === row.member_id ? 'own code' : 'admin code');
  });

  api.post('/logout', (request, reply) => {
    parseBody(emptyBody, request.body);
    const { tokenHash, home } = request.session!;
    home.db.deleteSession(tokenHash);
    home.streams.closeSession(tokenHash);
    clearSessionCookie(shared, reply);
    return { ok: true };
  });

  api.post('/logout-all', (request, reply) => {
    parseBody(emptyBody, request.body);
    const { member, home } = request.session!;
    const account = central.findAccountOf(home.homeId, member.id);
    if (account) endAccess(shared, account.id);
    else endAccessOf(home, member.id, clock.now());
    clearSessionCookie(shared, reply);
    return { ok: true };
  });

  api.post('/me/device-code', (request): DeviceCode => {
    parseBody(emptyBody, request.body);
    const home = homeOf(request);
    const { member } = request.session!;
    return home.db.tx(() => issueDeviceCode(home, member.id, member.id));
  });
}
