import type { RecipeCard, RecipePage } from '../../../core/shapes.ts';
import { isSameFood } from '../../../core/foods.ts';
import { nameKey } from '../../../core/normalize.ts';
import { freshness } from '../../../core/pantry.ts';
import { stockOf } from '../../../core/plan.ts';
import { localDay } from '../../../core/quiet.ts';
import type { Recipe } from '../../../core/recipes.ts';
import { minutesNeeded } from '../../../core/schedule.ts';
import { cookbook } from '../../../core/cookbook/index.ts';
import type { CheckedRecipe } from './checkRecipe.ts';
import type { Db } from './db.ts';
import type { Tools } from './items.ts';
import { Refusal } from './refusal.ts';

export const OWN_RECIPES_MAX = 300;

/** The recipes of the home, then those of the program. */
export function allRecipes(db: Db): Recipe[] {
  return [...db.getRecipes(), ...cookbook];
}

export function isOwn({ id }: Pick<Recipe, 'id'>): boolean {
  return id.startsWith('home-');
}

export function requireRecipe(recipes: readonly Recipe[], id: string): Recipe {
  const recipe = recipes.find((other) => other.id === id);
  if (!recipe) throw new Refusal('recipe_not_found', 'این رسپی پیدا نشد؛ شاید حذف شده باشد.');
  return recipe;
}

function timesOf({ steps }: Recipe) {
  return {
    handsMinutes: steps.reduce((sum, { kind, minutes }) => sum + (kind === 'hands' ? minutes : 0), 0),
    totalMinutes: minutesNeeded(steps.map((step) => ({ ...step, key: step.id, waits: 0 }))),
  };
}

export function recipeCards({ db, now, timezone }: Tools): RecipeCard[] {
  const items = db.getItems();
  const today = localDay(now(), timezone());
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

export function recipePage({ db, now, timezone }: Tools, id: string): RecipePage {
  const recipes = allRecipes(db);
  const recipe = requireRecipe(recipes, id);
  return {
    recipe,
    own: isOwn(recipe),
    ...timesOf(recipe),
    stock: stockOf(recipe, db.getItems(), localDay(now(), timezone())),
    with: recipe.with.flatMap((other) => {
      const found = recipes.find((each) => each.id === other);
      return found ? [{ id: found.id, name: found.name }] : [];
    }),
  };
}

/** Stores a recipe that has passed checkRecipe, and returns its id. Call it inside a transaction. */
export function addRecipe({ db }: Tools, input: CheckedRecipe): string {
  const recipes = allRecipes(db);
  if (recipes.filter(isOwn).length >= OWN_RECIPES_MAX) {
    throw new Refusal('too_many_recipes', 'جای رسپی‌های خانه پر شده است؛ اول چند تا را حذف کنید.');
  }
  if (recipes.some(({ name }) => nameKey(name) === nameKey(input.name))) {
    throw new Refusal('name_taken', 'رسپی دیگری با این نام هست؛ نام دیگری بگذارید.');
  }
  // A step can only use what is in the list; the planner looks the rest up by name.
  const names = new Map(input.needs.map(({ name }) => [nameKey(name), name]));
  const steps = input.steps.map((step) => ({ ...step, uses: step.uses.flatMap((name) => names.get(nameKey(name)) ?? []) }));
  return db.createRecipe({ ...input, steps, with: [] });
}
