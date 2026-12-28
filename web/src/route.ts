export type Tab = 'shop' | 'home' | 'more';

/** The pages under "more". */
export type Subpage = 'history' | 'members' | 'device' | 'install' | 'notifications';

export type Route =
  | { name: Tab | Subpage }
  | { name: 'member-code'; id: number }
  | { name: 'setup'; code: string }
  | { name: 'join'; code: string };

export const HISTORY_PATH = '#/more/history';
export const MEMBERS_PATH = '#/more/members';
export const DEVICE_PATH = '#/more/device';
export const INSTALL_PATH = '#/more/install';
export const NOTIFICATIONS_PATH = '#/more/notifications';

/** The page where the admin gets a sign-in code for another member. */
export const memberCodePath = (id: number) => `${MEMBERS_PATH}/${id}`;

export const TAB_PATHS: Record<Tab, string> = { shop: '#/', home: '#/home', more: '#/more' };

export const TAB_TITLES: Record<Tab, string> = { shop: 'خرید', home: 'خانه', more: 'بیشتر' };

/** Anything unknown is the shopping tab. */
export function parseRoute(hash: string): Route {
  if (hash.startsWith('#/setup/')) return { name: 'setup', code: hash.slice('#/setup/'.length) };
  if (hash === TAB_PATHS.home) return { name: 'home' };
  if (hash === TAB_PATHS.more) return { name: 'more' };
  if (hash.startsWith('#/join/')) return { name: 'join', code: hash.slice('#/join/'.length) };
  if (hash === HISTORY_PATH) return { name: 'history' };
  if (hash === MEMBERS_PATH) return { name: 'members' };
  if (hash === DEVICE_PATH) return { name: 'device' };
  if (hash === INSTALL_PATH) return { name: 'install' };
  if (hash === NOTIFICATIONS_PATH) return { name: 'notifications' };
  const member = /^#\/more\/members\/(\d{1,15})$/.exec(hash);
  if (member) return { name: 'member-code', id: Number(member[1]) };
  return { name: 'shop' };
}
