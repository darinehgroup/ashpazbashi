// The sentences of the history, made from the type and detail of an event.
import type { HistoryEvent } from '../../core/shapes.ts';
import type { Stock } from '../../core/stock.ts';

export const STOCK_LABELS: Record<Stock, string> = { out: 'تمام شده', low: 'رو به اتمام', have: 'داریم' };

export type Part =
  | { kind: 'text'; text: string }
  /** A name or quantity that the user typed. */
  | { kind: 'user'; text: string; strong: boolean }
  | { kind: 'stock'; stock: Stock; text: string };

const text = (value: string): Part => ({ kind: 'text', text: value });
const strong = (value: string): Part => ({ kind: 'user', text: value, strong: true });

export function sentence(event: HistoryEvent): Part[] {
  const item = strong(event.itemName);
  const about = (after: string, before = ''): Part[] => [...(before ? [text(before)] : []), item, text(after)];
  const { quantity, wantedBefore, wantedAfter, stockAfter } = event.detail;

  switch (event.type) {
    case 'item_added':
      return about(' به فهرست اضافه شد.');
    case 'item_removed':
      return about(' از فهرست برداشته شد.');
    case 'stock_changed': {
      const listed = !wantedBefore && wantedAfter;
      const unlisted = wantedBefore && !wantedAfter;
      const rest = listed ? '؛ به فهرست خرید رفت.' : unlisted ? '؛ از فهرست خرید برداشته شد.' : '.';
      return [
        ...about(': '),
        { kind: 'stock', stock: stockAfter, text: STOCK_LABELS[stockAfter] },
        text(rest),
      ];
    }
    case 'item_bought': {
      const bought = about(' خریده شد');
      if (quantity) bought.push(text(' ('), { kind: 'user', text: quantity, strong: false }, text(')'));
      return [...bought, text('.')];
    }
    case 'purchase_undone':
      return about(' برگردانده شد.', 'خرید ');
    case 'item_untracked':
      return about(' از خانه برداشته شد.');
    case 'item_tracked':
      return about(' به خانه اضافه شد.');
    case 'undone':
      return about(' به حال قبل برگشت.');
  }
}
