// What happens around each action on an item: the message, its undo and the focus.
import { type ReactNode, useState } from 'react';
import type { Item, Op, OpResult, Purchase } from '../../core/shapes.ts';
import { displayName, nameKey } from '../../core/normalize.ts';
import type { Stock } from '../../core/stock.ts';
import type { ToastMessage } from './components/Toast.tsx';
import type { Kitchen } from './kitchen/kitchen.ts';
import { Refusal } from './kitchen/refusal.ts';
import { STOCK_LABELS } from './sentences.ts';

/** A request to move the focus to the first of these data-focus places that exists. */
export type FocusRequest = { places: string[] };

export type Flash = { key: string; /** Also bring it into view. */ scroll: boolean };

export type AddInput = { name: string; quantity?: string; note?: string; tracked?: boolean };

/** Where the focus goes after a row leaves a list: the next row, else the heading. */
export type Next = { place: string; focus: string };

const UNDO_MS = 6000;

const Name = ({ children }: { children: string }) => <bdi dir="auto">{children}</bdi>;

export function useActions(kitchen: Kitchen) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  /** The place that offers "go to the last message", after an action by keyboard. */
  const [jumpAt, setJumpAt] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  /** Null when the kitchen refused; the message then says why. */
  function attempt<T>(work: () => T): T | null {
    try {
      return work();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      setToast({ text: error.message });
      return null;
    }
  }

  const perform = (op: Op): OpResult | null => attempt(() => kitchen.perform(op));

  function undo(opId: number, item: Item, after: ReactNode, keyboard: boolean, place: string, focusAt: string) {
    if (!perform({ type: 'undo', opId })) return;
    setToast({ text: after });
    setFlash({ key: nameKey(item.name), scroll: false });
    moveFocus(keyboard, { place, focus: focusAt });
  }

  /** Only for the keyboard: after a tap, the page must not move on its own. */
  function moveFocus(keyboard: boolean, to: Next) {
    setJumpAt(keyboard ? to.place : null);
    if (keyboard) setFocus({ places: [to.focus] });
  }

  /** focusAt: where the keyboard goes when the pressed button disappears with this. Tells whether it worked. */
  function add({ name, quantity = '', note = '', tracked = true }: AddInput, focusAt?: string): boolean {
    const result = perform({ type: 'add', name: displayName(name), quantity, note, tracked });
    if (!result) return false;
    setJumpAt(null);
    if (focusAt) setFocus({ places: [focusAt] });
    const { status, item } = result;
    const listed = status === 'already_wanted';
    setAnnouncement(listed ? '' : `${item.name} به فهرست اضافه شد`);
    if (listed) {
      setToast({
        text: (
          <>
            <Name>{item.name}</Name> از قبل در فهرست است
          </>
        ),
      });
      setFlash({ key: nameKey(item.name), scroll: true });
    }
    return true;
  }

  function undoBuy(purchase: Purchase, keyboard: boolean) {
    if (!perform({ type: 'undoBuy', purchaseId: purchase.id })) return;
    setToast({
      text: (
        <>
          خرید <Name>{purchase.itemName}</Name> برگردانده شد
        </>
      ),
    });
    const key = nameKey(purchase.itemName);
    setFlash({ key, scroll: false });
    moveFocus(keyboard, { place: `row:${key}`, focus: `buy:${key}` });
  }

  function buy(item: Item, keyboard: boolean, next: Next) {
    const purchase = perform({ type: 'buy', itemId: item.id })?.purchase;
    if (!purchase) return;
    setToast({
      text: (
        <>
          <Name>{item.name}</Name> خریده شد
        </>
      ),
      action: { label: 'برگردان', run: (byKeyboard) => undoBuy(purchase, byKeyboard) },
    });
    moveFocus(keyboard, next);
  }

  function remove(item: Item, keyboard: boolean, next: Next) {
    const done = perform({ type: 'remove', itemId: item.id });
    if (!done) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    setToast({
      text: <>{name} از فهرست برداشته شد</>,
      action: {
        label: 'برگردان',
        run: (byKeyboard) => undo(done.opId, item, <>{name} به فهرست برگشت</>, byKeyboard, `row:${key}`, `buy:${key}`),
      },
    });
    moveFocus(keyboard, next);
  }

  function untrack(item: Item, keyboard: boolean, next: Next) {
    const done = perform({ type: 'setTracked', itemId: item.id, tracked: false });
    if (!done) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    setToast({
      duration: UNDO_MS,
      text: (
        <>
          {name} از خانه {item.wanted && 'و فهرست خرید '}برداشته شد
        </>
      ),
      action: {
        label: 'برگردان',
        run: (byKeyboard) => undo(done.opId, item, <>{name} به خانه برگشت</>, byKeyboard, `home:${key}`, `stock:${key}:${item.stock}`),
      },
    });
    moveFocus(keyboard, next);
  }

  function setStock(item: Item, stock: Stock, keyboard: boolean) {
    // Pressing the current state again changes nothing.
    if (stock === item.stock) return;
    const done = perform({ type: 'setStock', itemId: item.id, stock });
    if (!done) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    const label = stock === 'out' ? 'تمام شد' : STOCK_LABELS[stock];
    let effect = '';
    if (stock === 'have') effect = item.wanted ? '، از فهرست برداشته شد' : '';
    else if (!item.wanted) effect = '، به فهرست خرید رفت';
    else if (stock === 'out') effect = '، در فهرست خرید است';
    setToast({
      duration: UNDO_MS,
      text: (
        <>
          {name}: {label}
          {effect}
        </>
      ),
      action: {
        label: 'برگردان',
        run: (byKeyboard) =>
          undo(
            done.opId,
            item,
            <>
              تغییر وضعیت {name} برگردانده شد
              <span className="visually-hidden">؛ دوباره {STOCK_LABELS[item.stock]}</span>
            </>,
            byKeyboard,
            `home:${key}`,
            `stock:${key}:${item.stock}`,
          ),
      },
    });
    setFlash({ key, scroll: false });
    moveFocus(keyboard, { place: `home:${key}`, focus: `stock:${key}:${stock}` });
  }

  return {
    toast,
    setToast,
    flash,
    endFlash: () => setFlash(null),
    focus,
    jumpAt: toast?.action ? jumpAt : null,
    announcement,
    /** A short message without anything to press. */
    explain: (text: string) => setToast({ text }),
    attempt,
    add,
    buy,
    undoBuy,
    remove,
    untrack,
    setStock,
  };
}

export type Actions = ReturnType<typeof useActions>;
