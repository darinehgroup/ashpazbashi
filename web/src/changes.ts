// What a fresh state of the server changed on the screen, for the marker and the announcement.
import type { Item, State } from '../../core/api.ts';
import { nameKey } from '../../core/normalize.ts';

export type Change =
  | { kind: 'added' | 'changed' | 'removed'; key: string; item: Item }
  /** Bought by someone else; the item as it still was on the list. */
  | { kind: 'bought'; key: string; item: Item; purchaseId: number };

/** before and after are what was and will be shown, so what this member did is in both. */
export function diff(before: State, after: State): Change[] {
  const old = new Map(before.items.map((item) => [nameKey(item.name), item]));
  const known = new Set(before.recentPurchases.map((purchase) => purchase.id));
  const changes: Change[] = [];

  for (const item of after.items) {
    const key = nameKey(item.name);
    const earlier = old.get(key);
    old.delete(key);
    if (item.wanted && !earlier?.wanted) changes.push({ kind: 'added', key, item });
    else if (earlier?.wanted && !item.wanted) changes.push(left(key, earlier));
    else if (
      earlier
        ? earlier.stock !== item.stock ||
          earlier.tracked !== item.tracked ||
          earlier.quantity !== item.quantity ||
          earlier.note !== item.note
        : item.tracked
    ) {
      changes.push({ kind: 'changed', key, item });
    }
  }
  // Gone altogether: it left the list and is not tracked.
  for (const [key, item] of old) if (item.wanted || item.tracked) changes.push(left(key, item));
  return changes;

  /** It left the list: bought by another member, or just taken off. */
  function left(key: string, item: Item): Change {
    const purchase = after.recentPurchases.find((other) => !known.has(other.id) && other.itemId === item.id);
    if (purchase && purchase.buyerId !== after.me.id) return { kind: 'bought', key, item, purchaseId: purchase.id };
    return { kind: 'removed', key, item };
  }
}
