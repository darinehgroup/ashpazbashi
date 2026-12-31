import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  DishChoice,
  Member,
  NewPlan,
  Plan,
  PlanCard,
  PlannedDish,
  PlanPreview,
  PlanRequest,
  Plans,
  PlanStatus,
} from '../core/api.ts';
import { type Amount, amountLabel, convert, parseAmount, shoppingAmount } from '../core/amounts.ts';
import { isSameFood } from '../core/foods.ts';
import { nameKey } from '../core/normalize.ts';
import { useUp, weightsOf } from '../core/pantry.ts';
import {
  type Dish,
  DISHES_MAX,
  draftPlan,
  needsOf,
  type PlanInput,
  type PlanNeed,
  type Portion,
  portionsOf,
} from '../core/plan.ts';
import { RECIPE_LIMITS } from '../core/recipes.ts';
import { type Night, PLAN_AHEAD_MS, USUAL_NIGHT } from '../core/schedule.ts';
import { cleanText, isValidText, NOTE_MAX, QUANTITY_MAX } from '../core/text.ts';
import { DAY, fromLocal, isDay, TIME_PATTERN } from '../core/time.ts';
import type { AppContext } from './homes.ts';
import type { PlanRow, ShoppingRow } from './db.ts';
import { HttpError } from './errors.ts';
import { performOp } from './items.ts';
import { allRecipes, homeItems, requireRecipe } from './recipes.ts';

const OPEN_PLANS_MAX = 40;
const ENDED_PLANS_SHOWN = 10;
const TITLE_MAX = 80;

const planFields = {
  dishes: z
    .array(z.strictObject({ recipeId: z.string().max(60), servings: z.int().min(1).max(RECIPE_LIMITS.servings) }))
    .min(1)
    .max(DISHES_MAX),
  day: z.string().refine(isDay),
  time: z.string().regex(TIME_PATTERN),
  replaces: z.int().positive().optional(),
};
export const previewBody = z.strictObject(planFields) satisfies z.ZodType<PlanRequest>;
export const planBody = z.strictObject({
  ...planFields,
  requestId: z.uuid(),
  title: z.string().max(200).optional(),
  buy: z.array(z.string().max(200)).max(400).optional(),
}) satisfies z.ZodType<NewPlan>;
export const tickBody = z.strictObject({ key: z.string().max(100), done: z.boolean() });
export const endBody = z.strictObject({ status: z.enum(['cooked', 'cancelled']) });

type Tools = Pick<AppContext, 'db' | 'clock'>;

/** The hours when this member does not want to cook: their quiet hours, or else the usual night. */
function nightOf({ db }: Tools, memberId: number): Night {
  const { quietEnabled, quietStart, quietEnd } = db.getNotificationSettings(memberId);
  return quietEnabled ? { from: quietStart, to: quietEnd } : USUAL_NIGHT;
}

/** What other open plans will use up; a meal that is long over does not count any more. */
function reservedBy({ db, clock }: Tools, counts: (plan: PlanRow) => boolean): Portion[] {
  const since = clock.now() - DAY;
  const plans = db.getOpenPlans().filter((plan) => plan.serveAt > since && counts(plan));
  return plans.flatMap(({ dishes }) => portionsOf(dishes));
}

function toDishes({ db }: Tools, choices: readonly DishChoice[]): Dish[] {
  const recipes = allRecipes(db);
  return choices.map(({ recipeId, servings }) => ({ recipe: requireRecipe(recipes, recipeId), servings }));
}

function named(dishes: readonly Dish[]): PlannedDish[] {
  return dishes.map(({ recipe, servings }) => ({ recipeId: recipe.id, name: recipe.name, servings }));
}

/** Works a plan out without storing anything. */
export function previewPlan(tools: Tools, member: Member, request: PlanRequest): PlanPreview & { from: Dish[] } {
  const { db, clock } = tools;
  const now = clock.now();
  const { timezone } = db.getHome()!;
  const serveAt = fromLocal(request.day, request.time, timezone);
  if (serveAt <= now) throw new HttpError(400, 'in_the_past', 'این ساعت گذشته است؛ ساعت دیگری انتخاب کنید.');
  if (serveAt > now + PLAN_AHEAD_MS) {
    throw new HttpError(400, 'too_far', 'حداکثر برای ۶۰ روز بعد می‌شود برنامه ریخت.');
  }
  const from = toDishes(tools, request.dishes);
  const draft = draftPlan({
    dishes: from,
    serveAt,
    now,
    timezone,
    night: nightOf(tools, member.id),
    items: homeItems(db),
    reserved: reservedBy(tools, ({ id }) => id !== request.replaces),
  });
  return { ...draft, dishes: named(from), from };
}

/** Stores a plan and puts what is missing on the shopping list. Call it inside a transaction. */
export function savePlan(tools: Tools, member: Member, request: NewPlan): Plan {
  const { db, clock } = tools;
  const earlier = db.findPlanByRequest(request.requestId);
  if (earlier) return describePlan(tools, earlier.id);

  if (request.replaces !== undefined) {
    const { status } = requirePlan(tools, request.replaces);
    if (status !== 'open') throw new HttpError(409, 'plan_is_over', 'این برنامه تمام شده است و دیگر عوض نمی‌شود.');
    // First, so that the preview below sees the list without it.
    endPlan(tools, member, request.replaces, 'cancelled');
  }
  if (db.getOpenPlans().length >= OPEN_PLANS_MAX) {
    throw new HttpError(409, 'too_many_plans', 'برنامه‌های باز زیاد شده‌اند؛ اول چند تا را تمام یا لغو کنید.');
  }
  const { from, needs, tasks, serveAt } = previewPlan(tools, member, request);
  const wanted = request.buy ? needs.filter(({ key }) => request.buy!.includes(key)) : needs.filter(({ status }) => status === 'buy');
  const title = cleanText(request.title ?? '');
  const names = from.map(({ recipe }) => recipe.name).join('، ');
  const id = db.createPlan(
    {
      requestId: request.requestId,
      title: isValidText(title, TITLE_MAX) ? title : cut(names, TITLE_MAX),
      serveAt,
      madeBy: member.id,
      dishes: from,
    },
    tasks,
    clock.now(),
  );
  for (const need of wanted) db.addShopping(id, putOnList(tools, member, need));
  db.bumpRev();
  return describePlan(tools, id);
}

function cut(text: string, max: number): string {
  const letters = [...text];
  return letters.length <= max ? text : `${letters.slice(0, max - 1).join('')}…`;
}

function putOnList(tools: Tools, member: Member, need: PlanNeed): ShoppingRow {
  const { db } = tools;
  const item = need.itemId === null ? db.findItemByKey(nameKey(need.name)) : db.findItem(need.itemId);
  const before = item?.state;
  const missing = need.missing && shoppingAmount(need.missing);
  const quantity = before?.wanted ? addQuantity(before.quantity, missing, need.name) : missing ? amountLabel(missing) : '';
  const result = performOp(tools, member, {
    opId: randomUUID(),
    type: 'add',
    name: item?.name ?? need.name,
    // Nothing keeps the one that is there.
    quantity: [...quantity].length <= QUANTITY_MAX ? quantity : '',
    note: before?.note ? '' : noteFor(tools, need, item?.name ?? need.name),
    tracked: true,
  });
  const after = result.item!;
  return {
    key: need.key,
    itemId: after.id,
    wantId: after.wantId!,
    isNew: !before?.wanted,
    wasTracked: before?.tracked ?? false,
    quantityBefore: before?.quantity ?? '',
    quantityAfter: after.quantity,
    buyBy: need.buyBy,
  };
}

/** Says what it is for and until when, and the exact name when the item of the home is called something more general. */
function noteFor({ db, clock }: Tools, need: PlanNeed, itemName: string): string {
  const exact = nameKey(need.name) === nameKey(itemName) ? '' : `${need.name} `;
  const deadline = need.buyBy <= clock.now() ? 'هر چه زودتر' : `تا ${deadlineLabel(need.buyBy, db.getHome()!.timezone)}`;
  const rest = `؛ ${deadline}`;
  return cut(`${exact}برای ${need.dishes.join('، ')}`, NOTE_MAX - rest.length) + rest;
}

/** "شنبه ۵ دی ساعت ۱۸:۳۰"; a note stays as it is, so it cannot say "tomorrow". */
function deadlineLabel(at: number, timeZone: string): string {
  const format = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const { weekday, day, month, hour, minute } = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]));
  return `${weekday} ${day} ${month} ساعت ${hour}:${minute}`;
}

/** What is on the list already is wanted for something else, so the two add up; '' when they cannot. */
function addQuantity(written: string, more: Amount | null, name: string): string {
  if (!more) return '';
  if (!written) return amountLabel(more);
  const there = parseAmount(written);
  const added = there && convert(more, there.unit, weightsOf(name));
  return added ? amountLabel({ amount: there.amount + added, unit: there.unit }) : '';
}

export function requirePlan({ db }: Tools, id: number): PlanRow {
  const plan = db.findPlan(id);
  if (!plan) throw new HttpError(404, 'plan_not_found', 'این برنامه پیدا نشد.');
  return plan;
}

/** Ends a plan that is still open; one that is over stays as it is. Call it inside a transaction. */
export function endPlan(tools: Tools, member: Member, id: number, status: Exclude<PlanStatus, 'open'>) {
  const { db, clock } = tools;
  const plan = requirePlan(tools, id);
  if (plan.status !== 'open') return;
  const shopping = db.getShopping(id);
  db.endPlan(id, status, clock.now());
  if (status === 'cooked') useIngredients(tools, member, plan, shopping);
  takeOffList(tools, member, shopping);
  db.bumpRev();
}

/** What only this plan wanted leaves the list, unless it was bought. Of what others want too, its part goes. */
function takeOffList(tools: Tools, member: Member, shopping: readonly ShoppingRow[]) {
  const { db, clock } = tools;
  for (const row of shopping) {
    const item = db.findItem(row.itemId)!;
    const { state } = item;
    if (state.wantId !== row.wantId) continue;
    const other = row.isNew ? db.findShoppingOf(row.wantId) : undefined;
    if (row.isNew && !other) {
      if (!row.wasTracked) {
        performOp(tools, member, { opId: randomUUID(), type: 'setTracked', itemId: item.id, tracked: false });
      } else if (state.stock === 'have') {
        performOp(tools, member, { opId: randomUUID(), type: 'remove', itemId: item.id });
      }
      continue;
    }
    // From now on it is on the list for that plan.
    if (other) db.inheritShopping(other, row.wasTracked);
    const quantity = withoutPart(state.quantity, row, item.name);
    if (quantity !== state.quantity) db.updateItem(item.id, { ...state, quantity }, clock.now());
  }
}

/** The quantity on the list without what a plan had added to it, as far as that can be calculated. */
function withoutPart(quantity: string, { quantityBefore, quantityAfter }: ShoppingRow, name: string): string {
  if (quantityBefore === quantityAfter) return quantity;
  if (quantity === quantityAfter) return quantityBefore;
  const now = parseAmount(quantity);
  const after = parseAmount(quantityAfter);
  if (!now || !after) return quantity;
  const before = quantityBefore ? parseAmount(quantityBefore) : { ...after, amount: 0 };
  const start = before && convert(before, now.unit, weightsOf(name));
  const end = convert(after, now.unit, weightsOf(name));
  if (start === null || end === null) return quantity;
  const left = now.amount - (end - start);
  return left > 0.01 ? amountLabel({ amount: left, unit: now.unit }) : '';
}

/** Takes what was cooked out of the pantry, as far as the amounts are known. */
function useIngredients(tools: Tools, member: Member, plan: PlanRow, shopping: readonly ShoppingRow[]) {
  const { db, clock } = tools;
  for (const { name, amount, unit } of portionsOf(plan.dishes)) {
    if (amount === null || !unit) continue;
    let left = amount;
    for (const { id, tracked } of homeItems(db).filter((item) => item.lots.length && isSameFood(item.name, name))) {
      const lots = db.getLots(id);
      const changes = useUp(lots, { amount: left, unit }, name);
      if (!changes.length) continue;
      for (const change of changes) {
        const { itemId: _, ...lot } = lots.find((other) => other.id === change.id)!;
        const used = convert({ amount: lot.amount! - change.amount, unit: lot.unit! }, unit, weightsOf(name)) ?? 0;
        left = Math.max(0, left - used);
        if (change.amount > 0) db.updateLot(lot.id, { ...lot, amount: change.amount });
        else db.endLot(lot.id, `plan:${plan.id}`, clock.now());
      }
      if (db.getLots(id).length > 0 || !tracked) continue;
      const { state } = db.findItem(id)!;
      // Something bought only for this meal does not belong to the home from now on.
      const wasOnlyForIt = shopping.some((row) => row.itemId === id && row.isNew && !row.wasTracked);
      if (wasOnlyForIt && !state.wanted) {
        performOp(tools, member, { opId: randomUUID(), type: 'setTracked', itemId: id, tracked: false });
      } else if (state.stock === 'have') {
        performOp(tools, member, { opId: randomUUID(), type: 'setStock', itemId: id, stock: 'out' });
      }
    }
  }
}

/** Ticks a step or takes the tick away. Call it inside a transaction. */
export function tickTask(tools: Tools, member: Member, id: number, key: string, done: boolean) {
  const { db, clock } = tools;
  if (requirePlan(tools, id).status !== 'open') {
    throw new HttpError(409, 'plan_is_over', 'این برنامه تمام شده است و دیگر عوض نمی‌شود.');
  }
  if (!db.tickTask(id, key, done ? { at: clock.now(), by: member.id } : null)) {
    throw new HttpError(404, 'task_not_found', 'این مرحله پیدا نشد.');
  }
  db.bumpRev();
}

/** The needs of an open plan as things are now; none for one that is over. */
function currentNeeds(tools: Tools, plan: PlanRow, items: PlanInput['items']): PlanNeed[] {
  if (plan.status !== 'open') return [];
  const { db, clock } = tools;
  return needsOf({
    dishes: plan.dishes,
    serveAt: plan.serveAt,
    now: clock.now(),
    timezone: db.getHome()!.timezone,
    night: nightOf(tools, plan.madeBy),
    items,
    // Whoever planned first has the first claim.
    reserved: reservedBy(tools, ({ id }) => id < plan.id),
  });
}

function toCard({ id, title, serveAt, status, dishes, madeBy }: PlanRow, needs: readonly PlanNeed[], tasks: Plan['tasks']): PlanCard {
  const missing = needs.filter((need) => need.status === 'buy');
  const next = status === 'open' ? tasks.find(({ doneAt }) => doneAt === null) : undefined;
  return {
    id,
    title,
    serveAt,
    status,
    dishes: named(dishes),
    madeBy,
    toBuy: missing.length,
    buyBy: missing.length ? Math.min(...missing.map(({ buyBy }) => buyBy)) : null,
    next: next ? { text: next.text, startsAt: next.startsAt } : null,
  };
}

export function describePlan(tools: Tools, id: number): Plan {
  const { db } = tools;
  const plan = requirePlan(tools, id);
  const needs = currentNeeds(tools, plan, homeItems(db));
  const tasks = db.getTasks(id);
  const added = new Set(db.getShopping(id).map(({ key }) => key));
  return { ...toCard(plan, needs, tasks), needs: needs.map((need) => ({ ...need, added: added.has(need.key) })), tasks };
}

export function listPlans(tools: Tools): Plans {
  const { db } = tools;
  const items = homeItems(db);
  const plans = [...db.getOpenPlans(), ...db.getEndedPlans(ENDED_PLANS_SHOWN)];
  return { plans: plans.map((plan) => toCard(plan, currentNeeds(tools, plan, items), db.getTasks(plan.id))) };
}
