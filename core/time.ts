// Local days and hours of the home, and the moments they stand for.
import { localDay, localTime } from './quiet.ts';

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const DAY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Whether the calendar has this day; '2026-02-30' only looks like one. */
export function isDay(text: string): boolean {
  if (!DAY_PATTERN.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** The moment of a local day and time. An hour that a clock change skips becomes the one after it. */
export function fromLocal(day: string, time: string, timezone: string): number {
  const wanted = Date.parse(`${day}T${time}:00Z`);
  let at = wanted;
  let earlier = at;
  // The offset is that of the result, so it is corrected once more near a change of the clock.
  for (let round = 0; round < 3; round++) {
    const shown = Date.parse(`${localDay(at, timezone)}T${localTime(at, timezone)}:00Z`);
    if (shown === wanted) return at;
    earlier = at;
    at += wanted - shown;
  }
  // The clock never shows it: the two tries are the hour before and the hour after.
  return Math.max(at, earlier);
}

/** The day that many days later, or earlier. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** How many days it is from one local day to another; negative when that one is over. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}
