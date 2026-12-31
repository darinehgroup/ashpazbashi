import type { LotChange, PantryEntry, PantryResult } from '../../../core/shapes.ts';
import { AMOUNT_MAX } from '../../../core/amounts.ts';
import { guessExpiry, type LotState, LOTS_MAX, usualPlace } from '../../../core/pantry.ts';
import { localDay } from '../../../core/quiet.ts';
import { isDay } from '../../../core/time.ts';
import type { Cause, LotRow } from './db.ts';
import { findOrCreate, performOp, type Tools } from './items.ts';
import { Refusal } from './refusal.ts';

const today = ({ now, timezone }: Tools) => localDay(now(), timezone());

/** The fields of the screens let nothing else through; this is for what they overlook. */
function check({ amount = null, unit = null, expiresOn }: LotChange) {
  const isAmount = amount === null ? unit === null : unit !== null && amount > 0 && amount <= AMOUNT_MAX;
  if (!isAmount) throw new Refusal('invalid_amount', 'مقدار درست نیست.');
  if (expiresOn && !isDay(expiresOn)) throw new Refusal('invalid_day', 'تاریخ درست نیست.');
}

function toLot(tools: Tools, name: string, entry: PantryEntry): LotState {
  const place = entry.place ?? usualPlace(name);
  const { amount = null, unit = null } = entry;
  if (entry.expiresOn !== undefined) return { place, amount, unit, expiresOn: entry.expiresOn, guessed: false };
  const expiresOn = guessExpiry(name, place, today(tools));
  return { place, amount, unit, expiresOn, guessed: expiresOn !== null };
}

/** Puts things into the pantry; what is on the shopping list counts as bought. Call it inside a transaction. */
export function putAway(tools: Tools, entries: readonly PantryEntry[]): PantryResult {
  const { db } = tools;
  const ids = new Set<number>();
  const bought: string[] = [];
  for (const entry of entries) {
    check(entry);
    const item = findOrCreate(db, entry.name, tools.now());
    const { tracked, wanted } = item.state;
    if (!tracked) performOp(tools, { type: 'setTracked', itemId: item.id, tracked: true });
    let cause: Cause = 'user';
    if (wanted) {
      // Undoing the purchase takes the lot below away too.
      cause = `purchase:${performOp(tools, { type: 'buy', itemId: item.id }, { lot: null }).purchase!.id}`;
      bought.push(item.name);
    }
    if (db.getLots(item.id).length >= LOTS_MAX) {
      const message = `«${item.name}» حالا در ${LOTS_MAX.toLocaleString('fa-IR')} جا ثبت شده است؛ اول چند تایش را بردارید.`;
      throw new Refusal('too_many_lots', message);
    }
    db.createLot(item.id, toLot(tools, item.name, entry), cause);
    ids.add(item.id);
  }
  return { items: [...ids].map((id) => db.getItem(id)), bought };
}

function requireLot({ db }: Tools, id: number): LotRow {
  const lot = db.findLot(id);
  if (!lot) throw new Refusal('lot_not_found', 'این مورد دیگر در انبار نیست.');
  return lot;
}

/** Changes only what is given. Call it inside a transaction. */
export function changeLot(tools: Tools, id: number, change: LotChange) {
  const { db } = tools;
  check(change);
  const lot = requireLot(tools, id);
  const next: LotState = { ...lot, place: change.place ?? lot.place };
  if (change.amount !== undefined) Object.assign(next, { amount: change.amount, unit: change.unit ?? null });
  if (change.expiresOn !== undefined) {
    Object.assign(next, { expiresOn: change.expiresOn, guessed: false });
  } else if (next.place !== lot.place && (lot.guessed || lot.expiresOn === null)) {
    // A guess belongs to the place: meat lasts days in the fridge and months in the freezer.
    const expiresOn = guessExpiry(db.findItem(lot.itemId)!.name, next.place, today(tools));
    Object.assign(next, { expiresOn, guessed: expiresOn !== null });
  }
  db.updateLot(id, next);
}

/** Takes a lot away. The last one that is finished leaves the item out, and so on the list. Call it inside a transaction. */
export function endLot(tools: Tools, id: number, finished: boolean) {
  const { db } = tools;
  const { itemId } = requireLot(tools, id);
  if (finished && db.getLots(itemId).length === 1) performOp(tools, { type: 'setStock', itemId, stock: 'out' });
  else db.endLot(id, 'user', tools.now());
}
