// The rules for a recipe that somebody or an AI has written. Loaded only when one is: it brings zod along.
import { z } from '../zod.ts';
import type { RecipeInput } from '../../../core/shapes.ts';
import { AMOUNT_MAX, UNITS } from '../../../core/amounts.ts';
import { displayName, isValidItemName } from '../../../core/normalize.ts';
import { COURSES, CUISINES, LEVELS, PROTEINS, RECIPE_LIMITS as LIMITS, stepsProblem, STYLES, TASTES } from '../../../core/recipes.ts';
import { cleanText, isValidText } from '../../../core/text.ts';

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

export type CheckedRecipe = z.output<typeof recipeBody>;
