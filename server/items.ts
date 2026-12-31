import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Member, OpRequest, OpResult } from '../core/api.ts';
import { parseAmount } from '../core/amounts.ts';
import { foodOf } from '../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../core/normalize.ts';
import { guessExpiry, type LotState, usualPlace } from '../core/pantry.ts';
import { localDay } from '../core/quiet.ts';
import { type Action, applyAction, sameState } from '../core/stock.ts';
import { cleanText, isValidText, NOTE_MAX, QUANTITY_MAX } from '../core/text.ts';
import type { AppContext } from './homes.ts';
import type { Cause, ItemRow } from './db.ts';
import { HttpError } from './errors.ts';

const UNDO_MS = 60 * 1000;
export const UNDO_BUY_MS = 24 * 60 * 60 * 1000;

const opId = z.uuid();
const id = z.int().positive();
export const opBody = z.discriminatedUnion('type', [
  z.strictObject({
    opId,
    type: z.literal('add'),
    name: z.string(),
    quantity: z.string().default(''),
    note: z.string().default(''),
    tracked: z.boolean().default(true),
  }),
  z.strictObject({ opId, type: z.literal('setStock'), itemId: id, stock: z.enum(['have', 'low', 'out']) }),
  z.strictObject({ opId, type: z.literal('remove'), itemId: id }),
  z.strictObject({ opId, type: z.literal('setTracked'), itemId: id, tracked: z.boolean() }),
  z.strictObject({ opId, type: z.literal('buy'), itemId: id, wantId: z.uuid() }),
  z.strictObject({ opId, type: z.literal('undoBuy'), purchaseId: id }),
  z.strictObject({ opId, type: z.literal('undo'), targetOpId: z.uuid() }),
]) satisfies z.ZodType<unknown, OpRequest>;

export type Op = z.output<typeof opBody>;

const UNDOABLE: ReadonlySet<Op['type']> = new Set(['add', 'setStock', 'remove', 'setTracked']);

type Tools = Pick<AppContext, 'db' | 'clock'>;

/**
 * Does one operation on an item, once: with the opId of an earlier one it only gives that result again.
 * Call it inside a transaction, where an error undoes everything. A purchase may say what was brought home,
 * or null when the caller stores that; otherwise the quantity on the list and the kind of food tell it.
 */
export function performOp(tools: Tools, member: Member, op: Op, options: { lot?: LotState | null } = {}): OpResult {
  const { db, clock } = tools;
  const earlier = db.findOperation(op.opId);
  if (earlier) {
    if (earlier.memberId === member.id) return earlier.result;
    throw new HttpError(409, 'op_id_taken', 'این درخواست قبلاً از عضو دیگری ثبت شده است؛ دوباره امتحان کنید.');
  }

  const now = clock.now();
  const { item, action } = resolve(tools, op, member, now);
  const { status, next, event } = applyAction(item.state, action, { memberId: member.id, now, wantId: randomUUID() });
  if (status === 'not_tracked') {
    throw new HttpError(400, 'not_tracked', 'این قلم در خانه پیگیری نمی‌شود و وضعیت ندارد.');
  }

  const hasChanged = !sameState(item.state, next);
  if (hasChanged) db.updateItem(item.id, next, now);

  let purchaseId: number | undefined;
  if (op.type === 'undoBuy') {
    purchaseId = op.purchaseId;
    db.voidPurchase(purchaseId, member.id, now);
    db.undoLots(`purchase:${purchaseId}`, `op:${op.opId}`, now);
  }
  if (op.type === 'buy' && status === 'bought') {
    purchaseId = db.createPurchase(item.id, member.id, { ...item.state, wantId: op.wantId }, now);
    putAway(purchaseId);
  }
  if (op.type === 'undo') db.undoLots(`op:${op.targetOpId}`, `op:${op.opId}`, now);
  // What is out, or does not belong to the home any more, has nothing left to keep.
  if (next.stock === 'out' || !next.tracked) db.endLotsOf(item.id, `op:${op.opId}`, now);
  if (event) {
    const detail = { itemName: item.name, ...event.detail, purchaseId };
    db.addEvent({ memberId: member.id, type: event.type, itemId: item.id, detail }, now);
  }

  const result: OpResult = { status, item: db.getItem(item.id) };
  if (op.type === 'buy') {
    result.purchase = purchaseId ? db.getPurchase(purchaseId) : db.findPurchaseOf(item.id, op.wantId);
    if (!purchaseId && result.purchase) {
      result.status = 'already_bought';
      result.by = db.getMembers().find(({ id }) => id === result.purchase!.buyerId)!.name;
    }
  }

  db.addOperation({
    opId: op.opId,
    memberId: member.id,
    type: op.type,
    itemId: item.id,
    itemVersionAfter: item.version + Number(hasChanged),
    undo: UNDOABLE.has(op.type) ? item.state : null,
    result,
    createdAt: now,
  });
  db.bumpRev();
  return result;

  /** Remembers what a purchase brought home. */
  function putAway(purchase: number) {
    if (!item.state.tracked) return;
    const cause: Cause = `purchase:${purchase}`;
    // The little that was left makes way for the new.
    if (item.state.stock !== 'have') db.endLotsOf(item.id, cause, now);
    const today = localDay(now, db.getHome()!.timezone);
    const lot = options.lot === undefined ? lotOf(item.name, item.state.quantity, today) : options.lot;
    if (lot) db.createLot(item.id, lot, { memberId: member.id, cause }, now);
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
function resolve({ db }: Tools, op: Op, member: Member, now: number): { item: ItemRow; action: Action } {
  switch (op.type) {
    case 'add': {
      const name = displayName(op.name);
      if (!isValidItemName(name)) throw new HttpError(400, 'invalid_name', 'نام قلم باید ۱ تا ۶۰ نویسه باشد.');
      const quantity = optionalText(op.quantity, QUANTITY_MAX, 'invalid_quantity', 'مقدار باید حداکثر ۳۰ نویسه باشد.');
      const note = optionalText(op.note, NOTE_MAX, 'invalid_note', 'یادداشت باید حداکثر ۲۰۰ نویسه باشد.');
      const key = nameKey(name);
      const item = db.findItemByKey(key) ?? db.createItem(name, key, now);
      return { item, action: { type: 'add', quantity, note, tracked: op.tracked } };
    }

    case 'undoBuy': {
      const purchase = db.findPurchase(op.purchaseId);
      if (!purchase) throw new HttpError(404, 'purchase_not_found', 'چنین خریدی پیدا نشد.');
      if (purchase.voidedAt !== null) {
        throw new HttpError(409, 'already_undone', 'این خرید قبلاً برگردانده شده است.');
      }
      if (now - purchase.boughtAt > UNDO_BUY_MS) {
        throw new HttpError(409, 'too_late', 'بیش از ۲۴ ساعت از این خرید گذشته است و دیگر نمی‌شود آن را برگرداند.');
      }
      return { item: requireItem(db, purchase.itemId), action: { type: 'undoBuy', bought: purchase.bought } };
    }

    case 'undo': {
      const target = db.findOperation(op.targetOpId);
      // One answer for every reason, so nobody learns about the operations of others.
      if (target?.undo && target.memberId === member.id && now - target.createdAt <= UNDO_MS) {
        const item = requireItem(db, target.itemId);
        if (item.version === target.itemVersionAfter) return { item, action: { type: 'undo', to: target.undo } };
      }
      throw new HttpError(409, 'cannot_undo', 'دیگر نمی‌شود برگرداند، چون این قلم بعد از آن عوض شده است');
    }

    default:
      return { item: requireItem(db, op.itemId), action: op };
  }
}

export function requireItem(db: AppContext['db'], itemId: number): ItemRow {
  const item = db.findItem(itemId);
  if (!item) throw new HttpError(404, 'item_not_found', 'چنین قلمی پیدا نشد.');
  return item;
}

/** The cleaned text; empty when it has nothing visible. */
function optionalText(text: string, max: number, code: string, message: string): string {
  const cleaned = cleanText(text);
  if ([...cleaned].length > max) throw new HttpError(400, code, message);
  return isValidText(cleaned, max) ? cleaned : '';
}
