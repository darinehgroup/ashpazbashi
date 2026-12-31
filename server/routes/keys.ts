import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AccessKey, AccessKeys, NewAccessKey } from '../../core/api.ts';
import { cleanText, isValidText } from '../../core/text.ts';
import type { AppContext } from '../app.ts';
import { hashToken, newToken } from '../auth.ts';
import { digits, emptyBody, HttpError, parseBody } from '../errors.ts';
import { DAY } from '../../core/time.ts';

const KEYS_MAX = 10;
const NAME_MAX = 40;
/** A key that nobody uses for so long is forgotten somewhere. */
export const KEY_IDLE_MS = 90 * DAY;
/** Recognizable for people and for programs that look for leaked keys. */
const PREFIX = 'sabad_';

const keyBody = z.strictObject({ name: z.string() });

/** The keys with which programs of this member get in; each member sees only their own. */
export function keyRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, publicUrl } = ctx;

  /** Without the forgotten ones, which nobody sees and so nobody could remove. */
  function getKeys(memberId: number): AccessKey[] {
    const since = clock.now() - KEY_IDLE_MS;
    return db.getAccessKeys(memberId).filter((key) => (key.lastUsedAt ?? key.createdAt) >= since);
  }

  api.get('/me/keys', (request): AccessKeys => ({ url: `${publicUrl}/mcp`, keys: getKeys(request.session!.member.id) }));

  api.post('/me/keys', (request): NewAccessKey => {
    const name = cleanText(parseBody(keyBody, request.body).name);
    if (!isValidText(name, NAME_MAX)) throw new HttpError(400, 'invalid_name', 'نام کلید باید ۱ تا ۴۰ نویسه باشد.');
    const { id } = request.session!.member;
    const key = `${PREFIX}${newToken()}`;
    return db.tx(() => {
      if (getKeys(id).length >= KEYS_MAX) {
        throw new HttpError(409, 'too_many_keys', 'بیشتر از ۱۰ کلید نمی‌شود ساخت؛ اول یکی را حذف کنید.');
      }
      return { ...db.createAccessKey(hashToken(key), id, name, clock.now()), key };
    });
  });

  api.delete<{ Params: { id: string } }>('/me/keys/:id', (request) => {
    parseBody(emptyBody, request.body);
    if (!db.deleteAccessKey(request.session!.member.id, parseBody(digits, request.params.id))) {
      throw new HttpError(404, 'key_not_found', 'این کلید پیدا نشد؛ شاید قبلاً حذف شده باشد.');
    }
    return { ok: true };
  });
}
