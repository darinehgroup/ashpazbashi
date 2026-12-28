export type Tab = 'shop' | 'home' | 'more';

export type Route = { name: Tab | 'history' } | { name: 'setup'; code: string };

export const HISTORY_PATH = '#/more/history';

export const TAB_PATHS: Record<Tab, string> = { shop: '#/', home: '#/home', more: '#/more' };

export const TAB_TITLES: Record<Tab, string> = { shop: 'خرید', home: 'خانه', more: 'بیشتر' };

/** Anything unknown is the shopping tab. */
export function parseRoute(hash: string): Route {
  if (hash.startsWith('#/setup/')) return { name: 'setup', code: hash.slice('#/setup/'.length) };
  if (hash === TAB_PATHS.home) return { name: 'home' };
  if (hash === TAB_PATHS.more) return { name: 'more' };
  if (hash === HISTORY_PATH) return { name: 'history' };
  return { name: 'shop' };
}
