// From dishes and an hour to a plan: what is missing, by when to buy it, and when to start what.
import { type Amount, convert, type Unit } from './amounts.ts';
import { foodOf, isSameFood } from './foods.ts';
import { nameKey } from './normalize.ts';
import { freshness, type LotState, sumLots, weightsOf } from './pantry.ts';
import { localDay } from './quiet.ts';
import type { Need, Recipe, StepKind } from './recipes.ts';
import {
  handsFactor,
  type Job,
  lastShopping,
  minutesNeeded,
  type Night,
  nightsBefore,
  QUARTER,
  schedule,
  type Slot,
} from './schedule.ts';
import type { Stock } from './stock.ts';
import { addDays, DAY, HOUR, MINUTE } from './time.ts';

export type Dish = { recipe: Recipe; servings: number };

/** An item of the home, as far as a plan looks at it. */
export type HomeItem = {
  id: number;
  name: string;
  stock: Stock;
  tracked: boolean;
  wanted: boolean;
  lots: readonly LotState[];
};

/** buy: it is missing; check: only a look into the kitchen can tell; have: it is there. */
export type NeedStatus = 'buy' | 'check' | 'have';

/**
 * Why. none: nobody recorded it; short: there is some, but too little; expired: only out of date;
 * stale: it may have gone bad by now; staple: most kitchens have it; optional: the dish works without it.
 */
export type NeedReason = 'none' | 'out' | 'low' | 'short' | 'expired' | 'stale' | 'staple' | 'optional';

export type PlanNeed = {
  /** The same for the same dishes, so a choice in the preview can be sent back. */
  key: string;
  name: string;
  amount: number | null;
  unit: Unit | null;
  status: NeedStatus;
  reason: NeedReason | null;
  /** How much of it is not at home; null when that cannot be told. */
  missing: Amount | null;
  /** The names of the dishes. */
  dishes: string[];
  /** The item of the home that it is; null when there is none yet. */
  itemId: number | null;
  /** It is on the shopping list already. */
  listed: boolean;
  neededAt: number;
  buyBy: number;
  /** Bought before this day, it would not stay fresh; null when it keeps long enough. */
  notBefore: string | null;
};

export type PlanTask = {
  key: string;
  kind: StepKind | 'thaw';
  startsAt: number;
  endsAt: number;
  text: string;
  /** The name of the dish; empty for a task that serves several. */
  dish: string;
  part: string;
  /** The cook has had nothing to do before it, so it is worth a reminder. */
  remind: boolean;
  /** What comes out of it waits for hours, so it belongs in the fridge. */
  chill: boolean;
};

export type PlanDraft = {
  serveAt: number;
  needs: PlanNeed[];
  /** In the order of their start. */
  tasks: PlanTask[];
  /** The time is too short; soonest is then when everything could be ready. */
  late: boolean;
  soonest: number | null;
};

export type PlanInput = {
  dishes: readonly Dish[];
  serveAt: number;
  now: number;
  timezone: string;
  night: Night;
  items: readonly HomeItem[];
  /** What earlier plans will take out of the pantry. */
  reserved?: readonly Portion[];
};

/** An amount of a food that the dishes need. */
export type Portion = { name: string; amount: number | null; unit: Unit | null };

export const DISHES_MAX = 8;

/** Bought things have to be carried home and unpacked. */
const CARRY = 30 * MINUTE;
const THAW_SLOW = 10 * 60;
const THAW_FAST = 2 * 60;
const CHILL_AFTER = 2 * HOUR;
const SEARCH_DAYS = 5;

type Group = { needs: { need: Need; dish: number }[]; name: string; amount: number | null; unit: Unit | null; optional: boolean };

export function draftPlan(input: PlanInput): PlanDraft {
  const { serveAt, now } = input;
  const groups = groupNeeds(input.dishes);
  const first = build(input, groups, serveAt);
  if (!first.late) return { serveAt, ...first, soonest: null };

  const from = now + minutesNeeded(jobsOf(input.dishes)) * MINUTE;
  let soonest: number | null = null;
  for (let at = Math.ceil(from / QUARTER) * QUARTER; at < now + SEARCH_DAYS * DAY; at += QUARTER) {
    if (build(input, groups, at).late) continue;
    soonest = at;
    break;
  }
  return { serveAt, ...first, soonest };
}

/** Only the needs, for a plan whose steps are settled. */
export function needsOf(input: PlanInput): PlanNeed[] {
  return build(input, groupNeeds(input.dishes), input.serveAt).needs;
}

/** What the dishes use up together. */
export function portionsOf(dishes: readonly Dish[]): Portion[] {
  return groupNeeds(dishes).map(({ name, amount, unit }) => ({ name, amount, unit }));
}

/** For each need of a recipe whether it is at home today, in its own number of plates. */
export function stockOf(recipe: Pick<Recipe, 'needs'>, items: readonly HomeItem[], today: string) {
  return recipe.needs.map((need) => {
    const { name, amount, unit, optional } = need;
    const { status, reason, listed } = lookFor({ needs: [], name, amount, unit, optional }, items, [], today);
    return { status, reason, listed };
  });
}

/** The same food in several dishes is one line. */
function groupNeeds(dishes: readonly Dish[]): Group[] {
  const groups: Group[] = [];
  dishes.forEach(({ recipe, servings }, dish) => {
    for (const need of recipe.needs) {
      const amount = need.amount === null ? null : (need.amount * servings) / recipe.serves;
      const found = groups.find((group) => isSameFood(group.name, need.name) && canAdd(group, need));
      if (!found) {
        groups.push({ needs: [{ need, dish }], name: need.name, amount, unit: need.unit, optional: need.optional });
        continue;
      }
      if (nameKey(found.name) !== nameKey(need.name)) found.name = foodOf(need.name)?.name ?? found.name;
      if (amount !== null && need.unit) {
        found.amount = (found.amount ?? 0) + convert({ amount, unit: need.unit }, found.unit ?? need.unit, weightsOf(need.name))!;
        found.unit ??= need.unit;
      }
      found.optional &&= need.optional;
      found.needs.push({ need, dish });
    }
  });
  return groups;
}

function canAdd(group: Group, need: Need): boolean {
  if (!group.unit || !need.unit) return true;
  return convert({ amount: 1, unit: need.unit }, group.unit, weightsOf(need.name)) !== null;
}

function jobsOf(dishes: readonly Dish[]): Job[] {
  return dishes.flatMap(({ recipe, servings }, index) =>
    recipe.steps.map(({ id, kind, minutes, after, oven }) => ({
      key: `${index}:${id}`,
      kind,
      minutes: kind === 'hands' ? minutes * handsFactor(servings / recipe.serves) : minutes,
      after: after.map((id) => `${index}:${id}`),
      oven,
      waits: recipe.waits,
    })),
  );
}

function build(input: PlanInput, groups: readonly Group[], serveAt: number): Pick<PlanDraft, 'needs' | 'tasks' | 'late'> {
  const { dishes, now, timezone, night } = input;
  const day = localDay(serveAt, timezone);
  const nights = nightsBefore(serveAt, night, timezone);
  const jobs = jobsOf(dishes);
  const stocks = groups.map((group) => lookFor(group, input.items, input.reserved ?? [], day));
  const usersOf = groups.map((group) =>
    group.needs.flatMap(({ need, dish }) => {
      const { steps } = dishes[dish]!.recipe;
      const using = steps.filter(({ uses }) => uses.some((name) => nameKey(name) === nameKey(need.name)));
      return using.map(({ id }) => `${dish}:${id}`);
    }),
  );
  const thaw = groups.map((_, index) => stocks[index]!.frozen && usersOf[index]!.length > 0);

  const place = (minutes: number) => {
    const thawing: Job[] = groups.flatMap((_, index) =>
      thaw[index] ? [{ key: `thaw:${index}`, kind: 'rest' as const, minutes, after: [], oven: false, waits: 0 }] : [],
    );
    const waiting = jobs.map((job) => {
      const first = groups.flatMap((_, index) => (thaw[index] && usersOf[index]!.includes(job.key) ? [`thaw:${index}`] : []));
      return first.length ? { ...job, after: [...job.after, ...first] } : job;
    });
    return schedule([...thawing, ...waiting], serveAt, nights);
  };
  let slots = place(THAW_SLOW);
  const isFast = groups.some((_, index) => thaw[index] && slots.get(`thaw:${index}`)!.start < now);
  if (isFast) slots = place(THAW_FAST);

  const needs = groups.map((group, index): PlanNeed => {
    const stock = stocks[index]!;
    const keys = usersOf[index]!.length
      ? usersOf[index]!
      : group.needs.flatMap(({ dish }) => dishes[dish]!.recipe.steps.map(({ id }) => `${dish}:${id}`));
    const neededAt = Math.min(serveAt, ...keys.map((key) => slots.get(key)!.start));
    const { frozen: _, ...rest } = stock;
    return {
      key: `${nameKey(group.name)}:${group.unit ?? ''}`,
      name: group.name,
      amount: group.amount,
      unit: group.unit,
      ...rest,
      dishes: [...new Set(group.needs.map(({ dish }) => dishes[dish]!.recipe.name))],
      neededAt,
      buyBy: lastShopping(neededAt - CARRY, timezone),
      notBefore: notBefore(group.name, neededAt, now, timezone),
    };
  });

  const tasks = toTasks(input, groups, slots, serveAt, isFast);
  const isLate = tasks.some(({ startsAt }) => startsAt < now) || needs.some((need) => need.status === 'buy' && need.buyBy < now);
  return { needs, tasks, late: isLate };
}

type Found = Pick<PlanNeed, 'status' | 'reason' | 'missing' | 'itemId' | 'listed'> & { frozen: boolean };

/** What the home has of it on that day. */
function lookFor(group: Group, items: readonly HomeItem[], reserved: readonly Portion[], day: string): Found {
  const { name, amount, unit } = group;
  const matches = items.filter((item) => isSameFood(item.name, name));
  const best =
    matches.find(({ wanted }) => wanted) ??
    matches.find((item) => nameKey(item.name) === nameKey(name)) ??
    matches.find(({ tracked }) => tracked) ??
    matches[0];
  const itemId = best?.id ?? null;
  const listed = matches.some(({ wanted }) => wanted);
  const food = foodOf(name);
  const isStaple = food?.staple ?? false;
  const all = matches.filter(({ stock }) => stock !== 'out').flatMap(({ lots }) => lots);
  const usable = all.filter((lot) => lot.guessed || freshness(lot, day) !== 'over');
  const isStale = usable.some((lot) => freshness(lot, day) === 'over');
  const frozen = (food?.thaws ?? false) && usable.length > 0 && usable.every(({ place }) => place === 'freezer');

  const whole: Amount | null = amount !== null && unit ? { amount, unit } : null;
  const buy = (reason: NeedReason, missing = whole): Found => ({
    status: group.optional && !listed ? 'check' : 'buy',
    reason: group.optional && !listed ? 'optional' : reason,
    missing,
    itemId,
    listed,
    frozen: frozen && reason === 'short',
  });
  const have: Found = { status: 'have', reason: null, missing: null, itemId, listed, frozen };

  if (usable.length) {
    const total = whole && sumLots(usable, whole.unit, name);
    if (whole && total !== null) {
      const taken = reserved.reduce((sum, other) => {
        if (other.amount === null || !other.unit || !isSameFood(other.name, name)) return sum;
        return sum + (convert({ amount: other.amount, unit: other.unit }, whole.unit, weightsOf(name)) ?? 0);
      }, 0);
      const missing = whole.amount - Math.max(0, total - taken);
      // Nobody goes to a shop for the last few grams.
      if (missing > whole.amount * 0.05) return buy('short', { amount: missing, unit: whole.unit });
    } else if (!isStaple && matches.some(({ stock }) => stock === 'low')) {
      return buy('low');
    }
    return isStale ? { ...have, status: 'check', reason: 'stale' } : have;
  }
  if (all.length) return buy('expired');
  if (matches.some(({ tracked, stock }) => tracked && stock === 'have')) return have;
  if (matches.some(({ stock }) => stock === 'low')) return isStaple ? have : buy('low');
  if (matches.some(({ stock }) => stock === 'out')) return buy('out');
  if (listed) return buy('none');
  if (isStaple) return { ...have, status: 'check', reason: group.optional ? 'optional' : 'staple' };
  return buy('none');
}

/** For something that spoils within days and cannot be frozen, the first day worth buying it. */
function notBefore(name: string, neededAt: number, now: number, timezone: string): string | null {
  const days = foodOf(name)?.days;
  if (!days || days.freezer !== undefined) return null;
  const longest = Math.max(...Object.values(days));
  if (longest > 10) return null;
  const day = addDays(localDay(neededAt, timezone), 1 - longest);
  return day > localDay(now, timezone) ? day : null;
}

function toTasks(input: PlanInput, groups: readonly Group[], slots: Map<string, Slot>, serveAt: number, isFast: boolean): PlanTask[] {
  const tasks: PlanTask[] = [];
  groups.forEach(({ name, needs }, index) => {
    const slot = slots.get(`thaw:${index}`);
    if (!slot) return;
    const text = isFast
      ? `${name} را با بسته‌بندی در آب سرد بگذارید تا یخش باز شود؛ هر نیم ساعت آبش را عوض کنید.`
      : `${name} را از فریزر به یخچال ببرید تا آرام یخش باز شود.`;
    const dishes = new Set(needs.map(({ dish }) => input.dishes[dish]!.recipe.name));
    const dish = dishes.size === 1 ? [...dishes][0]! : '';
    tasks.push({ key: `thaw:${index}`, kind: 'thaw', startsAt: slot.start, endsAt: slot.end, text, dish, part: '', remind: false, chill: false });
  });
  input.dishes.forEach(({ recipe }, index) => {
    for (const step of recipe.steps) {
      const key = `${index}:${step.id}`;
      const { start, end } = slots.get(key)!;
      const next = recipe.steps.filter(({ after }) => after.includes(step.id)).map(({ id }) => slots.get(`${index}:${id}`)!.start);
      const chill = step.kind !== 'rest' && Math.min(serveAt, ...next) - end >= CHILL_AFTER;
      tasks.push({ key, kind: step.kind, startsAt: start, endsAt: end, text: step.text, dish: recipe.name, part: step.part, remind: false, chill });
    }
  });
  tasks.sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt);
  let busyUntil = -Infinity;
  for (const task of tasks) {
    task.remind = task.startsAt - busyUntil >= QUARTER;
    busyUntil = Math.max(busyUntil, task.kind === 'hands' ? task.endsAt : task.startsAt);
  }
  return tasks;
}
