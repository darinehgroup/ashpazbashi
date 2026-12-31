import { isDay, TIME_PATTERN } from '../../core/time.ts';

export type Tab = 'today' | 'cook' | 'shop' | 'home';

/** The page of the home and its members, and those under it. */
export type Subpage = 'more' | 'history' | 'members' | 'device' | 'install' | 'notifications' | 'keys' | 'account' | 'subscription';

/** What a new plan starts with; it stays in the address while it is being made, so nothing gets lost. */
export type Draft = { dishes: { recipeId: string; servings: number }[]; day: string | null; time: string | null };

export type Route =
  | { name: Tab | Subpage }
  | { name: 'member-code'; id: number }
  | { name: 'put-away' }
  | { name: 'item'; id: number }
  | { name: 'recipe'; id: string }
  /** The steps one by one, in large letters; servings is null for the number of the recipe. */
  | { name: 'cook-recipe'; id: string; servings: number | null }
  | { name: 'cook-plan'; id: number }
  | { name: 'write-recipe' }
  | { name: 'new-plan'; draft: Draft }
  | { name: 'plan'; id: number }
  | { name: 'edit-plan'; id: number }
  | { name: 'join'; code: string };

export const MORE_PATH = '#/more';
export const HISTORY_PATH = '#/more/history';
export const MEMBERS_PATH = '#/more/members';
export const DEVICE_PATH = '#/more/device';
export const INSTALL_PATH = '#/more/install';
export const NOTIFICATIONS_PATH = '#/more/notifications';
export const KEYS_PATH = '#/more/keys';
export const ACCOUNT_PATH = '#/more/account';
export const SUBSCRIPTION_PATH = '#/more/plan';

export const PUT_AWAY_PATH = '#/home/add';
export const WRITE_RECIPE_PATH = '#/cook/write';
const NEW_PLAN_PATH = '#/cook/new';

/** The page where the admin gets a sign-in code for another member. */
export const memberCodePath = (id: number) => `${MEMBERS_PATH}/${id}`;
export const itemPath = (id: number) => `#/home/item/${id}`;
export const recipePath = (id: string) => `#/cook/recipe/${id}`;
export const planPath = (id: number) => `#/cook/plan/${id}`;
export const editPlanPath = (id: number) => `${planPath(id)}/edit`;
export const cookPlanPath = (id: number) => `${planPath(id)}/start`;
export const cookRecipePath = (id: string, servings?: number) => `${recipePath(id)}/start${servings ? `?for=${servings}` : ''}`;

/** "#/cook/new?dishes=chelo.4,ghormeh-sabzi.4&day=2027-01-02&time=20:00" */
export function newPlanPath({ dishes, day, time }: Partial<Draft> = {}): string {
  const parts = [
    dishes?.length && `dishes=${dishes.map(({ recipeId, servings }) => `${recipeId}.${servings}`).join(',')}`,
    day && `day=${day}`,
    time && `time=${time}`,
  ].filter(Boolean);
  return parts.length ? `${NEW_PLAN_PATH}?${parts.join('&')}` : NEW_PLAN_PATH;
}

function parseDraft(query: string): Draft {
  const params = new URLSearchParams(query);
  const day = params.get('day') ?? '';
  const time = params.get('time') ?? '';
  const dishes = (params.get('dishes') ?? '').split(',').flatMap((text) => {
    const dish = /^([\w-]{1,60})\.(\d{1,2})$/.exec(text);
    return dish && Number(dish[2]) > 0 ? [{ recipeId: dish[1]!, servings: Number(dish[2]) }] : [];
  });
  return { dishes, day: isDay(day) ? day : null, time: TIME_PATTERN.test(time) ? time : null };
}

export const TAB_PATHS: Record<Tab, string> = { today: '#/', cook: '#/cook', shop: '#/shop', home: '#/home' };

export const TAB_TITLES: Record<Tab, string> = { today: 'امروز', cook: 'غذاها', shop: 'فهرست خرید', home: 'آشپزخانه' };

const PAGES: Record<string, Route> = {
  [TAB_PATHS.shop]: { name: 'shop' },
  [TAB_PATHS.home]: { name: 'home' },
  [TAB_PATHS.cook]: { name: 'cook' },
  [MORE_PATH]: { name: 'more' },
  [HISTORY_PATH]: { name: 'history' },
  [MEMBERS_PATH]: { name: 'members' },
  [DEVICE_PATH]: { name: 'device' },
  [INSTALL_PATH]: { name: 'install' },
  [NOTIFICATIONS_PATH]: { name: 'notifications' },
  [KEYS_PATH]: { name: 'keys' },
  [ACCOUNT_PATH]: { name: 'account' },
  [SUBSCRIPTION_PATH]: { name: 'subscription' },
  [PUT_AWAY_PATH]: { name: 'put-away' },
  [WRITE_RECIPE_PATH]: { name: 'write-recipe' },
};

/** Anything unknown is the page of today. */
export function parseRoute(hash: string): Route {
  if (hash.startsWith('#/join/')) return { name: 'join', code: hash.slice('#/join/'.length) };
  if (Object.hasOwn(PAGES, hash)) return PAGES[hash]!;
  if (hash === NEW_PLAN_PATH || hash.startsWith(`${NEW_PLAN_PATH}?`)) {
    return { name: 'new-plan', draft: parseDraft(hash.slice(NEW_PLAN_PATH.length + 1)) };
  }
  const recipe = /^#\/cook\/recipe\/([\w-]{1,60})(\/start(?:\?for=(\d{1,2}))?)?$/.exec(hash);
  if (recipe) {
    const [, id, start, servings] = recipe as unknown as [string, string, string?, string?];
    return start ? { name: 'cook-recipe', id, servings: Number(servings) || null } : { name: 'recipe', id };
  }
  const numbered = /^#\/(more\/members|home\/item|cook\/plan)\/(\d{1,15})(\/edit|\/start)?$/.exec(hash);
  const id = Number(numbered?.[2]);
  if (numbered?.[1] === 'cook/plan') {
    return { name: numbered[3] === '/edit' ? 'edit-plan' : numbered[3] ? 'cook-plan' : 'plan', id };
  }
  if (numbered && !numbered[3]) return { name: numbered[1] === 'home/item' ? 'item' : 'member-code', id };
  return { name: 'today' };
}

type Back = { href: string; label: string };

/** The tab that a page belongs to, none for those of the home and its members, and where its way back leads. */
export function placeOf(route: Exclude<Route, { name: 'join' }>): { tab: Tab | null; back: Back | null } {
  switch (route.name) {
    case 'today':
    case 'shop':
    case 'home':
    case 'cook':
      return { tab: route.name, back: null };
    case 'put-away':
    case 'item':
      return { tab: 'home', back: { href: TAB_PATHS.home, label: 'بازگشت به آشپزخانه' } };
    case 'edit-plan':
    case 'cook-plan':
      return { tab: 'cook', back: { href: planPath(route.id), label: 'بازگشت به برنامه' } };
    case 'cook-recipe':
      return { tab: 'cook', back: { href: recipePath(route.id), label: 'بازگشت به رسپی' } };
    case 'recipe':
    case 'write-recipe':
    case 'new-plan':
    case 'plan':
      return { tab: 'cook', back: { href: TAB_PATHS.cook, label: 'بازگشت به غذاها' } };
    case 'member-code':
      return { tab: null, back: { href: MEMBERS_PATH, label: 'بازگشت به اعضا و دعوت' } };
    case 'more':
      return { tab: null, back: { href: TAB_PATHS.today, label: 'بازگشت به امروز' } };
    default:
      return { tab: null, back: { href: MORE_PATH, label: 'بازگشت به خانه‌ی ما' } };
  }
}
