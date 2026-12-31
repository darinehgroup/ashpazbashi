// Shapes of the JSON the server and the interface exchange.

import type { Unit } from './amounts.ts';
import type { Place } from './foods.ts';
import type { Lot } from './pantry.ts';
import type { NeedReason, NeedStatus, PlanNeed, PlanTask } from './plan.ts';
import type { Need, Recipe, Step } from './recipes.ts';
import type { ActionStatus, ItemChange, ItemEventType, ItemState, Stock } from './stock.ts';

export type Role = 'admin' | 'member';

export type Member = { id: number; name: string; role: Role };

export type Home = { id: number; name: string; timezone: string };

/**
 * GET /api/session, and the answer of every way in: POST /api/signup, /api/login, /api/join, /api/auth/device and
 * /api/account/switch. The token comes only to the app, which has no cookies; it sends it as a Bearer token.
 */
export type SessionInfo = { member: Member; home: Home; token?: string };

/** Every error response. */
export type ApiError = { error: string; message: string };

export type CodeStatus = 'valid' | 'used' | 'expired' | 'revoked' | 'invalid';

/** POST /api/codes/check with the kind 'invite' or 'device'. home is the name of the home of a valid invite. */
export type CodeCheck = { status: CodeStatus; home?: string };

// ---------- Accounts and plans ----------

/** POST /api/signup: a new account, with a home of its own or, with invite, in the home of that code. */
export type SignupRequest = { phone: string; password: string; name: string } & ({ homeName: string } | { invite: string });
export type LoginRequest = { phone: string; password: string };

/** What a home may use. The free one has no end. */
export type PlanId = 'free' | 'base' | 'pro';
export type PlanOffer = {
  id: PlanId;
  title: string;
  /** How many requests the home can make to the AI in a day. */
  aiDaily: number;
  /** The subscription in Cafe Bazaar; null for the free plan, or while nothing is on sale. */
  productId: string | null;
  /** What it costs, in words; the app asks Bazaar itself. */
  price: string;
};

/** GET /api/account */
export type Account = {
  /** Null for a member from before the accounts, who has none yet: see POST /api/account. */
  phone: string | null;
  homes: { id: number; name: string; role: Role; current: boolean }[];
  plan: PlanOffer & {
    /** Null when it does not end. */
    until: number | null;
    renews: boolean;
    /** How many more requests the home can make to the AI today. */
    aiLeft: number;
  };
  offers: PlanOffer[];
};

/** POST /api/plan/bazaar with what the app got from Bazaar. Answers with the Account. */
export type BazaarPurchase = { productId: string; purchaseToken: string };

/** POST /api/device, at each start and now and then while the app is open. id is a UUID made by the device. */
export type DeviceKind = 'web' | 'pwa' | 'android';
export type DeviceReport = { id: string; kind: DeviceKind; version: string };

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
  /** What of it is at home and where; missing when nobody has recorded that. */
  lots?: Lot[];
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
    | { type: 'member_left'; detail: Record<string, never> }
    /** The detail tells who was removed. */
    | { type: 'member_removed'; detail: { removedId: number; removedName: string } }
  );

export type HistoryEvent = ItemEvent | MemberEvent;

/** GET /api/history, newest first. nextBefore is the before of the next page, null on the last one. */
export type History = { events: HistoryEvent[]; nextBefore: number | null };

/**
 * Why nothing arrived. unreachable: no answer from the service, or it is in trouble; gone: no device of the
 * member is connected any more; rejected: the service refused the message.
 */
export type FailureReason = 'unreachable' | 'gone' | 'rejected';

export type NotificationSettings = {
  notifyPush: boolean;
  quietEnabled: boolean;
  /** Local time of the home as HH:MM. The span may pass midnight; when both are equal it is empty. */
  quietStart: string;
  quietEnd: string;
};

/** GET /api/me/notifications, and the answer of PATCH, which takes any of the NotificationSettings. */
export type Notifications = NotificationSettings & {
  /** The applicationServerKey for pushManager.subscribe(). */
  pushKey: string;
  /** Devices of this member that are connected. */
  subscriptionCount: number;
  /** The latest failure of the last 7 days, unless something got through since. */
  lastFailure: { at: number; reason: FailureReason } | null;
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

/** POST /api/notify/test */
export type TestResult = { ok: true } | { ok: false; reason: FailureReason };

/** The JSON that the push event of the service worker gets. url is an address inside the program. */
export type PushMessage = { title: string; body: string; tag: string; url: string };

// ---------- The pantry ----------

/** One thing to put away. Without a place or a date the server takes the usual ones of that food. */
export type PantryEntry = {
  name: string;
  place?: Place | undefined;
  amount?: number | null | undefined;
  unit?: Unit | null | undefined;
  /** The last good day as YYYY-MM-DD; null for "it does not matter". */
  expiresOn?: string | null | undefined;
};

/** POST /api/pantry. requestId is a new UUID, and the same one when it is sent again. */
export type PantryRequest = { requestId: string; entries: PantryEntry[] };
export type PantryResult = {
  items: Item[];
  /** Names that were on the shopping list and now count as bought. */
  bought: string[];
};

/** PATCH /api/lots/:id. Both of amount and unit, or none. Answers with the Item. */
export type LotChange = Partial<Pick<PantryEntry, 'place' | 'amount' | 'unit' | 'expiresOn'>>;

/** DELETE /api/lots/:id with {finished}: true when it was used up, false when it was only a mistake. */
export type LotEnd = { finished: boolean };

/** GET /api/ai */
export type AiStatus = {
  /** Whether this installation is connected to an AI at all. */
  configured: boolean;
  /** How many more requests the home can make today. */
  left: number;
};

/** POST /api/pantry/scan: photos of a shopping bag, a shelf or a receipt, as base64 without a prefix. */
export type ScanRequest = { images: { type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }[] };

/** Only a proposal: nothing is stored before the member has looked at it. */
export type ScanResult = {
  entries: (Required<PantryEntry> & {
    /** The AI could not read it well. */
    unsure: boolean;
    /** The date is a guess from the kind of food. */
    guessed: boolean;
    /** It is on the shopping list, so putting it away counts as buying it. */
    listed: boolean;
  })[];
};

// ---------- Recipes ----------

/** GET /api/recipes: enough to search and choose. */
export type RecipeCard = Omit<Recipe, 'needs' | 'steps'> & {
  /** How long the cook is busy, and how long it takes from the first step to the table. */
  handsMinutes: number;
  totalMinutes: number;
  /** Things to buy first, and things only a look can tell. */
  missing: number;
  /** Things at home that will not keep much longer and that this uses. */
  rescues: string[];
  /** The names of what goes in, for the search. */
  foods: string[];
  /** Written by the home itself. */
  own: boolean;
};
export type Recipes = { recipes: RecipeCard[] };

/** GET /api/recipes/:id */
export type RecipePage = {
  recipe: Recipe;
  own: boolean;
  handsMinutes: number;
  totalMinutes: number;
  /** In the order of recipe.needs. */
  stock: { status: NeedStatus; reason: NeedReason | null; listed: boolean }[];
  /** The recipes that go well with it. */
  with: { id: string; name: string }[];
};

/** POST /api/recipes: a recipe of the home. Answers with {id}. */
export type RecipeInput = Omit<Recipe, 'id' | 'with' | 'needs' | 'steps' | 'about'> & {
  about?: string | undefined;
  needs: Need[];
  steps: (Omit<Step, 'part' | 'oven'> & { part?: string | undefined; oven?: boolean | undefined })[];
};

/** POST /api/recipes/write: the AI writes one down from a wish or a pasted text. Nothing is stored. */
export type RecipeWish = { text: string };
export type RecipeDraft = { recipe: RecipeInput };

// ---------- Meals ----------

export type DishChoice = { recipeId: string; servings: number };

/** POST /api/plans/preview: day as YYYY-MM-DD and time as HH:MM, both local to the home. */
export type PlanRequest = {
  dishes: DishChoice[];
  day: string;
  time: string;
  /** The plan that this one takes the place of. */
  replaces?: number | undefined;
};

export type PlannedDish = { recipeId: string; name: string; servings: number };

export type PlanPreview = {
  dishes: PlannedDish[];
  serveAt: number;
  needs: PlanNeed[];
  tasks: PlanTask[];
  late: boolean;
  soonest: number | null;
};

/**
 * POST /api/plans. buy has the keys of the needs that go on the shopping list; without it everything goes
 * there that is missing. Answers with the Plan.
 */
export type NewPlan = PlanRequest & { requestId: string; title?: string | undefined; buy?: string[] | undefined };

export type PlanStatus = 'open' | 'cooked' | 'cancelled';

export type PlanCard = {
  id: number;
  title: string;
  serveAt: number;
  status: PlanStatus;
  dishes: PlannedDish[];
  madeBy: number;
  /** What still has to be bought, and by when the first of it. */
  toBuy: number;
  buyBy: number | null;
  /** The next step that is not ticked. */
  next: { text: string; startsAt: number } | null;
};

/** GET /api/plans: the open ones, the next meal first, and the last few that are over. */
export type Plans = { plans: PlanCard[] };

/** GET /api/plans/:id */
export type Plan = PlanCard & {
  /** Looked up again at every request. */
  needs: (PlanNeed & {
    /** This plan has put it on the shopping list. */
    added: boolean;
  })[];
  tasks: (PlanTask & { doneAt: number | null; doneBy: number | null })[];
};

/** POST /api/plans/:id/tasks with {key, done}, and POST /api/plans/:id/end with {status: 'cooked' | 'cancelled'} */
export type TaskTick = { key: string; done: boolean };

/** POST /api/plans/ask with {text}, like "فردا ظهر برای ۶ نفر قورمه‌سبزی و سالاد". Nothing is stored. */
export type PlanWish = {
  dishes: PlannedDish[];
  /** Null when the text does not tell. */
  day: string | null;
  time: string | null;
  /** Dishes that were asked for and are not in the recipe bank. */
  unknown: string[];
  /** Asked for ideas, the AI chose the dishes itself, and says why. */
  note: string;
};

// ---------- Access from outside ----------

export type AccessKey = { id: number; name: string; createdAt: number; lastUsedAt: number | null };

/** GET /api/me/keys: the ones of this member. url is where an MCP client connects. */
export type AccessKeys = { url: string; keys: AccessKey[] };

/** POST /api/me/keys with {name}. The key is never shown again. */
export type NewAccessKey = AccessKey & { key: string };
