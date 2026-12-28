// Shapes of the JSON the server and the interface exchange.

import type { ActionStatus, ItemChange, ItemEventType, ItemState, Stock } from './stock.ts';

export type Role = 'admin' | 'member';

export type Member = { id: number; name: string; role: Role };

export type Home = { name: string; timezone: string };

/** GET /api/session, and the answer of every way in: POST /api/setup, /api/join and /api/auth/device */
export type SessionInfo = { member: Member; home: Home };

/** Every error response. setupNeeded comes only with the 401 of GET /api/session. */
export type ApiError = { error: string; message: string; setupNeeded?: boolean };

export type CodeStatus = 'valid' | 'used' | 'expired' | 'revoked' | 'invalid';

/** POST /api/codes/check with the kind 'setup', 'invite' or 'device' */
export type CodeCheck = { status: CodeStatus };

export type Invite = { id: number; createdAt: number; expiresAt: number };

/** GET /api/invites: the ones that still work */
export type Invites = { invites: Invite[] };

/** POST /api/invites. The code and the link are never shown again. */
export type NewInvite = { id: number; code: string; link: string; expiresAt: number };

/** POST /api/me/device-code and /api/members/:id/device-code */
export type DeviceCode = { code: string; expiresAt: number };

export type Item = ItemState & {
  id: number;
  name: string;
  updatedAt: number;
  /** Purchases that were not undone; so is lastBoughtAt. */
  buyCount: number;
  lastBoughtAt: number | null;
};

export type Purchase = {
  id: number;
  itemId: number;
  itemName: string;
  buyerId: number;
  boughtAt: number;
  quantity: string;
};

/**
 * GET /api/state. Its ETag is the rev in quotes; sent back as If-None-Match it gives an empty 304
 * while nothing changed. Send it only for a state that was read with the same session.
 */
export type State = {
  /** Grows with every change in the home. */
  rev: number;
  serverTime: number;
  home: Home;
  me: Member;
  /** Removed members are here only for their names. */
  members: (Member & { removed: boolean })[];
  /** Items that are tracked, on the list, or were bought at least once. */
  items: Item[];
  /** Purchases of the last 24 hours that were not undone, newest first, 30 at most. */
  recentPurchases: Purchase[];
};

/**
 * GET /api/stream (server-sent events): the data of every event 'changed'. The first one comes at once
 * and tells the current rev, the next ones come whenever it has grown.
 */
export type Changed = { rev: number };

/** POST /api/ops. opId is a new UUID for each action, and the same one when it is sent again. */
export type OpRequest = { opId: string } & (
  | { type: 'add'; name: string; quantity?: string | undefined; note?: string | undefined; tracked?: boolean | undefined }
  | { type: 'setStock'; itemId: number; stock: Stock }
  | { type: 'remove'; itemId: number }
  | { type: 'setTracked'; itemId: number; tracked: boolean }
  | { type: 'buy'; itemId: number; wantId: string }
  | { type: 'undoBuy'; purchaseId: number }
  | { type: 'undo'; targetOpId: string }
);

export type OpResult = {
  status: ActionStatus | 'already_bought';
  /** The item after the action. */
  item?: Item;
  /** With bought: the new purchase. With already_bought: the earlier one. */
  purchase?: Purchase;
  /** With already_bought: the name of the buyer. */
  by?: string;
};

export type HistoryDetail = ItemChange & {
  itemName: string;
  /** With item_bought and purchase_undone. */
  purchaseId?: number;
  /** These three come with item_bought. */
  voided?: boolean;
  voidedByName?: string | null;
  voidedAt?: number | null;
};

type EventBase = {
  id: number;
  /** Who did it. */
  memberId: number;
  memberName: string;
  at: number;
};

export type ItemEvent = EventBase & { type: ItemEventType; itemId: number; itemName: string; detail: HistoryDetail };

export type MemberEvent = EventBase &
  (
    | { type: 'member_joined'; detail: Record<string, never> }
    /** The detail tells who was removed. */
    | { type: 'member_removed'; detail: { removedId: number; removedName: string } }
  );

export type HistoryEvent = ItemEvent | MemberEvent;

/** GET /api/history, newest first. nextBefore is the before of the next page, null on the last one. */
export type History = { events: HistoryEvent[]; nextBefore: number | null };

export type Channel = 'push' | 'sms';

/**
 * Why nothing arrived. unreachable: no answer from the service, or it is in trouble; gone: no device of the
 * member is connected any more, or for SMS their number was deleted; rejected: the service refused the message.
 */
export type FailureReason = 'unreachable' | 'gone' | 'rejected';

export type NotificationSettings = {
  notifyPush: boolean;
  /** Can be turned on only when SMS is set up and the member has a verified number; else 409. */
  notifySms: boolean;
  quietEnabled: boolean;
  /** Local time of the home as HH:MM. The span may pass midnight; when both are equal it is empty. */
  quietStart: string;
  quietEnd: string;
};

/**
 * GET /api/me/notifications, and the answer of PATCH, which takes any of the NotificationSettings.
 * POST /api/me/phone/verify and DELETE /api/me/phone answer with it too.
 */
export type Notifications = NotificationSettings & {
  /** The applicationServerKey for pushManager.subscribe(). */
  pushKey: string;
  /** Devices of this member that are connected. */
  subscriptionCount: number;
  /** Whether this installation can send SMS at all. */
  smsConfigured: boolean;
  /** The whole number, like 09123456789. Nobody but the member ever gets it. */
  phone: string | null;
  phoneVerified: boolean;
  /** SMS of this member since midnight, news and tests, and how many there may be in a day. */
  smsToday: number;
  smsCap: number;
  /** The latest failure of the last 7 days, unless something got through on the same channel since. */
  lastFailure: { channel: Channel; at: number; reason: FailureReason } | null;
};

/**
 * POST /api/push/subscriptions, also to send the same one again. Exactly these fields: the toJSON() of the
 * browser has one more. DELETE takes only the endpoint. Both answer {ok: true}; for the one other answer see `held`.
 */
export type SubscriptionRequest = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /**
   * The browser had this subscription before. Then it is only confirmed: one that the server no longer
   * has, because the push service let it go or newer devices took its place, is answered with 410 and
   * not taken back.
   */
  held?: boolean;
};

/** POST /api/me/phone with {phone}, in any usual form. From now on, not from the clock of the server. */
export type PhoneCode = {
  /** How long the code still works. */
  expiresInMs: number;
  /** How long to wait before the next one can be asked for. */
  resendInMs: number;
};

/** POST /api/notify/test with {channel: 'push'} or {channel: 'sms'} */
export type TestResult = { ok: true } | { ok: false; reason: FailureReason };

/** The JSON that the push event of the service worker gets. */
export type PushMessage = { title: string; body: string; tag: string; url: string };
