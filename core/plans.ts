import type { PlanId, PlanOffer } from './api.ts';

export const PLAN_IDS = ['free', 'base', 'pro'] as const satisfies readonly PlanId[];

/** What the owner has not changed in the panel. The products are made in Cafe Bazaar under these names. */
export const DEFAULT_OFFERS: Record<PlanId, PlanOffer> = {
  free: { id: 'free', title: 'رایگان', aiDaily: 2, productId: null, price: '' },
  base: { id: 'base', title: 'پایه', aiDaily: 20, productId: 'ashpazbashi.base.monthly', price: '' },
  pro: { id: 'pro', title: 'آشپزباشی', aiDaily: 100, productId: 'ashpazbashi.pro.monthly', price: '' },
};
