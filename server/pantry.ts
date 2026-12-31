import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LotChange, Member, PantryEntry, PantryRequest, PantryResult } from '../core/api.ts';
import { AMOUNT_MAX, UNITS } from '../core/amounts.ts';
import { PLACES } from '../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../core/normalize.ts';
import { guessExpiry, type LotState, LOTS_MAX, usualPlace } from '../core/pantry.ts';
import { localDay } from '../core/quiet.ts';
import { isDay } from '../core/time.ts';
import type { AppContext } from './homes.ts';
import type { Cause, LotRow } from './db.ts';
import { HttpError } from './errors.ts';
import { performOp } from './items.ts';

export const ENTRIES_MAX = 60;

const lotFields = {
  place: z.enum(PLACES).optional(),
  amount: z.number().positive().max(AMOUNT_MAX).nullable().optional(),
  unit: z.enum(UNITS).nullable().optional(),
  expiresOn: z.string().refine(isDay).nullable().optional(),
};

function hasBoth({ amount, unit }: Pick<PantryEntry, 'amount' | 'unit'>): boolean {
  return (amount === undefined) === (unit === undefined) && (amount === null) === (unit === null);
}

export const pantryEntry = z
  .strictObject({ name: z.string(), ...lotFields })
  .refine((entry) => hasBoth({ amount: entry.amount ?? null, unit: entry.unit ?? null }));
export const pantryBody = z.strictObject({
  requestId: z.uuid(),
  entries: z.array(pantryEntry).min(1).max(ENTRIES_MAX),
}) satisfies z.ZodType<PantryRequest>;
export const lotBody = z.strictObject(lotFields).refine(hasBoth) satisfies z.ZodType<LotChange>;
export const lotEndBody = z.strictObject({ finished: z.boolean() });

type Tools = Pick<AppContext, 'db' | 'clock'>;

function today({ db, clock }: Tools): string {
  return localDay(clock.now(), db.getHome()!.timezone);
}

function toLot(tools: Tools, name: string, entry: PantryEntry): LotState {
  const place = entry.place ?? usualPlace(name);
  const { amount = null, unit = null } = entry;
  if (entry.expiresOn !== undefined) return { place, amount, unit, expiresOn: entry.expiresOn, guessed: false };
  const expiresOn = guessExpiry(name, place, today(tools));
  return { place, amount, unit, expiresOn, guessed: expiresOn !== null };
}

/**
 * Puts things into the pantry; what is on the shopping list counts as bought. Call it inside a transaction.
 * A request that comes again changes nothing.
 */
export function putAway(tools: Tools, member: Member, { requestId, entries }: PantryRequest): PantryResult {
  const { db, clock } = tools;
  const earlier = db.getItemsOfRequest(requestId);
  if (earlier.length) return { items: earlier.map((id) => db.getItem(id)), bought: [] };

  const now = clock.now();
  const ids = new Set<number>();
  const bought: string[] = [];
  for (const entry of entries) {
    const name = displayName(entry.name);
    if (!isValidItemName(name)) throw new HttpError(400, 'invalid_name', 'نام قلم باید ۱ تا ۶۰ نویسه باشد.');
    const key = nameKey(name);
    const item = db.findItemByKey(key) ?? db.createItem(name, key, now);
    const { tracked, wanted, wantId } = item.state;
    if (!tracked) performOp(tools, member, { opId: randomUUID(), type: 'setTracked', itemId: item.id, tracked: true });
    let cause: Cause = `request:${requestId}`;
    if (wanted) {
      const buy = { opId: randomUUID(), type: 'buy', itemId: item.id, wantId: wantId! } as const;
      // Undoing the purchase takes the lot below away too.
      cause = `purchase:${performOp(tools, member, buy, { lot: null }).purchase!.id}`;
      bought.push(item.name);
    }
    if (db.getLots(item.id).length >= LOTS_MAX) {
      const message = `«${item.name}» حالا در ${LOTS_MAX.toLocaleString('fa-IR')} جا ثبت شده است؛ اول چند تایش را بردارید.`;
      throw new HttpError(409, 'too_many_lots', message);
    }
    db.createLot(item.id, toLot(tools, item.name, entry), { memberId: member.id, cause, requestId }, now);
    ids.add(item.id);
  }
  db.bumpRev();
  return { items: [...ids].map((id) => db.getItem(id)), bought };
}

function requireLot({ db }: Tools, id: number): LotRow {
  const lot = db.findLot(id);
  if (!lot) throw new HttpError(404, 'lot_not_found', 'این مورد دیگر در انبار نیست.');
  return lot;
}

/** Changes only what is given and returns the id of the item. Call it inside a transaction. */
export function changeLot(tools: Tools, id: number, change: LotChange): number {
  const { db } = tools;
  const { itemId, ...lot } = requireLot(tools, id);
  const next: LotState = { ...lot, place: change.place ?? lot.place };
  if (change.amount !== undefined) Object.assign(next, { amount: change.amount, unit: change.unit ?? null });
  if (change.expiresOn !== undefined) {
    Object.assign(next, { expiresOn: change.expiresOn, guessed: false });
  } else if (next.place !== lot.place && (lot.guessed || lot.expiresOn === null)) {
    // A guess belongs to the place: meat lasts days in the fridge and months in the freezer.
    const expiresOn = guessExpiry(db.findItem(itemId)!.name, next.place, today(tools));
    Object.assign(next, { expiresOn, guessed: expiresOn !== null });
  }
  db.updateLot(id, next);
  db.bumpRev();
  return itemId;
}

/** Takes a lot away. The last one that is finished leaves the item out, and so on the list. Call it inside a transaction. */
export function endLot(tools: Tools, member: Member, id: number, finished: boolean): number {
  const { db, clock } = tools;
  const { itemId } = requireLot(tools, id);
  const isLast = db.getLots(itemId).length === 1;
  if (finished && isLast) {
    performOp(tools, member, { opId: randomUUID(), type: 'setStock', itemId, stock: 'out' });
  } else {
    db.endLot(id, `op:${randomUUID()}`, clock.now());
  }
  db.bumpRev();
  return itemId;
}
