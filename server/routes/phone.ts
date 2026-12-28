import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Notifications, PhoneCode } from '../../core/api.ts';
import { maskPhone, normalizePhone } from '../../core/phone.ts';
import { latinDigits } from '../../core/text.ts';
import type { AppContext } from '../app.ts';
import { hashPhoneCode, isPhoneCode, newSalt } from '../auth.ts';
import { emptyBody, HttpError, parseBody } from '../errors.ts';
import { describeNotifications, requireSms } from './notifications.ts';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CODE_MS = 2 * MINUTE;
const RESEND_MS = MINUTE;
const MAX_ATTEMPTS = 5;

/** Every code costs the owner money, and somebody may get it who did not ask for it. */
const LIMITS = [
  { of: 'member', max: 1, windowMs: RESEND_MS, message: 'تازه کد گرفته‌اید؛ کمی بعد دوباره امتحان کنید.' },
  { of: 'member', max: 3, windowMs: HOUR, message: 'در یک ساعت سه بار کد گرفته‌اید؛ کمی بعد دوباره امتحان کنید.' },
  { of: 'member', max: 5, windowMs: DAY, message: 'در یک روز پنج بار کد گرفته‌اید؛ فردا دوباره امتحان کنید.' },
  { of: 'home', max: 20, windowMs: DAY, message: 'کدهای امروز این خانه تمام شد؛ فردا دوباره امتحان کنید.' },
] as const;

const phoneBody = z.strictObject({ phone: z.string() });
const verifyBody = z.strictObject({ code: z.string() });

/** The phone number of the member who asks. It is stored only after they have typed the code that was sent to it. */
export function phoneRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, newPhoneCode } = ctx;

  function assertWithinLimits(memberId: number, now: number, reply: FastifyReply) {
    const codes = db.getPhoneCodeTimes(now - DAY);
    for (const { of, max, windowMs, message } of LIMITS) {
      const counted = of === 'home' ? codes : codes.filter((code) => code.memberId === memberId);
      const oldest = counted.at(-max);
      if (!oldest || now - oldest.at >= windowMs) continue;
      reply.header('retry-after', Math.ceil((oldest.at + windowMs - now) / 1000));
      throw new HttpError(429, 'too_many_codes', message);
    }
  }

  api.post('/me/phone', async (request, reply): Promise<PhoneCode> => {
    const sms = requireSms(ctx);
    const phone = normalizePhone(parseBody(phoneBody, request.body).phone);
    if (!phone) throw new HttpError(400, 'invalid_phone', 'شماره‌ی همراه درست نیست');
    const { id } = request.session!.member;
    const now = clock.now();
    const code = newPhoneCode();
    // The row is there before the code goes out, so that parallel requests cannot pass the limits.
    db.tx(() => {
      assertWithinLimits(id, now, reply);
      db.endPhoneCodes(id, now);
      const payload = { phone, salt: newSalt() };
      const codeHash = hashPhoneCode(code, payload);
      db.createCode({ kind: 'phone', codeHash, memberId: id, createdBy: id, payload, expiresAt: now + CODE_MS }, now);
    });
    const result = await sms.send({ payload: { CODE: code } }, phone);
    if (!result.ok) {
      const { error, detail } = result;
      request.log.warn({ phone: maskPhone(phone), error, detail }, 'code not sent');
      throw new HttpError(502, 'sms_not_sent', 'پیامک فرستاده نشد');
    }
    const passed = clock.now() - now;
    return { expiresInMs: CODE_MS - passed, resendInMs: RESEND_MS - passed };
  });

  api.post('/me/phone/verify', (request): Notifications => {
    const code = latinDigits(parseBody(verifyBody, request.body).code).trim();
    // Surely a slip, so it costs no attempt.
    if (!/^\d{5}$/.test(code)) throw new HttpError(400, 'invalid_code', 'کد باید ۵ رقم باشد.');
    const { id } = request.session!.member;
    const now = clock.now();
    // The error is thrown only afterwards: inside, it would take the counted attempt back.
    const attemptsLeft = db.tx(() => {
      const row = db.getPhoneCode(id, now);
      if (!row || row.attempts >= MAX_ATTEMPTS) return 0;
      if (!isPhoneCode(code, row)) {
        db.countWrongAttempt(row.id);
        return MAX_ATTEMPTS - row.attempts - 1;
      }
      db.setPhone(id, row.phone, now);
      db.consumeCode(row.id, now);
      db.endPhoneCodes(id, now);
      return null;
    });
    if (attemptsLeft === 0) throw new HttpError(410, 'code_ended', 'کد دیگر معتبر نیست؛ کد تازه بگیرید');
    if (attemptsLeft !== null) {
      const left = attemptsLeft.toLocaleString('fa-IR');
      throw new HttpError(400, 'invalid_code', `کد درست نیست؛ ${left} بار دیگر می‌توانید امتحان کنید.`);
    }
    return describeNotifications(ctx, id);
  });

  api.delete('/me/phone', (request): Notifications => {
    parseBody(emptyBody, request.body);
    const { id } = request.session!.member;
    db.tx(() => {
      db.deletePhone(id);
      db.deletePendingNews(id, 'sms');
      db.endPhoneCodes(id, clock.now());
    });
    return describeNotifications(ctx, id);
  });
}
