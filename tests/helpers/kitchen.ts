import type { Item, Op, PantryEntry } from '../../core/shapes.ts';
import { fromLocal } from '../../core/time.ts';
import type { Tables } from '../../web/src/kitchen/db.ts';
import { createKitchen } from '../../web/src/kitchen/kitchen.ts';

export const TEHRAN = 'Asia/Tehran';
/** A moment in Tehran, in January 2027. */
export const at = (day: number, time: string) => fromLocal(`2027-01-${String(day).padStart(2, '0')}`, time, TEHRAN);
export const START = at(9, '10:00');

/** A kitchen with a clock that only the test moves. */
export function startKitchen({ now = START, tables }: { now?: number; tables?: Tables } = {}) {
  const clock = { time: now };
  let changes = 0;
  const kitchen = createKitchen({ now: () => clock.time, timezone: () => TEHRAN, onChange: () => void changes++, ...(tables && { tables }) });
  return {
    ...kitchen,
    clock,
    changes: () => changes,
    item: (name: string): Item | undefined => kitchen.getState().items.find((item) => item.name === name),
    add: (name: string, more: Partial<Extract<Op, { type: 'add' }>> = {}) => kitchen.perform({ type: 'add', name, ...more }),
    buy: (item: Item) => kitchen.perform({ type: 'buy', itemId: item.id }),
    store: (...entries: PantryEntry[]) => kitchen.putAway(entries),
    history: (onlyPurchases = false) => kitchen.getHistory({ limit: 100, onlyPurchases }),
  };
}
