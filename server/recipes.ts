import { z } from 'zod';
import type { RecipeCard, RecipeInput, RecipePage } from '../core/api.ts';
import { AMOUNT_MAX, UNITS } from '../core/amounts.ts';
import { isSameFood } from '../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../core/normalize.ts';
import { freshness } from '../core/pantry.ts';
import { type HomeItem, stockOf } from '../core/plan.ts';
import { localDay } from '../core/quiet.ts';
import {
  COURSES,
  CUISINES,
  LEVELS,
  PROTEINS,
  type Recipe,
  RECIPE_LIMITS as LIMITS,
  stepsProblem,
  STYLES,
  TASTES,
} from '../core/recipes.ts';
import { minutesNeeded } from '../core/schedule.ts';
import { cleanText, isValidText } from '../core/text.ts';
import type { AppContext } from './homes.ts';
import { cookbook } from './cookbook/index.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

export const OWN_RECIPES_MAX = 300;

const text = (max: number) => z.string().transform(cleanText).refine((value) => isValidText(value, max));
const count = (max: number) => z.int().min(0).max(max);

export const recipeBody = z.strictObject({
  name: z.string().transform(displayName).refine(isValidItemName),
  about: z.string().transform(cleanText).pipe(z.string().max(LIMITS.about)).default(''),
  cuisine: z.enum(CUISINES),
  style: z.enum(STYLES),
  course: z.enum(COURSES),
  tastes: z.array(z.enum(TASTES)).max(TASTES.length),
  protein: z.enum(PROTEINS),
  level: z.enum(LEVELS),
  serves: z.int().min(1).max(LIMITS.servings),
  keeps: z.strictObject({ fridge: count(60), freezer: count(365) }),
  waits: count(24 * 60),
  needs: z
    .array(
      z
        .strictObject({
          name: z.string().transform(displayName).refine(isValidItemName),
          amount: z.number().positive().max(AMOUNT_MAX).nullable(),
          unit: z.enum(UNITS).nullable(),
          optional: z.boolean(),
        })
        .refine(({ amount, unit }) => (amount === null) === (unit === null)),
    )
    .min(1)
    .max(LIMITS.needs),
  steps: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[\w-]{1,30}$/),
        kind: z.enum(['hands', 'heat', 'rest']),
        minutes: z.int().min(1).max(LIMITS.minutes),
        text: text(LIMITS.text),
        after: z.array(z.string()).max(LIMITS.steps),
        part: z.string().transform(cleanText).pipe(z.string().max(30)).default(''),
        uses: z.array(z.string().transform(displayName)).max(LIMITS.needs),
        oven: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(LIMITS.steps)
    .refine((steps) => stepsProblem(steps) === null),
}) satisfies z.ZodType<unknown, RecipeInput>;

/** The recipes of the home, then those of the program. */
export function allRecipes(db: Db): Recipe[] {
  return [...db.getRecipes(), ...cookbook];
}

export function isOwn({ id }: Pick<Recipe, 'id'>): boolean {
  return id.startsWith('home-');
}

export function requireRecipe(recipes: readonly Recipe[], id: string): Recipe {
  const recipe = recipes.find((other) => other.id === id);
  if (!recipe) throw new HttpError(404, 'recipe_not_found', 'این رسپی پیدا نشد؛ شاید حذف شده باشد.');
  return recipe;
}

/** Everything of the home that a plan can use or has to look at. */
export function homeItems(db: Db): HomeItem[] {
  return db.getItems().map(({ lots = [], ...item }) => ({ ...item, lots }));
}

function timesOf({ steps }: Recipe) {
  return {
    handsMinutes: steps.reduce((sum, { kind, minutes }) => sum + (kind === 'hands' ? minutes : 0), 0),
    totalMinutes: minutesNeeded(steps.map((step) => ({ ...step, key: step.id, waits: 0 }))),
  };
}

export function recipeCards({ db, clock }: Pick<AppContext, 'db' | 'clock'>): RecipeCard[] {
  const items = homeItems(db);
  const today = localDay(clock.now(), db.getHome()!.timezone);
  const spoiling = items.filter(({ lots }) => lots.some((lot) => freshness(lot, today) === 'soon'));
  return allRecipes(db).map((recipe) => {
    const { needs, steps: _, ...card } = recipe;
    return {
      ...card,
      ...timesOf(recipe),
      missing: stockOf(recipe, items, today).filter(({ status }) => status === 'buy').length,
      rescues: spoiling.filter(({ name }) => needs.some((need) => isSameFood(need.name, name))).map(({ name }) => name),
      foods: needs.map(({ name }) => name),
      own: isOwn(recipe),
    };
  });
}

export function recipePage({ db, clock }: Pick<AppContext, 'db' | 'clock'>, id: string): RecipePage {
  const recipes = allRecipes(db);
  const recipe = requireRecipe(recipes, id);
  return {
    recipe,
    own: isOwn(recipe),
    ...timesOf(recipe),
    stock: stockOf(recipe, homeItems(db), localDay(clock.now(), db.getHome()!.timezone)),
    with: recipe.with.flatMap((other) => {
      const found = recipes.find((each) => each.id === other);
      return found ? [{ id: found.id, name: found.name }] : [];
    }),
  };
}

/** Stores a recipe of the home and returns its id. Call it inside a transaction. */
export function addRecipe({ db, clock }: Pick<AppContext, 'db' | 'clock'>, memberId: number, input: z.output<typeof recipeBody>): string {
  const recipes = allRecipes(db);
  if (recipes.filter(isOwn).length >= OWN_RECIPES_MAX) {
    throw new HttpError(409, 'too_many_recipes', 'جای رسپی‌های خانه پر شده است؛ اول چند تا را حذف کنید.');
  }
  if (recipes.some(({ name }) => nameKey(name) === nameKey(input.name))) {
    throw new HttpError(409, 'name_taken', 'رسپی دیگری با این نام هست؛ نام دیگری بگذارید.');
  }
  // A step can only use what is in the list; the planner looks the rest up by name.
  const names = new Map(input.needs.map(({ name }) => [nameKey(name), name]));
  const steps = input.steps.map((step) => ({ ...step, uses: step.uses.flatMap((name) => names.get(nameKey(name)) ?? []) }));
  const id = db.createRecipe({ ...input, steps, with: [] }, memberId, clock.now());
  db.bumpRev();
  return id;
}
