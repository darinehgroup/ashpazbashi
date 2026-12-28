import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { DeviceCode, Invites, Member, NewInvite } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { hashCode, issueDeviceCode, newCode } from '../auth.ts';
import { digits, emptyBody, HttpError, parseBody } from '../errors.ts';

const INVITE_MS = 48 * 60 * 60 * 1000;
const MAX_INVITES = 10;

const idParams = z.strictObject({ id: digits });

/** Everything that only the admin may do. The hook covers every route of this scope. */
export function adminRoutes(admin: FastifyInstance, ctx: AppContext) {
  const { db, clock, streams, publicUrl } = ctx;

  admin.addHook('onRequest', async (request) => {
    if (request.session?.member.role !== 'admin') {
      throw new HttpError(403, 'admin_only', 'این کار فقط برای مدیر خانه است');
    }
  });

  admin.get('/invites', (): Invites => ({ invites: db.getInvites(clock.now()) }));

  admin.post('/invites', (request): NewInvite => {
    parseBody(emptyBody, request.body);
    return db.tx(() => {
      const now = clock.now();
      if (db.getInvites(now).length >= MAX_INVITES) {
        throw new HttpError(409, 'too_many_invites', '۱۰ دعوت باز دارید؛ اول یکی از آن‌ها را لغو کنید.');
      }
      const code = newCode();
      const expiresAt = now + INVITE_MS;
      const createdBy = request.session!.member.id;
      const id = db.createCode({ kind: 'invite', codeHash: hashCode('invite', code), createdBy, expiresAt }, now);
      return { id, code, link: `${publicUrl}/#/join/${code}`, expiresAt };
    });
  });

  admin.delete('/invites/:id', (request) => {
    parseBody(emptyBody, request.body);
    const { id } = parseBody(idParams, request.params);
    if (!db.revokeInvite(id, clock.now())) {
      throw new HttpError(404, 'invite_not_found', 'این دعوت دیگر باز نیست.');
    }
    return { ok: true };
  });

  admin.post('/members/:id/device-code', (request): DeviceCode => {
    parseBody(emptyBody, request.body);
    return db.tx(() => {
      const member = otherMember(request, 'برای دستگاه خودتان از «وصل کردن دستگاه دیگر» کد بگیرید.');
      return issueDeviceCode(ctx, member.id, request.session!.member.id);
    });
  });

  admin.delete('/members/:id', (request) => {
    parseBody(emptyBody, request.body);
    const removed = db.tx(() => {
      const member = otherMember(request, 'مدیر نمی‌تواند خودش را از خانه حذف کند.');
      const now = clock.now();
      db.removeMember(member.id, now);
      const detail = { removedId: member.id, removedName: member.name };
      db.addEvent({ memberId: request.session!.member.id, type: 'member_removed', detail }, now);
      db.bumpRev();
      return member;
    });
    streams.closeMember(removed.id);
    streams.publish();
    return { ok: true };
  });

  /** The active member in the address, who must not be the admin. */
  function otherMember(request: FastifyRequest, ifSelf: string): Member {
    const { id } = parseBody(idParams, request.params);
    if (id === request.session!.member.id) throw new HttpError(409, 'not_yourself', ifSelf);
    const member = db.findMember(id);
    if (!member) throw new HttpError(404, 'member_not_found', 'چنین عضوی در خانه نیست.');
    return member;
  }
}
