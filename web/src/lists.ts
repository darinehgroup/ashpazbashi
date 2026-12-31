// Which items each part of the interface shows, and in what order.
import type { Item } from '../../core/api.ts';
import { nameKey } from '../../core/normalize.ts';
import { FOOD_KINDS, type FoodKind, foodKind, type Place, PLACES } from '../../core/foods.ts';
import { usualPlace } from '../../core/pantry.ts';

export const SUGGESTIONS = 5;

const collator = new Intl.Collator('fa');

/** Newest request first. */
export function shoppingList(items: Item[]): Item[] {
  return items.filter((item) => item.wanted).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) || b.id - a.id);
}

/** The same list as one walks through a shop, a kind of thing after the other. */
export function byKind<T extends Pick<Item, 'name'>>(items: readonly T[]): { kind: FoodKind; items: T[] }[] {
  return FOOD_KINDS.map((kind) => ({ kind, items: items.filter(({ name }) => foodKind(name) === kind) })).filter(
    (group) => group.items.length > 0,
  );
}

/** The tracked items whose name contains the query, by their names. */
export function homeItems(items: Item[], query = ''): Item[] {
  const key = nameKey(query);
  return items.filter((item) => item.tracked && nameKey(item.name).includes(key)).sort((a, b) => collator.compare(a.name, b.name));
}

/** Where to look for it: where its lots are, or where such things usually are. */
export function placesOf({ name, stock, lots = [] }: Item): Place[] {
  return stock !== 'out' && lots.length ? PLACES.filter((place) => lots.some((lot) => lot.place === place)) : [usualPlace(name)];
}

/** Earlier items that match what is being typed and are not on the list. */
export function suggestions(items: Item[], query: string): Item[] {
  const key = nameKey(query);
  if (!key) return [];
  const starts = (item: Item) => Number(nameKey(item.name).startsWith(key));
  return items
    .filter((item) => !item.wanted && (item.tracked || item.buyCount > 0) && nameKey(item.name).includes(key))
    .sort(
      (a, b) =>
        starts(b) - starts(a) ||
        b.buyCount - a.buyCount ||
        (b.lastBoughtAt ?? 0) - (a.lastBoughtAt ?? 0) ||
        collator.compare(a.name, b.name),
    )
    .slice(0, SUGGESTIONS);
}
