import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AccessKey, AccessKeys, NewAccessKey } from '../../core/api.ts';
import { cleanText, isValidText } from '../../core/text.ts';
import { hashToken, homeOf, newToken } from '../auth.ts';
import type { AppContext } from '../homes.ts';
import { digits, emptyBody, HttpError, parseBody } from '../errors.ts';
import { DAY } from '../../core/time.ts';

const KEYS_MAX = 10;
const NAME_MAX = 40;
/** A key that nobody uses for so long is forgotten somewhere. */
export const KEY_IDLE_MS = 90 * DAY;
/** Recognizable for people and for programs that look for leaked keys. After it comes the number of the home and a dot. */
const PREFIX = 'sabad_';

/** Where to look for a key; the ones from before the accounts have no number and belong to the first home. */
export function homeOfKey(key: string): number {
  return Number(/^sabad_(\d{1,15})\./.exec(key)?.[1] ?? 1);
}

const keyBody = z.strictObject({ name: z.string() });

/** The keys with which programs of this member get in; each member sees only their own. */
export function keyRoutes(api: FastifyInstance) {
  /** Without the forgotten ones, which nobody sees and so nobody could remove. */
  function getKeys({ db, clock }: AppContext, memberId: number): AccessKey[] {
    const since = clock.now() - KEY_IDLE_MS;
    return db.getAccessKeys(memberId).filter((key) => (key.lastUsedAt ?? key.createdAt) >= since);
  }

  api.get('/me/keys', (request): AccessKeys => {
    const home = homeOf(request);
    return { url: `${home.apiUrl}/mcp`, keys: getKeys(home, request.session!.member.id) };
  });

  api.post('/me/keys', (request): NewAccessKey => {
    const name = cleanText(parseBody(keyBody, request.body).name);
    if (!isValidText(name, NAME_MAX)) throw new HttpError(400, 'invalid_name', 'نام کلید باید ۱ تا ۴۰ نویسه باشد.');
    const home = homeOf(request);
    const { db, clock } = home;
    const { id } = request.session!.member;
    const key = `${PREFIX}${home.homeId}.${newToken()}`;
    return db.tx(() => {
      if (getKeys(home, id).length >= KEYS_MAX) {
        throw new HttpError(409, 'too_many_keys', 'بیشتر از ۱۰ کلید نمی‌شود ساخت؛ اول یکی را حذف کنید.');
      }
      return { ...db.createAccessKey(hashToken(key), id, name, clock.now()), key };
    });
  });

  api.delete<{ Params: { id: string } }>('/me/keys/:id', (request) => {
    parseBody(emptyBody, request.body);
    if (!homeOf(request).db.deleteAccessKey(request.session!.member.id, parseBody(digits, request.params.id))) {
      throw new HttpError(404, 'key_not_found', 'این کلید پیدا نشد؛ شاید قبلاً حذف شده باشد.');
    }
    return { ok: true };
  });
}
