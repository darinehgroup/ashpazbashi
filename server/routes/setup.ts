import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CodeCheck, SessionInfo } from '../../core/api.ts';
import { cleanText, HOME_NAME_MAX, isValidText, MEMBER_NAME_MAX } from '../../core/text.ts';
import type { AppContext } from '../app.ts';
import { codeStatus, createSession, hashCode, setSessionCookie } from '../auth.ts';
import { HttpError, parseBody } from '../errors.ts';

const checkBody = z.strictObject({ kind: z.enum(['setup']), code: z.string() });
const setupBody = z.strictObject({ code: z.string(), homeName: z.string(), memberName: z.string() });

export function setupRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, limiter } = ctx;

  // Called inside the handlers, which are synchronous: parallel requests cannot slip past the count.
  function assertAllowed(request: FastifyRequest, reply: FastifyReply) {
    const seconds = limiter.retryAfter(request.ip);
    if (seconds === 0) return;
    reply.header('retry-after', seconds);
    throw new HttpError(429, 'too_many_attempts', 'تلاش‌ها زیاد شد؛ چند دقیقه‌ی دیگر دوباره امتحان کنید.');
  }

  api.post('/codes/check', (request, reply): CodeCheck => {
    assertAllowed(request, reply);
    const { kind, code } = parseBody(checkBody, request.body);
    const status = codeStatus(db.getCode(kind, hashCode(kind, code)), clock.now());
    if (status === 'invalid') limiter.fail(request.ip);
    return { status };
  });

  api.post('/setup', (request, reply): SessionInfo => {
    assertAllowed(request, reply);
    const body = parseBody(setupBody, request.body);
    const homeName = cleanText(body.homeName);
    const memberName = cleanText(body.memberName);

    const { token, info } = db.tx(() => {
      if (db.getHome()) {
        throw new HttpError(409, 'already_setup', 'این خانه قبلاً ساخته شده است؛ از مدیر خانه پیوند دعوت بگیرید.');
      }
      const now = clock.now();
      const code = db.getCode('setup', hashCode('setup', body.code));
      if (!code || codeStatus(code, now) !== 'valid') {
        limiter.fail(request.ip);
        throw new HttpError(400, 'invalid_code', 'پیوند راه‌اندازی معتبر نیست؛ سرور را دوباره راه‌اندازی کنید تا پیوند تازه چاپ شود.');
      }
      if (!isValidText(homeName, HOME_NAME_MAX)) {
        throw new HttpError(400, 'invalid_home_name', 'نام خانه باید ۱ تا ۴۰ نویسه باشد.');
      }
      if (!isValidText(memberName, MEMBER_NAME_MAX)) {
        throw new HttpError(400, 'invalid_member_name', 'نام شما باید ۱ تا ۳۰ نویسه باشد.');
      }

      db.createHome(homeName, now);
      const member = db.createMember({ name: memberName, nameKey: memberName, role: 'admin' }, now);
      db.consumeCode(code.id, now);
      db.addEvent({ memberId: member.id, type: 'home_created', detail: { homeName } }, now);
      db.bumpRev();
      const home = db.getHome()!;
      return { token: createSession(ctx, member.id), info: { member, home } };
    });

    setSessionCookie(ctx, reply, token);
    return info;
  });
}
