import type { Op, OpResult } from '../../../core/shapes.ts';
import { parseAmount } from '../../../core/amounts.ts';
import { foodOf } from '../../../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../../../core/normalize.ts';
import { guessExpiry, type LotState, usualPlace } from '../../../core/pantry.ts';
import { localDay } from '../../../core/quiet.ts';
import { type Action, applyAction, type ItemState, sameState } from '../../../core/stock.ts';
import { cleanText, isValidText, NOTE_MAX, QUANTITY_MAX } from '../../../core/text.ts';
import { DAY } from '../../../core/time.ts';
import { uuid } from '../uuid.ts';
import type { Cause, Db, ItemRow } from './db.ts';
import { Refusal } from './refusal.ts';

export const UNDO_BUY_MS = DAY;
/** Only what a message on the screen still offers can be undone. */
const UNDOS_MAX = 20;

/** What an action left behind, and what was there before; it can be undone as long as nothing else has changed the item. */
type Done = { after: ItemRow; before: ItemState };

export type Tools = {
  db: Db;
  now(): number;
  /** Of this device; a function, because it travels. */
  timezone(): string;
  undos: Map<number, Done>;
};

const UNDOABLE: ReadonlySet<Op['type']> = new Set(['add', 'setStock', 'remove', 'setTracked']);

/**
 * Does one operation on an item. Call it inside a transaction, where an error undoes everything. A purchase may say
 * what was brought home, or null when the caller stores that; otherwise the quantity on the list and the kind of
 * food tell it.
 */
export function performOp(tools: Tools, op: Op, options: { lot?: LotState | null } = {}): OpResult {
  const { db, undos } = tools;
  const now = tools.now();
  const opId = db.nextId();
  const { item, action } = resolve(tools, op, now);
  const { status, next, event } = applyAction(item.state, action, { now, wantId: uuid() });
  if (status === 'not_tracked') throw new Refusal('not_tracked', 'این قلم در خانه پیگیری نمی‌شود و وضعیت ندارد.');

  if (!sameState(item.state, next)) db.updateItem(item.id, next, now);

  let purchaseId: number | undefined;
  if (op.type === 'undoBuy') {
    purchaseId = op.purchaseId;
    db.voidPurchase(purchaseId);
    db.undoLots(`purchase:${purchaseId}`, `op:${opId}`, now);
  }
  if (status === 'bought') {
    const { stock, wantId, quantity, note } = item.state;
    purchaseId = db.createPurchase(item.id, { stock, wantId: wantId!, quantity, note }, now);
    putAway(purchaseId);
  }
  if (op.type === 'undo') db.undoLots(`op:${op.opId}`, `op:${opId}`, now);
  // What is out, or does not belong to the home any more, has nothing left to keep.
  if (next.stock === 'out' || !next.tracked) db.endLotsOf(item.id, `op:${opId}`, now);
  if (event) {
    db.addEvent({ at: now, itemId: item.id, itemName: item.name, ...event, ...(purchaseId === undefined ? {} : { purchaseId }) });
  }

  if (UNDOABLE.has(op.type)) {
    undos.set(opId, { after: db.findItem(item.id)!, before: item.state });
    if (undos.size > UNDOS_MAX) undos.delete(undos.keys().next().value!);
  }
  const result: OpResult = { opId, status, item: db.getItem(item.id) };
  if (status === 'bought') result.purchase = db.getPurchase(purchaseId!);
  return result;

  /** Remembers what a purchase brought home. */
  function putAway(purchase: number) {
    if (!item.state.tracked) return;
    const cause: Cause = `purchase:${purchase}`;
    // The little that was left makes way for the new.
    if (item.state.stock !== 'have') db.endLotsOf(item.id, cause, now);
    const lot = options.lot === undefined ? lotOf(item.name, item.state.quantity, localDay(now, tools.timezone())) : options.lot;
    if (lot) db.createLot(item.id, lot, cause);
  }
}

/** What the name and the quantity of a purchase tell about it; null when that is nothing. */
function lotOf(name: string, quantity: string, today: string): LotState | null {
  const parsed = parseAmount(quantity);
  if (!parsed && !foodOf(name)) return null;
  const place = usualPlace(name);
  const expiresOn = guessExpiry(name, place, today);
  return { place, amount: parsed?.amount ?? null, unit: parsed?.unit ?? null, expiresOn, guessed: expiresOn !== null };
}

/** Finds the item of an operation and what to do with it, or refuses the operation. */
function resolve({ db, undos }: Tools, op: Op, now: number): { item: ItemRow; action: Action } {
  switch (op.type) {
    case 'add': {
      const quantity = optionalText(op.quantity, QUANTITY_MAX, 'invalid_quantity', 'مقدار باید حداکثر ۳۰ نویسه باشد.');
      const note = optionalText(op.note, NOTE_MAX, 'invalid_note', 'یادداشت باید حداکثر ۲۰۰ نویسه باشد.');
      return { item: findOrCreate(db, op.name, now), action: { type: 'add', quantity, note, tracked: op.tracked ?? true } };
    }

    case 'undoBuy': {
      const purchase = db.findPurchase(op.purchaseId);
      if (!purchase) throw new Refusal('purchase_not_found', 'چنین خریدی پیدا نشد.');
      if (purchase.voided) throw new Refusal('already_undone', 'این خرید قبلاً برگردانده شده است.');
      if (now - purchase.boughtAt > UNDO_BUY_MS) {
        throw new Refusal('too_late', 'بیش از ۲۴ ساعت از این خرید گذشته است و دیگر نمی‌شود آن را برگرداند.');
      }
      return { item: requireItem(db, purchase.itemId), action: { type: 'undoBuy', bought: purchase.bought } };
    }

    case 'undo': {
      const done = undos.get(op.opId);
      const item = done && db.findItem(done.after.id);
      if (item && item === done.after) return { item, action: { type: 'undo', to: done.before } };
      throw new Refusal('cannot_undo', 'دیگر نمی‌شود برگرداند، چون این قلم بعد از آن عوض شده است');
    }

    default:
      return { item: requireItem(db, op.itemId), action: op };
  }
}

function requireItem(db: Db, itemId: number): ItemRow {
  const item = db.findItem(itemId);
  if (!item) throw new Refusal('item_not_found', 'چنین قلمی پیدا نشد.');
  return item;
}

/** The item with that name, or a new one that stays hidden until something is done with it. */
export function findOrCreate(db: Db, text: string, now: number): ItemRow {
  const name = displayName(text);
  if (!isValidItemName(name)) throw new Refusal('invalid_name', 'نام قلم باید ۱ تا ۶۰ نویسه باشد.');
  return db.findItemByKey(nameKey(name)) ?? db.createItem(name, now);
}

/** The cleaned text; empty when it has nothing visible. */
function optionalText(text = '', max: number, code: string, message: string): string {
  const cleaned = cleanText(text);
  if ([...cleaned].length > max) throw new Refusal(code, message);
  return isValidText(cleaned, max) ? cleaned : '';
}
