// The rules of an item: what each action does to it. Pure, so the interface can use it too, to show
// a change before the server has answered.
//
// Two rules hold for every state:
// a) A tracked item that is low or out is always on the shopping list.
// b) An item that is not tracked always has the stock 'have', which then means nothing.

export type Stock = 'have' | 'low' | 'out';

export type ItemState = {
  stock: Stock;
  /** Whether the item belongs to the home page. */
  tracked: boolean;
  /** Whether the item is on the shopping list. */
  wanted: boolean;
  /** New each time the item comes on the list; null when it is not on it. */
  wantId: string | null;
  /** Empty when there is none, and always when the item is not on the list. */
  quantity: string;
  note: string;
  /** Who last put the item on the list, and when. */
  addedBy: number | null;
  addedAt: number | null;
};

/** An item nobody has added yet, and what undoing its creation leaves behind. */
export const NEW_ITEM: ItemState = {
  stock: 'have',
  tracked: false,
  wanted: false,
  wantId: null,
  quantity: '',
  note: '',
  addedBy: null,
  addedAt: null,
};

/** What a purchase remembers of the item, to put it back on the list. */
export type BoughtState = { stock: Stock; wantId: string; quantity: string; note: string; addedBy: number | null };

export type Action =
  | { type: 'add'; quantity: string; note: string; tracked: boolean }
  | { type: 'setStock'; stock: Stock }
  | { type: 'remove' }
  | { type: 'setTracked'; tracked: boolean }
  | { type: 'buy'; wantId: string }
  | { type: 'undoBuy'; bought: BoughtState }
  | { type: 'undo'; to: ItemState };

/** Who acts and when; wantId is a new random UUID, used only if the item comes on the list. */
export type Actor = { memberId: number; now: number; wantId: string };

export type ItemEventType =
  | 'item_added'
  | 'item_removed'
  | 'stock_changed'
  | 'item_bought'
  | 'purchase_undone'
  | 'item_untracked'
  | 'item_tracked'
  | 'undone';

export type ItemChange = {
  wantedBefore: boolean;
  wantedAfter: boolean;
  stockBefore: Stock;
  stockAfter: Stock;
  quantity?: string;
};

export type ActionStatus = 'added' | 'already_wanted' | 'changed' | 'unchanged' | 'bought' | 'not_wanted' | 'undone';

export type Outcome = {
  /** 'not_tracked' refuses the action: only a tracked item has a stock to set. */
  status: ActionStatus | 'not_tracked';
  next: ItemState;
  /** An action makes one event at most, also when it changes both the stock and the list. */
  event: { type: ItemEventType; detail: ItemChange } | null;
};

export function applyAction(item: ItemState, action: Action, actor: Actor): Outcome {
  switch (action.type) {
    case 'add': {
      const tracked = item.tracked || action.tracked;
      const stock = tracked && !item.tracked ? 'out' : item.stock;
      if (!item.wanted) {
        const { quantity, note } = action;
        return changed('added', 'item_added', item, { ...item, ...request(actor), tracked, stock, quantity, note });
      }
      const next = {
        ...item,
        tracked,
        stock,
        quantity: action.quantity || item.quantity,
        note: action.note || item.note,
      };
      // A new quantity or note alone is not an event.
      if (tracked === item.tracked) return { status: 'already_wanted', next, event: null };
      return changed('already_wanted', 'item_tracked', item, next);
    }

    case 'setStock': {
      const { stock } = action;
      if (!item.tracked) return { status: 'not_tracked', next: item, event: null };
      if (stock === item.stock) return unchanged(item);
      if (stock === 'have') return changed('changed', 'stock_changed', item, offList(item));
      return changed('changed', 'stock_changed', item, { ...item, ...(item.wanted ? {} : request(actor)), stock });
    }

    case 'remove':
      if (!item.wanted) return unchanged(item);
      return changed('changed', 'item_removed', item, offList(item));

    case 'setTracked':
      if (action.tracked) {
        if (item.tracked) return unchanged(item);
        return changed('changed', 'item_tracked', item, { ...item, tracked: true, stock: 'have' });
      }
      if (!item.tracked && !item.wanted) return unchanged(item);
      return changed('changed', 'item_untracked', item, { ...offList(item), tracked: false });

    case 'buy':
      if (!item.wanted || item.wantId !== action.wantId) return { status: 'not_wanted', next: item, event: null };
      return changed('bought', 'item_bought', item, offList(item));

    case 'undoBuy': {
      const { stock, ...bought } = action.bought;
      // When the item is on the list again, only the purchase is undone.
      const next = item.wanted ? item : { ...item, ...bought, wanted: true, stock: item.tracked ? stock : 'have' };
      return changed('undone', 'purchase_undone', item, next, bought.quantity);
    }

    case 'undo':
      if (sameState(item, action.to)) return unchanged(item);
      return changed('undone', 'undone', item, action.to);
  }
}

export function sameState(a: ItemState, b: ItemState): boolean {
  return (Object.keys(NEW_ITEM) as (keyof ItemState)[]).every((key) => a[key] === b[key]);
}

function request({ memberId, now, wantId }: Actor) {
  return { wanted: true, wantId, addedBy: memberId, addedAt: now };
}

/** Whatever takes an item off the list also leaves it at 'have'; anything else would break rule a. */
function offList(item: ItemState): ItemState {
  return { ...item, stock: 'have', wanted: false, wantId: null, quantity: '', note: '' };
}

function unchanged(item: ItemState): Outcome {
  return { status: 'unchanged', next: item, event: null };
}

function changed(
  status: ActionStatus,
  type: ItemEventType,
  before: ItemState,
  next: ItemState,
  quantity = next.quantity || before.quantity,
): Outcome {
  const detail: ItemChange = {
    wantedBefore: before.wanted,
    wantedAfter: next.wanted,
    stockBefore: before.stock,
    stockAfter: next.stock,
  };
  if (quantity) detail.quantity = quantity;
  return { status, next, event: { type, detail } };
}
