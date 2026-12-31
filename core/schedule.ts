// When to start each step so that everything is ready at the same time. It works backwards from the meal:
// every step comes as late as it can, with one cook, one oven, and nobody at the stove at night.
import type { StepKind } from './recipes.ts';
import { localDay } from './quiet.ts';
import { addDays, DAY, fromLocal, HOUR, MINUTE } from './time.ts';

export type Job = {
  key: string;
  kind: StepKind;
  minutes: number;
  after: string[];
  oven: boolean;
  /** How long the dish can wait when it is ready; the one that cannot is finished last. */
  waits: number;
};

export type Slot = { start: number; end: number };

/** Local times when the cook sleeps. */
export type Night = { from: string; to: string };

export const USUAL_NIGHT: Night = { from: '23:00', to: '07:00' };

const GRID = 5 * MINUTE;
/** Whoever wants breakfast at 7 gets up before that. */
const AWAKE_BEFORE_MEAL = 90 * MINUTE;
const NIGHTS_BACK = 6;

/** The nights before the meal, without the last hour and a half before it. */
export function nightsBefore(mealAt: number, night: Night, timezone: string): Slot[] {
  if (night.from === night.to) return [];
  const passesMidnight = night.from > night.to;
  const mealDay = localDay(mealAt, timezone);
  const awakeFrom = mealAt - AWAKE_BEFORE_MEAL;
  const spans: Slot[] = [];
  for (let back = -1; back <= NIGHTS_BACK; back++) {
    const day = addDays(mealDay, -back);
    const start = fromLocal(day, night.from, timezone);
    const end = fromLocal(passesMidnight ? addDays(day, 1) : day, night.to, timezone);
    if (start < awakeFrom) spans.push({ start, end: Math.min(end, awakeFrom) });
    if (end > mealAt) spans.push({ start: Math.max(start, mealAt), end });
  }
  return spans;
}

/** The slot of every job. The jobs must not depend on each other in a circle. */
export function schedule(jobs: readonly Job[], mealAt: number, nights: readonly Slot[] = []): Map<string, Slot> {
  const slots = new Map<string, Slot>();
  const cook: Slot[] = [];
  const oven: Slot[] = [];
  const followers = new Map(jobs.map(({ key }) => [key, jobs.filter(({ after }) => after.includes(key))]));
  const left = new Set(jobs);

  while (left.size) {
    // Only jobs whose followers all have a place can get one; of these the one that may end last goes first,
    // and among equals the one that spoils by waiting, then the shorter one, like the serving.
    const ready = [...left]
      .filter(({ key }) => followers.get(key)!.every((job) => slots.has(job.key)))
      .map((job) => {
        const starts = followers.get(job.key)!.map(({ key }) => slots.get(key)!.start);
        return { job, latest: Math.min(mealAt, ...starts) };
      })
      .sort((a, b) => b.latest - a.latest || a.job.waits - b.job.waits || a.job.minutes - b.job.minutes);
    const next = ready[0];
    if (!next) throw new Error('The steps depend on each other in a circle.');
    const { job, latest } = next;
    const length = Math.max(1, Math.ceil((job.minutes * MINUTE) / GRID)) * GRID;

    let slot: Slot;
    if (job.kind === 'rest') {
      slot = { start: latest - length, end: latest };
      // Someone has to be up to begin; what rests through the night just rests longer.
      const night = nights.find(({ start, end }) => start < slot.start && slot.start < end);
      if (night) slot.start = night.start;
    } else {
      const blocked = [...nights, ...(job.kind === 'hands' ? cook : []), ...(job.oven ? oven : [])];
      slot = lastFree(blocked, latest, length);
    }
    if (job.kind === 'hands') cook.push(slot);
    if (job.oven) oven.push(slot);
    slots.set(job.key, slot);
    left.delete(job);
  }
  return slots;
}

/** The last span of that length that ends in time and touches nothing blocked. */
function lastFree(blocked: readonly Slot[], latest: number, length: number): Slot {
  let end = latest;
  for (;;) {
    const start = end - length;
    const hit = blocked.filter((slot) => slot.start < end && start < slot.end);
    if (!hit.length) return { start, end };
    end = Math.min(...hit.map((slot) => slot.start));
  }
}

/** From the first step to the meal, in minutes, for a cook who has the whole day. */
export function minutesNeeded(jobs: readonly Job[]): number {
  const slots = [...schedule(jobs, 0).values()];
  return Math.max(0, ...slots.map(({ start }) => -start)) / MINUTE;
}

/** More plates take longer to cut and stir, but not in proportion; the pot takes as long as ever. */
export function handsFactor(ratio: number): number {
  return Math.min(2, Math.max(0.7, 1 + (ratio - 1) * 0.4));
}

const SHOPS_OPEN = '08:30';
const SHOPS_CLOSE = '21:00';

/** The last moment until then when the shops are open. */
export function lastShopping(until: number, timezone: string): number {
  const day = localDay(until, timezone);
  if (until < fromLocal(day, SHOPS_OPEN, timezone)) return fromLocal(addDays(day, -1), SHOPS_CLOSE, timezone);
  return Math.min(until, fromLocal(day, SHOPS_CLOSE, timezone));
}

/** The furthest day a meal can be planned for. */
export const PLAN_AHEAD_MS = 60 * DAY;
export const QUARTER = HOUR / 4;
