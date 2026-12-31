// The sentences of the history, made from the type and detail of an event.
import type { HistoryEvent } from '../../core/api.ts';
import type { Stock } from '../../core/stock.ts';

export const STOCK_LABELS: Record<Stock, string> = { out: 'تمام شده', low: 'رو به اتمام', have: 'داریم' };

export type Part =
  | { kind: 'text'; text: string }
  /** A name or quantity that a member typed. */
  | { kind: 'user'; text: string; strong: boolean }
  | { kind: 'stock'; stock: Stock; text: string };

const text = (value: string): Part => ({ kind: 'text', text: value });
const strong = (value: string): Part => ({ kind: 'user', text: value, strong: true });

export function sentence(event: HistoryEvent): Part[] {
  const member = strong(event.memberName);
  if (event.type === 'member_joined') return [member, text(' به خانه پیوست.')];
  if (event.type === 'member_left') return [member, text(' از خانه رفت.')];
  if (event.type === 'member_removed') {
    return [member, text('، '), strong(event.detail.removedName), text(' را از خانه حذف کرد.')];
  }

  const item = strong(event.itemName);
  const about = (before: string, after: string): Part[] => [member, text(before), item, text(after)];
  const { quantity, wantedBefore, wantedAfter, stockAfter } = event.detail;

  switch (event.type) {
    case 'item_added':
      return about(' ', ' را به فهرست اضافه کرد.');
    case 'item_removed':
      return about(' ', ' را از فهرست برداشت.');
    case 'stock_changed': {
      const listed = !wantedBefore && wantedAfter;
      const unlisted = wantedBefore && !wantedAfter;
      const rest = listed ? ' و به فهرست خرید افزود.' : unlisted ? ' و از فهرست خرید برداشت.' : '.';
      return [
        ...about(' ', ' را '),
        { kind: 'stock', stock: stockAfter, text: `«${STOCK_LABELS[stockAfter]}»` },
        text(` کرد${rest}`),
      ];
    }
    case 'item_bought': {
      const bought = about(' ', ' را خرید');
      if (quantity) bought.push(text(' ('), { kind: 'user', text: quantity, strong: false }, text(')'));
      return [...bought, text('.')];
    }
    case 'purchase_undone':
      return about(' خرید ', ' را برگرداند.');
    case 'item_untracked':
      return about(' ', ' را از خانه برداشت.');
    case 'item_tracked':
      return about(' ', ' را به خانه اضافه کرد.');
    case 'undone':
      return about(' کار قبلی‌اش روی ', ' را برگرداند.');
  }
}
