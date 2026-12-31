import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Account, Member, SessionInfo } from '../../core/api.ts';
import { normalizePhone } from '../../core/phone.ts';
import { cleanText, HOME_NAME_MAX, isValidText } from '../../core/text.ts';
import { assertAllowed, assertNotBlocked, clearSessionCookie, endAccess, homeOf, requireCode, sessionRow, signIn } from '../auth.ts';
import type { AccountRow, Membership } from '../central.ts';
import { emptyBody, HttpError, parseBody } from '../errors.ts';
import type { AppContext, Shared } from '../homes.ts';
import { addMember, checkMemberName } from '../members.ts';
import { hashPassword, isPassword } from '../passwords.ts';
import { aiLeft } from './ai.ts';

const HOMES_MAX = 3;
/** So long after a code has let them in, someone may choose a new password without knowing the old one. */
const NEW_PASSWORD_MS = 15 * 60 * 1000;
/** The phones of a whole city can come from one address, so it may fail more often than one number from it. */
const FAILURES_OF_ADDRESS = 60;
const SIGNUPS_OF_ADDRESS = 30;

const text = z.string().max(400);
const signupBody = z.union([
  z.strictObject({ phone: text, password: text, name: text, homeName: text }),
  z.strictObject({ phone: text, password: text, name: text, invite: text }),
]);
const loginBody = z.strictObject({ phone: text, password: text });
const joinBody = z.strictObject({ code: text, name: text.optional() });
const passwordBody = z.strictObject({ password: text.optional(), newPassword: text });
const deleteBody = z.strictObject({ password: text });
const homeBody = z.strictObject({ name: text });
const switchBody = z.strictObject({ homeId: z.int().positive() });
const purchaseBody = z.strictObject({ productId: z.string().max(200), purchaseToken: z.string().min(1).max(500) });

/** The accounts: a phone number and a password. Each belongs to one home or to several. */
export function accountRoutes(api: FastifyInstance, shared: Shared) {
  const { central, homes, clock, limiter, billing } = shared;

  api.post('/signup', async (request, reply): Promise<SessionInfo> => {
    assertAllowed(shared, reply, request.ip);
    const signups = `signup:${request.ip}`;
    assertAllowed(shared, reply, signups, SIGNUPS_OF_ADDRESS);
    const body = parseBody(signupBody, request.body);
    if (!(central.read('signup')?.open ?? true)) {
      throw new HttpError(403, 'signup_closed', 'ساختن حساب تازه فعلاً بسته است.');
    }
    const phone = requirePhone(body.phone);
    const name = checkMemberName(body.name);
    const homeName = 'homeName' in body ? checkHomeName(body.homeName) : null;
    // Before the password, which takes a moment: a bad code is said at once.
    if ('invite' in body) requireCode(shared, request, 'invite', body.invite);
    limiter.fail(signups);
    const passwordHash = await hashPassword(body.password);
    if (central.findAccountByPhone(phone)) {
      throw new HttpError(409, 'phone_taken', 'با این شماره قبلاً حساب ساخته شده است؛ وارد شوید.');
    }
    const make = () => central.createAccount({ phone, passwordHash, name }, clock.now());
    if ('invite' in body) {
      const { home, member } = join(request, make, body.invite, name);
      return signIn(request, reply, home, member, 'password');
    }
    const { home, member } = makeHome(make, homeName!, name);
    return signIn(request, reply, home, member, 'password');
  });

  api.post('/login', async (request, reply): Promise<SessionInfo> => {
    const body = parseBody(loginBody, request.body);
    const phone = requirePhone(body.phone);
    const both = `login:${phone}:${request.ip}`;
    const address = `login:${request.ip}`;
    assertAllowed(shared, reply, both);
    assertAllowed(shared, reply, address, FAILURES_OF_ADDRESS);
    // Counted before the check, which takes a moment: requests at the same time cannot slip past.
    limiter.fail(both);
    limiter.fail(address);
    const account = central.findAccountByPhone(phone);
    if (!(await isPassword(body.password, account?.passwordHash)) || !account) {
      throw new HttpError(400, 'wrong_password', 'شماره یا رمز درست نیست.');
    }
    limiter.clear(both);
    assertNotBlocked(central.findAccount(account.id));
    const { home, member } = enter(account);
    return signIn(request, reply, home, member, 'password');
  });

  /** For somebody who has an account already; the others sign up with the code. */
  api.post('/join', (request, reply): SessionInfo => {
    assertAllowed(shared, reply, request.ip);
    const { code, name } = parseBody(joinBody, request.body);
    const account = requireAccount(request);
    const { home } = requireCode(shared, request, 'invite', code);
    if (central.getMemberships(account.id).some(({ homeId }) => homeId === home.homeId)) {
      throw new HttpError(409, 'already_member', 'شما همین حالا عضو این خانه هستید.');
    }
    const { member } = join(request, () => account.id, code, checkMemberName(name ?? account.name));
    // An admin who has let this account in may see their own home, but not follow it to the next ones.
    for (const { homeId, memberId } of central.getMemberships(account.id)) homes.get(homeId)?.db.deleteLentSessionsOf(memberId);
    leaveSession(request);
    return signIn(request, reply, home, member, 'password');
  });

  api.get('/account', (request): Account => describeAccount(request));

  /** A member from before the accounts gets one, and keeps their home. */
  api.post('/account', async (request): Promise<Account> => {
    const body = parseBody(loginBody, request.body);
    const { home, member } = request.session!;
    const phone = requirePhone(body.phone);
    const passwordHash = await hashPassword(body.password);
    if (central.findAccountOf(home.homeId, member.id)) throw new HttpError(409, 'has_account', 'این عضو حساب دارد.');
    if (central.findAccountByPhone(phone)) {
      throw new HttpError(409, 'phone_taken', 'با این شماره قبلاً حساب ساخته شده است.');
    }
    central.tx(() => {
      const accountId = central.createAccount({ phone, passwordHash, name: member.name }, clock.now());
      central.addMembership({ accountId, homeId: home.homeId, memberId: member.id }, clock.now());
    });
    return describeAccount(request);
  });

  api.post('/account/password', async (request, reply) => {
    const { password, newPassword } = parseBody(passwordBody, request.body);
    const account = requireAccount(request);
    const { by_code: byCode, created_at: createdAt } = sessionRow(request);
    const isFresh = byCode > 0 && clock.now() - createdAt < NEW_PASSWORD_MS;
    if (password !== undefined || !isFresh) await requirePassword(request, reply, account, password ?? '');
    const passwordHash = await hashPassword(newPassword);
    central.setPassword(account.id, passwordHash);
    // Whoever knew the old one is out; this device stays.
    endAccess(shared, account.id, request.session!.tokenHash);
    return { ok: true };
  });

  api.post('/account/switch', (request, reply): SessionInfo => {
    const { homeId } = parseBody(switchBody, request.body);
    const account = requireAccount(request);
    const membership = central.getMemberships(account.id).find((one) => one.homeId === homeId);
    const found = membership && open(membership);
    if (!found) throw new HttpError(404, 'home_not_found', 'شما عضو چنین خانه‌ای نیستید.');
    leaveSession(request);
    return signIn(request, reply, found.home, found.member, 'password');
  });

  /** One more home, such as that of the parents. */
  api.post('/account/homes', (request, reply): SessionInfo => {
    const name = checkHomeName(parseBody(homeBody, request.body).name);
    const account = requireAccount(request);
    const own = central.getMemberships(account.id).map(open).filter((one) => one?.member.role === 'admin');
    if (own.length >= HOMES_MAX) throw new HttpError(409, 'too_many_homes', 'بیشتر از ۳ خانه نمی‌شود ساخت.');
    const { home, member } = makeHome(() => account.id, name, account.name);
    leaveSession(request);
    return signIn(request, reply, home, member, 'password');
  });

  /** Out of the home that is open now. The last one to leave takes everything along. */
  api.post('/account/leave', (request, reply): SessionInfo => {
    parseBody(emptyBody, request.body);
    const account = requireAccount(request);
    const { home, member } = request.session!;
    leaveHome(home, member);
    const next = enter(account);
    return signIn(request, reply, next.home, next.member, 'password');
  });

  api.delete('/account', async (request, reply) => {
    const { password } = parseBody(deleteBody, request.body);
    const account = requireAccount(request);
    await requirePassword(request, reply, account, password);
    for (const membership of central.getMemberships(account.id)) {
      const found = open(membership);
      if (found) leaveHome(found.home, found.member);
    }
    central.tx(() => central.deleteAccount(account.id));
    clearSessionCookie(shared, reply);
    return { ok: true };
  });

  api.post('/plan/bazaar', async (request, reply): Promise<Account> => {
    const { purchaseToken } = parseBody(purchaseBody, request.body);
    const account = requireAccount(request);
    const key = `purchase:${account.id}`;
    assertAllowed(shared, reply, key);
    limiter.fail(key);
    await billing.claim(purchaseToken, homeOf(request).homeId, account.id);
    limiter.clear(key);
    return describeAccount(request);
  });

  function describeAccount(request: FastifyRequest): Account {
    const { home, member } = request.session!;
    const account = central.findAccountOf(home.homeId, member.id);
    const here = { id: home.homeId, name: home.db.getHome()!.name, role: member.role, current: true };
    const others = (account ? central.getMemberships(account.id) : [])
      .filter(({ homeId }) => homeId !== home.homeId)
      .flatMap((membership) => {
        const found = open(membership);
        return found ? [{ id: found.home.homeId, name: found.home.db.getHome()!.name, role: found.member.role, current: false }] : [];
      });
    const row = central.findHome(home.homeId)!;
    const offer = billing.planOf(row);
    const purchase = row.planSource === 'bazaar' && offer.id !== 'free' ? central.findPurchaseOf(home.homeId) : undefined;
    return {
      phone: account?.phone ?? null,
      homes: [here, ...others],
      plan: {
        ...offer,
        until: offer.id === 'free' ? null : (purchase?.validUntil ?? row.planUntil),
        renews: purchase?.renews ?? false,
        aiLeft: aiLeft(home),
      },
      offers: central.getOffers(),
    };
  }

  function requireAccount(request: FastifyRequest): AccountRow {
    const { home, member } = request.session!;
    const account = central.findAccountOf(home.homeId, member.id);
    if (!account) throw new HttpError(409, 'no_account', 'اول در «حساب من» شماره و رمز بگذارید.');
    return account;
  }

  async function requirePassword(request: FastifyRequest, reply: Parameters<typeof assertAllowed>[1], account: AccountRow, password: string) {
    const key = `password:${account.id}`;
    assertAllowed(shared, reply, key);
    limiter.fail(key);
    if (!(await isPassword(password, account.passwordHash))) {
      throw new HttpError(400, 'wrong_password', 'رمز درست نیست.');
    }
    limiter.clear(key);
    // The session may have ended while the password was checked.
    if (!request.session!.home.db.getSession(request.session!.tokenHash)) throw new HttpError(401, 'unauthenticated', 'وارد نشده‌اید.');
  }

  function open({ homeId, memberId }: Membership): { home: AppContext; member: Member } | undefined {
    const home = homes.get(homeId);
    const member = home?.db.findMember(memberId);
    return home && member && { home, member };
  }

  /** The home the account used last. One that has none left gets a new one. */
  function enter(account: AccountRow): { home: AppContext; member: Member } {
    for (const membership of central.getMemberships(account.id)) {
      const found = open(membership);
      if (found) return found;
    }
    return makeHome(() => account.id, 'خانه‌ی من', account.name);
  }

  function makeHome(getAccountId: () => number, homeName: string, memberName: string) {
    return homes.create(homeName, (home) => {
      const member = addMember(home, memberName, 'admin');
      home.db.addEvent({ memberId: member.id, type: 'home_created', detail: { homeName } }, clock.now());
      central.addMembership({ accountId: getAccountId(), homeId: home.homeId, memberId: member.id }, clock.now());
      return { home, member };
    });
  }

  /** Uses up an invite. The account is made in the same transaction, so that a name that is taken leaves none behind. */
  function join(request: FastifyRequest, getAccountId: () => number, code: string, name: string) {
    const { home, row } = requireCode(shared, request, 'invite', code);
    const member = central.tx(() =>
      home.db.tx(() => {
        const now = clock.now();
        const member = addMember(home, name, 'member');
        home.db.consumeCode(row.id, now);
        home.db.addEvent({ memberId: member.id, type: 'member_joined', detail: {} }, now);
        home.db.bumpRev();
        central.addMembership({ accountId: getAccountId(), homeId: home.homeId, memberId: member.id }, now);
        return member;
      }),
    );
    home.streams.publish();
    return { home, member };
  }

  /** The device goes on in another home; its session here is over. */
  function leaveSession(request: FastifyRequest) {
    const { home, tokenHash } = request.session!;
    home.db.deleteSession(tokenHash);
    home.streams.closeSession(tokenHash);
  }

  function leaveHome(home: AppContext, member: Member) {
    const others = home.db.getMembers().filter(({ id, removed }) => !removed && id !== member.id);
    if (others.length === 0) return homes.remove(home.homeId);
    home.db.tx(() => {
      const now = clock.now();
      // The one who has been here longest takes over.
      if (member.role === 'admin') home.db.makeAdmin(others[0]!.id);
      home.db.removeMember(member.id, now);
      home.db.addEvent({ memberId: member.id, type: 'member_left', detail: {} }, now);
      home.db.bumpRev();
    });
    central.deleteMembership(home.homeId, member.id);
    home.streams.closeMember(member.id);
    home.streams.publish();
  }
}

function requirePhone(typed: string): string {
  const phone = normalizePhone(typed);
  if (!phone) throw new HttpError(400, 'invalid_phone', 'شماره‌ی همراه درست نیست؛ مثل ۰۹۱۲۳۴۵۶۷۸۹.');
  return phone;
}

function checkHomeName(typed: string): string {
  const name = cleanText(typed);
  if (!isValidText(name, HOME_NAME_MAX)) throw new HttpError(400, 'invalid_home_name', 'نام خانه باید ۱ تا ۴۰ نویسه باشد.');
  return name;
}
