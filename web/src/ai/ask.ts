// The questions of the screens to the AI. It only proposes: nothing that it says is taken as it is, and nothing is
// stored before the user has looked at it. Loaded with the first question: it brings zod along.
import type { PlanWish, RecipeInput, ScanEntry, ScanImage } from '../../../core/shapes.ts';
import { AMOUNT_MAX } from '../../../core/amounts.ts';
import { foodOf } from '../../../core/foods.ts';
import { displayName, isValidItemName } from '../../../core/normalize.ts';
import { guessExpiry, usualPlace } from '../../../core/pantry.ts';
import { DISHES_MAX } from '../../../core/plan.ts';
import { localTime } from '../../../core/quiet.ts';
import { RECIPE_LIMITS } from '../../../core/recipes.ts';
import { cleanText } from '../../../core/text.ts';
import { addDays, isDay, TIME_PATTERN } from '../../../core/time.ts';
import { recipeBody } from '../kitchen/checkRecipe.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { type Ai, AiError, type SeenFood } from './ai.ts';

export type Context = { ai: Ai; kitchen: Kitchen };

/** The food in photos, ready to be looked at and put away. */
export async function scan({ ai, kitchen }: Context, images: ScanImage[]): Promise<ScanEntry[]> {
  const today = kitchen.today();
  const known = kitchen.getState().items.map(({ name }) => name);
  const seen = await ai.readPantry({ images, known, today });
  return seen.flatMap((food) => toEntry(food, today) ?? []);
}

function toEntry(food: SeenFood, today: string): ScanEntry | null {
  const name = displayName(food.name);
  if (!isValidItemName(name)) return null;
  const { unit } = food;
  const amount = food.amount !== null && food.amount > 0 && food.amount <= AMOUNT_MAX ? Math.round(food.amount * 100) / 100 : null;
  const known = foodOf(name);
  // The catalog knows better where a food belongs, unless the photo shows it frozen.
  const place = known && food.place !== 'freezer' ? usualPlace(name) : (food.place ?? usualPlace(name));
  const isPlausible = food.expiresOn !== null && isDay(food.expiresOn) && food.expiresOn > addDays(today, -400) && food.expiresOn < addDays(today, 3700);
  const guess = guessExpiry(name, place, today);
  return {
    name,
    place,
    amount: unit && amount ? amount : null,
    unit: unit && amount ? unit : null,
    expiresOn: isPlausible ? food.expiresOn : guess,
    unsure: food.unsure,
    guessed: !isPlausible && guess !== null,
  };
}

/** What meal a sentence asks for. */
export async function readWish({ ai, kitchen }: Context, text: string): Promise<PlanWish> {
  const cards = kitchen.getRecipes();
  const now = kitchen.now();
  const timeZone = kitchen.timezone();
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(now);
  const found = await ai.readWish({
    text,
    now: `${kitchen.today()} ${localTime(now, timeZone)} (${weekday})`,
    recipes: cards.map(({ id, name, about, totalMinutes: minutes, missing, rescues }) => ({ id, name, about, minutes, missing, rescues })),
  });
  const dishes = found.dishes.flatMap(({ recipeId, servings }) => {
    const card = cards.find(({ id }) => id === recipeId);
    if (!card) return [];
    const plates = Math.round(servings ?? card.serves);
    return [{ recipeId, name: card.name, servings: Math.min(RECIPE_LIMITS.servings, Math.max(1, plates)) }];
  });
  return {
    dishes: dishes.filter((dish, index) => dishes.findIndex(({ recipeId }) => recipeId === dish.recipeId) === index).slice(0, DISHES_MAX),
    day: found.day && isDay(found.day) ? found.day : null,
    time: found.time && TIME_PATTERN.test(found.time) ? found.time : null,
    unknown: found.unknown.map(cleanText).filter(Boolean).slice(0, 10),
    note: [...cleanText(found.note)].slice(0, 300).join(''),
  };
}

/** A recipe from a wish or a pasted text, that has passed the checks for every recipe. */
export async function writeRecipe({ ai }: Context, text: string): Promise<RecipeInput> {
  const result = recipeBody.safeParse(await ai.writeRecipe({ text }));
  if (result.success) return result.data;
  throw new AiError('unreadable', result.error.issues.map(({ path }) => path.join('.')).join(', '));
}

/** A tiny question, to see whether the service, the key and the models work. */
export const check = ({ ai }: Context) => ai.check();
