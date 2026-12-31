// How what is at home is told: where, how much, and until when.
import type { Item } from '../../core/api.ts';
import { amountLabel } from '../../core/amounts.ts';
import { PLACE_LABELS } from '../../core/foods.ts';
import { type Freshness, freshness, type LotState } from '../../core/pantry.ts';
import { expiryLabel } from './format.ts';

/** "یخچال · ۵۰۰ گرم · تا ۳ روز دیگر"; a date that was only guessed says so. */
export function lotLabel({ place, amount, unit, expiresOn, guessed }: LotState, today: string): string {
  return [
    PLACE_LABELS[place],
    amount !== null && unit && amountLabel({ amount, unit }),
    expiresOn && `${guessed ? 'حدوداً ' : ''}${expiryLabel(expiresOn, today)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

const URGENCY: Record<Freshness, number> = { over: 0, soon: 1, fresh: 2 };

/** The worst of the lots; null when none has a date. */
export function urgency(lots: readonly LotState[], today: string): Freshness | null {
  const all = lots.flatMap((lot) => freshness(lot, today) ?? []);
  return all.length ? all.reduce((worst, each) => (URGENCY[each] < URGENCY[worst] ? each : worst)) : null;
}

/** What has to be used first: items with a lot whose day is near or over, the nearest first. */
export function expiring(items: readonly Item[], today: string): { item: Item; day: string }[] {
  return items
    .flatMap((item) => {
      const days = (item.lots ?? []).flatMap((lot) => (['soon', 'over'].includes(freshness(lot, today)!) ? [lot.expiresOn!] : []));
      return item.stock !== 'out' && days.length ? [{ item, day: days.toSorted()[0]! }] : [];
    })
    .sort((a, b) => a.day.localeCompare(b.day));
}
