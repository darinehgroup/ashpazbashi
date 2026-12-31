import type { FastifyInstance } from 'fastify';
import type { ApiError, DeviceCode, SessionInfo } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { clearSessionCookie, issueDeviceCode, readSession } from '../auth.ts';
import { emptyBody, parseBody } from '../errors.ts';

export function sessionRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, streams } = ctx;

  // Asked every 30 seconds by Docker, which would fill the log.
  api.get('/health', { logLevel: 'warn' }, () => ({ ok: true }));

  api.get('/session', (request, reply): SessionInfo | ApiError => {
    const session = readSession(ctx, request, reply);
    const home = db.getHome();
    if (session && home) return { member: session.member, home };
    reply.code(401);
    return { error: 'unauthenticated', message: 'وارد نشده‌اید.', setupNeeded: !home };
  });

  api.post('/logout', (request, reply) => {
    parseBody(emptyBody, request.body);
    const { tokenHash } = request.session!;
    db.deleteSession(tokenHash);
    streams.closeSession(tokenHash);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  api.post('/logout-all', (request, reply) => {
    parseBody(emptyBody, request.body);
    const { member } = request.session!;
    db.tx(() => {
      db.deleteSessionsOf(member.id);
      // A code that is still open would let a device back in.
      db.revokeDeviceCodes(member.id, clock.now());
      // A lost device must not go on showing the news of the home.
      db.deleteSubscriptionsOf(member.id);
      db.deleteAccessKeysOf(member.id);
    });
    streams.closeMember(member.id);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  api.post('/me/device-code', (request): DeviceCode => {
    parseBody(emptyBody, request.body);
    const { member } = request.session!;
    return db.tx(() => issueDeviceCode(ctx, member.id, member.id));
  });
}
