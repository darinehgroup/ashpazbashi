// What is at home: each item can have several lots, one per place and date.
import { type Amount, convert, type Unit } from './amounts.ts';
import { foodOf, type Place } from './foods.ts';
import { addDays, daysBetween } from './time.ts';

export const LOTS_MAX = 12;

export type LotState = {
  place: Place;
  /** Both are null when nobody said how much it is. */
  amount: number | null;
  unit: Unit | null;
  /** The last local day it is good; null when nobody knows. */
  expiresOn: string | null;
  /** The program guessed that day from the kind of food, so it is only a reason to look. */
  guessed: boolean;
};

export type Lot = LotState & { id: number };

export type Freshness = 'fresh' | 'soon' | 'over';

const SOON_DAYS = 3;

export function freshness(lot: Pick<LotState, 'expiresOn'>, today: string): Freshness | null {
  if (!lot.expiresOn) return null;
  const left = daysBetween(today, lot.expiresOn);
  return left < 0 ? 'over' : left <= SOON_DAYS ? 'soon' : 'fresh';
}

/** Where a food usually is; the cabinet for everything unknown. */
export function usualPlace(name: string): Place {
  return foodOf(name)?.place ?? 'cabinet';
}

/** How long it usually lasts there, counted from today; null when that is not known. */
export function guessExpiry(name: string, place: Place, today: string): string | null {
  const days = foodOf(name)?.days[place];
  return days === undefined ? null : addDays(today, days);
}

/** The sum in one unit. Null when some lot has no amount, or one that cannot be compared. */
export function sumLots(lots: readonly LotState[], unit: Unit, name: string): number | null {
  let sum = 0;
  for (const lot of lots) {
    const amount = lot.amount === null || !lot.unit ? null : convert({ amount: lot.amount, unit: lot.unit }, unit, weightsOf(name));
    if (amount === null) return null;
    sum += amount;
  }
  return sum;
}

/** Takes an amount out of the lots, the one that spoils first first. Lots without an amount stay as they are. */
export function useUp(lots: readonly Lot[], used: Amount, name: string): { id: number; amount: number }[] {
  const changes: { id: number; amount: number }[] = [];
  let left = used.amount;
  const order = lots.toSorted((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') || a.id - b.id);
  for (const lot of order) {
    if (left <= 0) break;
    if (lot.amount === null || !lot.unit) continue;
    const has = convert({ amount: lot.amount, unit: lot.unit }, used.unit, weightsOf(name));
    if (!has) continue;
    const taken = Math.min(has, left);
    left -= taken;
    // Less than a hundredth is only what the conversion left over.
    const rest = lot.amount * (1 - taken / has);
    changes.push({ id: lot.id, amount: rest < lot.amount / 100 ? 0 : Math.round(rest * 100) / 100 });
  }
  return changes;
}

export function weightsOf(name: string) {
  return foodOf(name)?.weights ?? {};
}
