// A backup: everything of the kitchen in one file. The key of the AI is kept elsewhere and is never in it.
// Loaded only when somebody makes or reads one: it brings zod along.
import { z } from '../zod.ts';
import { UNITS } from '../../../core/amounts.ts';
import { PLACES } from '../../../core/foods.ts';
import { COURSES, CUISINES, LEVELS, PROTEINS, STYLES, TASTES } from '../../../core/recipes.ts';
import { isDay, TIME_PATTERN } from '../../../core/time.ts';
import type { Cause, Tables } from './db.ts';
import { Refusal } from './refusal.ts';

const VERSION = 1;

const id = z.int().positive();
const moment = z.int().nonnegative();
const day = z.string().refine(isDay);
const amount = z.number().positive().nullable();
const unit = z.enum(UNITS).nullable();
const stock = z.enum(['have', 'low', 'out']);
const cause = z.custom<Cause>((value) => typeof value === 'string' && /^(user|(op|purchase|plan):\d{1,15})$/.test(value));

const step = {
  id: z.string(),
  kind: z.enum(['hands', 'heat', 'rest']),
  minutes: z.number().positive(),
  text: z.string(),
  after: z.array(z.string()),
  part: z.string(),
  uses: z.array(z.string()),
  oven: z.boolean(),
};
const recipe = z.object({
  name: z.string(),
  about: z.string(),
  cuisine: z.enum(CUISINES),
  style: z.enum(STYLES),
  course: z.enum(COURSES),
  tastes: z.array(z.enum(TASTES)),
  protein: z.enum(PROTEINS),
  level: z.enum(LEVELS),
  serves: z.number().positive(),
  keeps: z.object({ fridge: z.number(), freezer: z.number() }),
  waits: z.number(),
  with: z.array(z.string()),
  needs: z.array(z.object({ name: z.string(), amount, unit, optional: z.boolean() })),
  steps: z.array(z.object(step)).min(1),
});

const tables = z
  .object({
    lastId: z.int().nonnegative(),
    settings: z.object({ reminders: z.boolean(), night: z.object({ from: z.string().regex(TIME_PATTERN), to: z.string().regex(TIME_PATTERN) }) }),
    items: z.array(
      z.object({
        id,
        name: z.string().min(1),
        updatedAt: moment,
        state: z
          .object({
            stock,
            tracked: z.boolean(),
            wanted: z.boolean(),
            wantId: z.string().nullable(),
            quantity: z.string(),
            note: z.string(),
            addedAt: moment.nullable(),
          })
          // The rules of core/stock.ts.
          .refine((state) => state.wanted === (state.wantId !== null) && (state.stock === 'have' || (state.tracked && state.wanted))),
      }),
    ),
    purchases: z.array(
      z.object({ id, itemId: id, boughtAt: moment, voided: z.boolean(), bought: z.object({ stock, wantId: z.string(), quantity: z.string(), note: z.string() }) }),
    ),
    lots: z.array(
      z.object({
        id,
        itemId: id,
        place: z.enum(PLACES),
        amount,
        unit,
        expiresOn: day.nullable(),
        guessed: z.boolean(),
        cause,
        ended: z.object({ at: moment, by: cause }).nullable(),
      }),
    ),
    events: z.array(
      z.object({
        id,
        at: moment,
        type: z.enum(['item_added', 'item_removed', 'stock_changed', 'item_bought', 'purchase_undone', 'item_untracked', 'item_tracked', 'undone']),
        itemId: id,
        itemName: z.string(),
        detail: z.object({ wantedBefore: z.boolean(), wantedAfter: z.boolean(), stockBefore: stock, stockAfter: stock, quantity: z.string().exactOptional() }),
        purchaseId: id.exactOptional(),
      }),
    ),
    recipes: z.array(z.object({ id, recipe })),
    plans: z.array(
      z.object({
        id,
        title: z.string(),
        serveAt: moment,
        status: z.enum(['open', 'cooked', 'cancelled']),
        endedAt: moment.nullable(),
        dishes: z.array(z.object({ recipe: recipe.extend({ id: z.string() }), servings: z.number().positive() })).min(1),
        tasks: z.array(
          z.object({
            key: z.string(),
            kind: z.enum(['hands', 'heat', 'rest', 'thaw']),
            startsAt: moment,
            endsAt: moment,
            text: z.string(),
            dish: z.string(),
            part: z.string(),
            remind: z.boolean(),
            chill: z.boolean(),
            doneAt: moment.nullable(),
          }),
        ),
        shopping: z.array(
          z.object({
            key: z.string(),
            itemId: id,
            wantId: z.string(),
            isNew: z.boolean(),
            wasTracked: z.boolean(),
            quantityBefore: z.string(),
            quantityAfter: z.string(),
            buyBy: moment,
          }),
        ),
      }),
    ),
  })
  .refine(({ lastId, items, purchases, lots, events, recipes, plans }) => {
    const known = new Set(items.map((item) => item.id));
    const uses = [...purchases, ...lots, ...plans.flatMap(({ shopping }) => shopping)];
    const rows = [...items, ...purchases, ...lots, ...events, ...recipes, ...plans];
    return uses.every(({ itemId }) => known.has(itemId)) && rows.every((row) => row.id <= lastId);
  }) satisfies z.ZodType<Tables>;

const file = z.object({ app: z.literal('ashpazbashi'), version: z.literal(VERSION), savedAt: moment, tables });

export type Backup = { savedAt: number; tables: Tables };

export function writeBackup(tables: Tables, savedAt: number): string {
  return JSON.stringify({ app: 'ashpazbashi', version: VERSION, savedAt, tables });
}

/** Throws a Refusal for anything that is not a whole backup. */
export function readBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  const { app, version } = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  if (app !== 'ashpazbashi') throw new Refusal('not_a_backup', 'این فایل، پشتیبان آشپزباشی نیست.');
  if (typeof version === 'number' && version > VERSION) {
    throw new Refusal('newer_backup', 'این پشتیبان با نسخه‌ی تازه‌تری از آشپزباشی ساخته شده است؛ اول برنامه را به‌روز کنید.');
  }
  const result = file.safeParse(data);
  if (!result.success) throw new Refusal('broken_backup', 'این فایل پشتیبان خراب است و خوانده نشد.');
  return result.data;
}
