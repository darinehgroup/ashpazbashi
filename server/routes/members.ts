import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { DeviceCode, Invites, Member, NewInvite } from '../../core/api.ts';
import { hashCode, homeOf, issueDeviceCode, newCode } from '../auth.ts';
import { digits, emptyBody, HttpError, parseBody } from '../errors.ts';

const INVITE_MS = 48 * 60 * 60 * 1000;
const MAX_INVITES = 10;

const idParams = z.strictObject({ id: digits });

/** Everything that only the admin of a home may do. The hook covers every route of this scope. */
export function memberRoutes(admin: FastifyInstance) {
  admin.addHook('onRequest', async (request) => {
    if (request.session?.member.role !== 'admin') {
      throw new HttpError(403, 'admin_only', 'این کار فقط برای مدیر خانه است');
    }
  });

  admin.get('/invites', (request): Invites => {
    const { db, clock } = homeOf(request);
    return { invites: db.getInvites(clock.now()) };
  });

  admin.post('/invites', (request): NewInvite => {
    parseBody(emptyBody, request.body);
    const { db, clock, central, homeId, publicUrl } = homeOf(request);
    return db.tx(() => {
      const now = clock.now();
      if (db.getInvites(now).length >= MAX_INVITES) {
        throw new HttpError(409, 'too_many_invites', '۱۰ دعوت باز دارید؛ اول یکی از آن‌ها را لغو کنید.');
      }
      const code = newCode();
      const expiresAt = now + INVITE_MS;
      const createdBy = request.session!.member.id;
      const codeHash = hashCode('invite', code);
      const id = db.createCode({ kind: 'invite', codeHash, createdBy, expiresAt }, now);
      central.addCode(codeHash, homeId, expiresAt, now);
      return { id, code, link: `${publicUrl}/#/join/${code}`, expiresAt };
    });
  });

  admin.delete('/invites/:id', (request) => {
    parseBody(emptyBody, request.body);
    const { id } = parseBody(idParams, request.params);
    const { db, clock } = homeOf(request);
    if (!db.revokeInvite(id, clock.now())) {
      throw new HttpError(404, 'invite_not_found', 'این دعوت دیگر باز نیست.');
    }
    return { ok: true };
  });

  admin.post('/members/:id/device-code', (request): DeviceCode => {
    parseBody(emptyBody, request.body);
    const home = homeOf(request);
    const { db, central, homeId } = home;
    return db.tx(() => {
      const member = otherMember(request, 'برای دستگاه خودتان از «وصل کردن دستگاه دیگر» کد بگیرید.');
      const account = central.findAccountOf(homeId, member.id);
      // The code opens the whole account, so it is only for one that has nothing outside of this home.
      if (account && central.getMemberships(account.id).length > 1) {
        throw new HttpError(409, 'has_other_homes', 'این عضو خانه‌ی دیگری هم دارد؛ خودش باید با شماره و رمزش وارد شود.');
      }
      return issueDeviceCode(home, member.id, request.session!.member.id);
    });
  });

  admin.delete('/members/:id', (request) => {
    parseBody(emptyBody, request.body);
    const { db, clock, central, homeId, streams } = homeOf(request);
    const removed = db.tx(() => {
      const member = otherMember(request, 'مدیر نمی‌تواند خودش را از خانه حذف کند.');
      const now = clock.now();
      db.removeMember(member.id, now);
      const detail = { removedId: member.id, removedName: member.name };
      db.addEvent({ memberId: request.session!.member.id, type: 'member_removed', detail }, now);
      db.bumpRev();
      return member;
    });
    central.deleteMembership(homeId, removed.id);
    streams.closeMember(removed.id);
    streams.publish();
    return { ok: true };
  });

  /** The active member in the address, who must not be the admin. */
  function otherMember(request: FastifyRequest, ifSelf: string): Member {
    const { id } = parseBody(idParams, request.params);
    if (id === request.session!.member.id) throw new HttpError(409, 'not_yourself', ifSelf);
    const member = homeOf(request).db.findMember(id);
    if (!member) throw new HttpError(404, 'member_not_found', 'چنین عضوی در خانه نیست.');
    return member;
  }
}
