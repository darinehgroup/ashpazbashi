// What happens around each action on an item: the message, its undo, the error and the focus.
import { type ReactNode, useEffect, useState } from 'react';
import type { Item, OpResult, Purchase } from '../../core/api.ts';
import { displayName, nameKey } from '../../core/normalize.ts';
import type { Stock } from '../../core/stock.ts';
import type { ToastMessage } from './components/Toast.tsx';
import { cut } from './net.ts';
import { STOCK_LABELS } from './sentences.ts';
import { type Command, type QueueEvent, type Sent, type Store } from './store.ts';

export type Problem = {
  /** nameKey of the item it is about. */
  key: string;
  text: ReactNode;
  retry?: () => void;
};

/** A request to move the focus to the first of these data-focus places that exists. */
export type FocusRequest = { places: string[] };

export type Flash = { key: string; /** Also bring it into view. */ scroll: boolean };

export type AddInput = { name: string; quantity?: string; note?: string; tracked?: boolean };

/** Where the focus goes after a row leaves a list: the next row, else the heading. */
export type Next = { place: string; focus: string };

const UNDO_MS = 6000;

export const NEEDS_NET = 'این کار اینترنت می‌خواهد';
/** For what builds on an item that the server does not have yet. */
export const SEND_FIRST = 'اول باید فرستاده شود. با وصل شدن، «خریدم» روشن می‌شود.';
const QUEUE_FULL = 'صف ارسال پر است. بعد از وصل شدن دوباره امتحان کنید.';

// The server refuses these for good, so there is nothing to try again.
const REFUSALS = new Set(['cannot_undo', 'too_late', 'already_undone']);

function itemName(command: Command): string {
  if (command.type === 'add') return command.name;
  if (command.type === 'undoBuy') return command.purchase.itemName;
  return command.type === 'undo' ? command.before.name : command.item.name;
}

const Name = ({ children }: { children: string }) => <bdi dir="auto">{children}</bdi>;

export function useActions(store: Store) {
  const [toast, setToast] = useState<(ToastMessage & { opId?: string }) | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  /** The place that offers "go to the last message", after an action by keyboard. */
  const [jumpAt, setJumpAt] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  function clearToast(opId: string) {
    setToast((shown) => (shown?.opId === opId ? null : shown));
  }

  const heldBuy = (opId: string, name: string) => ({
    opId,
    text: (
      <>
        خرید «<Name>{name}</Name>» با وصل شدن فرستاده می‌شود.
      </>
    ),
  });

  // "add" and "buy" answer here, whether they were tapped just now or before the app was closed.
  function queueEvent(event: QueueEvent) {
    const { queued } = event;
    const key = nameKey(queued.type === 'add' ? queued.name : queued.itemName);
    if (event.kind === 'held') {
      if (queued.type === 'buy') setToast(heldBuy(queued.opId, queued.itemName));
      return;
    }
    if (event.kind === 'rejected') {
      clearToast(queued.opId);
      // A buy puts its item back in the list.
      if (queued.type === 'buy') setFlash({ key, scroll: false });
      return;
    }
    const { result } = event;
    if (queued.type === 'add') {
      if (result.status !== 'already_wanted') return;
      setToast({
        text: (
          <>
            <Name>{result.item!.name}</Name> از قبل در فهرست است
          </>
        ),
      });
      setFlash({ key: nameKey(result.item!.name), scroll: true });
      return;
    }
    if (result.status === 'not_wanted') setToast({ text: 'این قلم دیگر در فهرست نبود' });
    if (result.status !== 'already_bought') return;
    // Bought by this member on another device: nothing to tell.
    if (result.purchase!.buyerId === queued.buyerId) return clearToast(queued.opId);
    setToast({
      text: (
        <>
          قبلاً توسط <Name>{result.by!}</Name> خریده شد
        </>
      ),
    });
  }

  useEffect(() => store.onQueue(queueEvent), []);

  /** Whether this cannot be done now; if so, says why. */
  function refused(item?: { id: number; name: string }): boolean {
    let why = cut() ? NEEDS_NET : '';
    if (!why && item && item.id < 0 && store.getSnapshot().waiting.items.has(nameKey(item.name))) why = SEND_FIRST;
    if (why) setToast({ text: why });
    return why !== '';
  }

  function follow(sent: Sent, key: string, failText: ReactNode, done: (result: OpResult) => void) {
    void sent.done.then((outcome) => {
      if (outcome.kind === 'done') return done(outcome.result);
      clearToast(sent.opId);
      // 'rejected' is only for the queue, which tells through queueEvent.
      if (outcome.kind !== 'failed') return;
      const { status, error, message } = outcome.failure;
      // A 401 has already taken the app to the signed-out screen.
      if (status === 401) return;
      if (REFUSALS.has(error)) setToast({ text: message });
      else if (status === 0 || status >= 500) {
        setProblem({
          key,
          text: failText,
          retry: () => {
            setProblem(null);
            follow(outcome.retry(), key, failText, done);
          },
        });
      } else setProblem({ key, text: message });
    });
  }

  /** A newer change of the same item: trying the failed one again would now undo this one. */
  function newer(key: string) {
    setProblem((shown) => (shown?.key === key ? null : shown));
  }

  function send(command: Command, failText: ReactNode, done: (result: OpResult) => void = () => {}): Sent {
    const key = nameKey(itemName(command));
    newer(key);
    const sent = store.send(command);
    follow(sent, key, failText, done);
    return sent;
  }

  const notSaved = (name: string) => (
    <>
      تغییر <Name>{name}</Name> ذخیره نشد. دوباره امتحان کنید.
    </>
  );

  function undo(opId: string, before: Item, after: ReactNode, keyboard: boolean, place: string, focusAt: string) {
    if (refused()) return;
    send({ type: 'undo', targetOpId: opId, before }, notSaved(before.name), () => setToast({ text: after }));
    setFlash({ key: nameKey(before.name), scroll: false });
    moveFocus(keyboard, { place, focus: focusAt });
  }

  /** Only for the keyboard: after a tap, the page must not move on its own. */
  function moveFocus(keyboard: boolean, to: Next) {
    setJumpAt(keyboard ? to.place : null);
    if (keyboard) setFocus({ places: [to.focus] });
  }

  /** focusAt: where the keyboard goes when the pressed button disappears with this. */
  function add({ name, quantity = '', note = '', tracked = true }: AddInput, focusAt?: string): boolean {
    if (store.queueFull()) {
      setToast({ text: QUEUE_FULL });
      return false;
    }
    const shown = displayName(name);
    const key = nameKey(shown);
    const listed = store.getSnapshot().state?.items.some((item) => item.wanted && nameKey(item.name) === key);
    setJumpAt(null);
    if (focusAt) setFocus({ places: [focusAt] });
    setAnnouncement(listed ? '' : `${shown} به فهرست اضافه شد`);
    newer(key);
    store.send({ type: 'add', name: shown, quantity, note, tracked });
    return true;
  }

  function undoBuy(purchase: Purchase, keyboard: boolean) {
    if (refused()) return;
    const name = <Name>{purchase.itemName}</Name>;
    send({ type: 'undoBuy', purchase }, notSaved(purchase.itemName), () =>
      setToast({ text: <>خرید {name} برگردانده شد</> }),
    );
    const key = nameKey(purchase.itemName);
    setFlash({ key, scroll: false });
    moveFocus(keyboard, { place: `row:${key}`, focus: `buy:${key}` });
  }

  function buy(item: Item, keyboard: boolean, next: Next) {
    if (store.queueFull()) return setToast({ text: QUEUE_FULL });
    newer(nameKey(item.name));
    const sent = store.send({ type: 'buy', item });
    setToast(
      sent.held
        ? heldBuy(sent.opId, item.name)
        : {
            opId: sent.opId,
            text: (
              <>
                <Name>{item.name}</Name> خریده شد
              </>
            ),
            action: { label: 'برگردان', run: (byKeyboard) => undoBuy(sent.purchase!, byKeyboard) },
          },
    );
    moveFocus(keyboard, next);
  }

  function remove(item: Item, keyboard: boolean, next: Next) {
    if (refused(item)) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    const sent = send({ type: 'remove', item }, notSaved(item.name));
    setToast({
      opId: sent.opId,
      text: <>{name} از فهرست برداشته شد</>,
      action: {
        label: 'برگردان',
        run: (byKeyboard) =>
          undo(sent.opId, item, <>{name} به فهرست برگشت</>, byKeyboard, `row:${key}`, `buy:${key}`),
      },
    });
    moveFocus(keyboard, next);
  }

  function untrack(item: Item, keyboard: boolean, next: Next) {
    if (refused(item)) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    const sent = send({ type: 'untrack', item }, notSaved(item.name));
    setToast({
      opId: sent.opId,
      duration: UNDO_MS,
      text: (
        <>
          {name} از خانه {item.wanted && 'و فهرست خرید '}برداشته شد
        </>
      ),
      action: {
        label: 'برگردان',
        run: (byKeyboard) =>
          undo(sent.opId, item, <>{name} به خانه برگشت</>, byKeyboard, `home:${key}`, `stock:${key}:${item.stock}`),
      },
    });
    moveFocus(keyboard, next);
  }

  function setStock(item: Item, stock: Stock, keyboard: boolean) {
    // Pressing the current state again changes nothing.
    if (stock === item.stock || refused(item)) return;
    const name = <Name>{item.name}</Name>;
    const key = nameKey(item.name);
    const sent = send({ type: 'setStock', item, stock }, notSaved(item.name));
    const label = stock === 'out' ? 'تمام شد' : STOCK_LABELS[stock];
    let effect = '';
    if (stock === 'have') effect = item.wanted ? '، از فهرست برداشته شد' : '';
    else if (!item.wanted) effect = '، به فهرست خرید رفت';
    else if (stock === 'out') effect = '، در فهرست خرید است';
    setToast({
      opId: sent.opId,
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
            sent.opId,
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
    problem,
    dismissProblem: () => setProblem(null),
    flash,
    endFlash: () => setFlash(null),
    focus,
    jumpAt: toast?.action ? jumpAt : null,
    announcement,
    add,
    /** Says why a button does nothing. */
    explain: (text: string) => setToast({ text }),
    buy,
    undoBuy,
    remove,
    untrack,
    setStock,
  };
}

export type Actions = ReturnType<typeof useActions>;
