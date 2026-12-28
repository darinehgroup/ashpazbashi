import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SessionInfo } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { assertAllowed, createSession, requireCode, setSessionCookie } from '../auth.ts';
import { parseBody } from '../errors.ts';
import { addMember } from '../members.ts';

const joinBody = z.strictObject({ code: z.string(), name: z.string() });
const deviceBody = z.strictObject({ code: z.string() });

/** The two ways in with a code from inside the home; both work without a session. */
export function joinRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, streams } = ctx;

  api.post('/join', (request, reply): SessionInfo => {
    assertAllowed(ctx, request, reply);
    const body = parseBody(joinBody, request.body);
    const { token, member } = db.tx(() => {
      const code = requireCode(ctx, request, 'invite', body.code);
      const member = addMember(ctx, body.name, 'member');
      const now = clock.now();
      db.consumeCode(code.id, now);
      db.addEvent({ memberId: member.id, type: 'member_joined', detail: {} }, now);
      db.bumpRev();
      return { token: createSession(ctx, member.id), member };
    });
    streams.publish();
    setSessionCookie(ctx, reply, token);
    return { member, home: db.getHome()! };
  });

  api.post('/auth/device', (request, reply): SessionInfo => {
    assertAllowed(ctx, request, reply);
    const body = parseBody(deviceBody, request.body);
    const { token, member } = db.tx(() => {
      const code = requireCode(ctx, request, 'device', body.code);
      const member = db.findMember(code.member_id!)!;
      db.consumeCode(code.id, clock.now());
      return { token: createSession(ctx, member.id), member };
    });
    setSessionCookie(ctx, reply, token);
    return { member, home: db.getHome()! };
  });
}
