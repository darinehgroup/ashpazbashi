import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ApiError, SessionInfo } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { clearSessionCookie, readSession } from '../auth.ts';
import { parseBody } from '../errors.ts';

const emptyBody = z.strictObject({});

export function sessionRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;

  api.get('/health', () => ({ ok: true }));

  api.get('/session', (request, reply): SessionInfo | ApiError => {
    const session = readSession(ctx, request, reply);
    const home = db.getHome();
    if (session && home) return { member: session.member, home };
    reply.code(401);
    return { error: 'unauthenticated', message: 'وارد نشده‌اید.', setupNeeded: !home };
  });

  api.post('/logout', (request, reply) => {
    parseBody(emptyBody, request.body);
    if (request.session) db.deleteSession(request.session.tokenHash);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });
}
