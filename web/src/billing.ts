// Buying a plan. Only the app from Cafe Bazaar can: a small plugin of ours (android/) speaks with Bazaar there. What
// it gives back is only a token; the server asks Bazaar itself whether it was paid.
import type { Account } from '../../core/api.ts';
import { call, STORE_TIMEOUT_MS, type Result } from './api.ts';
import { isApp } from './native.ts';

type Bought = { productId: string; purchaseToken: string };
type Plugin = {
  prices(options: { productIds: string[] }): Promise<{ prices: { productId: string; price: string }[] }>;
  subscribe(options: { productId: string }): Promise<Bought>;
  owned(): Promise<{ purchases: Bought[] }>;
};

/**
 * BazaarPlugin.kt. Only the app loads this part. In an object, because a plugin answers to every name, also to the
 * "then" that a promise would ask it for.
 */
async function load(): Promise<{ bazaar: Plugin }> {
  const { registerPlugin } = await import('@capacitor/core');
  return { bazaar: registerPlugin<Plugin>('Bazaar') };
}
let loaded: ReturnType<typeof load> | undefined;
const getBazaar = () => (loaded ??= load());

export const canBuy = () => isApp;

/** The prices as Bazaar shows them; nothing while it cannot be asked. */
export async function readPrices(productIds: string[]): Promise<Map<string, string>> {
  try {
    const { bazaar } = await getBazaar();
    const { prices } = await bazaar.prices({ productIds });
    return new Map(prices.map(({ productId, price }) => [productId, price]));
  } catch {
    return new Map();
  }
}

export type Purchase = Result<Account> | { ok: false; cancelled: true } | { ok: false; store: string };

const STORE_PROBLEMS: Record<string, string> = {
  missing: 'برای خرید، اپ بازار باید روی گوشی نصب و به‌روز باشد.',
  failed: 'خرید انجام نشد. دوباره امتحان کنید؛ اگر پولی کم شده باشد، «بازیابی خرید» را بزنید.',
};

const tellServer = (bought: Bought) => call<Account>('/api/plan/bazaar', bought, undefined, undefined, STORE_TIMEOUT_MS);

export async function buy(productId: string): Promise<Purchase> {
  let bought: Bought;
  try {
    const { bazaar } = await getBazaar();
    bought = await bazaar.subscribe({ productId });
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    return code === 'cancelled' ? { ok: false, cancelled: true } : { ok: false, store: STORE_PROBLEMS[code] ?? STORE_PROBLEMS.failed! };
  }
  return tellServer(bought);
}

/** A subscription that this account of Bazaar has and the server does not know of, such as after a lost answer. */
export async function restore(): Promise<Purchase | null> {
  let purchases: Bought[];
  try {
    const { bazaar } = await getBazaar();
    ({ purchases } = await bazaar.owned());
  } catch (error) {
    return { ok: false, store: STORE_PROBLEMS[(error as { code?: string }).code ?? ''] ?? STORE_PROBLEMS.failed! };
  }
  let last: Purchase | null = null;
  for (const bought of purchases) {
    last = await tellServer(bought);
    if (last.ok) return last;
  }
  return last;
}
