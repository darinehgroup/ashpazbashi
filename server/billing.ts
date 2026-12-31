import { z } from 'zod';
import type { PlanId, PlanOffer } from '../core/api.ts';
import type { Central, HomeRow } from './central.ts';
import type { Clock } from './clock.ts';
import { HttpError } from './errors.ts';

const HOUR = 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
/** Bazaar may take a while to renew; the home does not lose its plan meanwhile. */
const GRACE_MS = 24 * HOUR;

/** One subscription, as Bazaar tells it. */
type Subscription = { sku: string; validUntil: number; renews: boolean; id: string };

// https://developers.cafebazaar.ir/fa/guidelines/in-app-billing/api/active-subscription
const activeSubscriptions = z.object({
  subscriptions: z.array(
    z.object({
      sku: z.string(),
      validUntilTimestampMsec: z.number(),
      autoRenewing: z.boolean().catch(false),
      linkedSubscriptionToken: z.string().nullish(),
    }),
  ),
});
const refusal = z.object({ error: z.string() });

export type Billing = ReturnType<typeof createBilling>;

type Options = { central: Central; clock: Clock; baseUrl: string; log: { warn(data: object, text: string): void } };

/** The plans of the homes, and the subscriptions in Cafe Bazaar that pay for them. */
export function createBilling({ central, clock, baseUrl, log }: Options) {
  /**
   * The active subscription behind a token of any of its payments, or null when there is none. A purchase is never
   * believed because the app says so: only Bazaar itself knows.
   */
  async function look(token: string): Promise<Subscription | null> {
    const { packageName, apiSecret } = central.read('bazaar') ?? {};
    if (!packageName || !apiSecret) throw new HttpError(409, 'billing_not_configured', 'خرید اشتراک هنوز راه‌اندازی نشده است.');
    const url = `${baseUrl}/applications/${encodeURIComponent(packageName)}/active-subscriptions/${encodeURIComponent(token)}/`;
    let status: number;
    let body: unknown;
    try {
      const response = await fetch(url, {
        headers: { 'CAFEBAZAAR-PISHKHAN-API-SECRET': apiSecret, accept: 'application/json' },
        // The secret must not follow to another address.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      body = await response.json().catch(() => undefined);
    } catch (error) {
      throw unreachable((error as Error).name);
    }
    if (status === 404 && refusal.safeParse(body).data?.error === 'not_found') return null;
    const { data } = activeSubscriptions.safeParse(body);
    // A wrong secret or package is the fault of the owner, not a purchase that is not valid.
    if (status !== 200 || !data) throw unreachable(`HTTP ${status} ${refusal.safeParse(body).data?.error ?? ''}`);
    const now = clock.now();
    const [best] = data.subscriptions
      .filter(({ validUntilTimestampMsec }) => validUntilTimestampMsec > now)
      .sort((a, b) => b.validUntilTimestampMsec - a.validUntilTimestampMsec);
    if (!best) return null;
    const { sku, validUntilTimestampMsec: validUntil, autoRenewing: renews, linkedSubscriptionToken } = best;
    return { sku, validUntil, renews, id: linkedSubscriptionToken || token };
  }

  function unreachable(detail: string) {
    log.warn({ detail }, 'Bazaar did not tell about a purchase');
    return new HttpError(502, 'store_unreachable', 'بازار جواب نداد. خریدتان گم نمی‌شود؛ کمی بعد دوباره امتحان کنید.');
  }

  function offerOf(product: string): PlanOffer | undefined {
    return central.getOffers().find(({ productId }) => productId === product);
  }

  /** Writes down what Bazaar has told, and gives the home its plan. */
  function apply({ sku, validUntil, renews, id }: Subscription, token: string, homeId: number, accountId: number | null) {
    const offer = offerOf(sku);
    if (!offer) {
      log.warn({ product: sku }, 'a product that belongs to no plan');
      throw new HttpError(409, 'unknown_product', 'این اشتراک به هیچ پلنی وصل نیست؛ به پشتیبانی خبر بدهید.');
    }
    central.tx(() => {
      const earlier = central.findPurchase(id);
      if (earlier && earlier.homeId !== homeId) {
        // Who has paid may take it along to another home, but it pays for one only.
        if (accountId === null || earlier.accountId !== accountId) {
          throw new HttpError(409, 'purchase_taken', 'این اشتراک برای خانه‌ی دیگری ثبت شده است.');
        }
        central.movePurchase(id, homeId);
        central.setPlan(earlier.homeId, 'free', null, 'gift');
      }
      central.savePurchase({ subscription: id, token, homeId, accountId, product: sku, validUntil, renews }, clock.now());
      central.setPlan(homeId, offer.id, validUntil + (renews ? GRACE_MS : 0), 'bazaar');
    });
  }

  return {
    /** What the home may use now. */
    planOf(home: Pick<HomeRow, 'plan' | 'planUntil'>): PlanOffer {
      const isOver = home.planUntil !== null && home.planUntil <= clock.now();
      const id: PlanId = isOver ? 'free' : home.plan;
      return central.getOffers().find((offer) => offer.id === id)!;
    },

    /** A purchase that the app has just made, or found in Bazaar. */
    async claim(token: string, homeId: number, accountId: number) {
      const found = await look(token);
      if (!found) throw new HttpError(409, 'purchase_not_valid', 'بازار اشتراک فعالی برای این خرید نشان نمی‌دهد.');
      apply(found, token, homeId, accountId);
    },

    /** Asks about the subscriptions that should have been renewed by now. */
    async renew() {
      const now = clock.now();
      for (const purchase of central.getPurchasesToCheck(now + HOUR, now - HOUR)) {
        const { subscription, token, homeId, accountId } = purchase;
        try {
          const found = await look(token);
          if (found && central.findHome(homeId)) apply(found, token, homeId, accountId);
          // Not renewed although it should be: it is over, unless its last hours still run.
          else central.purchaseChecked(subscription, purchase.validUntil + GRACE_MS > now, now);
        } catch {
          central.purchaseChecked(subscription, true, now);
        }
      }
    },

    /** For the button in the panel: whether the secret and the package are right. */
    async check(): Promise<void> {
      // Bazaar knows no such token, and says so when it knows us.
      await look('ashpazbashi-check');
    },
  };
}
