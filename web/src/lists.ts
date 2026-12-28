// Which items each part of the interface shows, and in what order.
import type { Item } from '../../core/api.ts';
import { nameKey } from '../../core/normalize.ts';
import type { Stock } from '../../core/stock.ts';

export const SUGGESTIONS = 5;

/** The order of the groups on the home page. */
export const STOCK_ORDER: readonly Stock[] = ['out', 'low', 'have'];

const collator = new Intl.Collator('fa');

/** Newest request first. */
export function shoppingList(items: Item[]): Item[] {
  return items.filter((item) => item.wanted).sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) || b.id - a.id);
}

/** The tracked items whose name contains the query, in three groups; empty groups are left out. */
export function homeGroups(items: Item[], query = ''): { stock: Stock; items: Item[] }[] {
  const key = nameKey(query);
  const found = items.filter((item) => item.tracked && nameKey(item.name).includes(key));
  return STOCK_ORDER.map((stock) => ({
    stock,
    items: found.filter((item) => item.stock === stock).sort((a, b) => collator.compare(a.name, b.name)),
  })).filter((group) => group.items.length > 0);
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
