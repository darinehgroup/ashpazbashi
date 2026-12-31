import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AiStatus, PlanWish, RecipeDraft, ScanRequest, ScanResult } from '../../core/api.ts';
import { AMOUNT_MAX } from '../../core/amounts.ts';
import { foodOf } from '../../core/foods.ts';
import { displayName, isValidItemName } from '../../core/normalize.ts';
import { guessExpiry, usualPlace } from '../../core/pantry.ts';
import { DISHES_MAX } from '../../core/plan.ts';
import { localDay, localTime } from '../../core/quiet.ts';
import { RECIPE_LIMITS } from '../../core/recipes.ts';
import { cleanText } from '../../core/text.ts';
import { addDays, DAY, isDay, TIME_PATTERN } from '../../core/time.ts';
import { type Ai, AiError, type AiFailure, type SeenFood, type Usage } from '../ai/ai.ts';
import { homeOf } from '../auth.ts';
import { HttpError, parseBody } from '../errors.ts';
import type { AppContext } from '../homes.ts';
import { ENTRIES_MAX } from '../pantry.ts';
import { recipeBody, recipeCards } from '../recipes.ts';

/** Four photos as the interface sends them, which makes them smaller first. */
const SCAN_LIMIT = 8 * 1024 * 1024;
const IMAGES_MAX = 4;
/** How each kind of picture begins, in base64. */
const BEGINNINGS = { 'image/jpeg': '/9j/', 'image/png': 'iVBORw0KGgo', 'image/webp': 'UklGR' };

const scanBody = z.strictObject({
  images: z
    .array(
      z
        .strictObject({
          type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
          data: z.string().min(100).regex(/^[A-Za-z0-9+/]+={0,2}$/),
        })
        .refine(({ type, data }) => data.startsWith(BEGINNINGS[type])),
    )
    .min(1)
    .max(IMAGES_MAX),
}) satisfies z.ZodType<ScanRequest>;

const wishBody = z.strictObject({ text: z.string().transform(cleanText).pipe(z.string().min(2).max(500)) });
// Its lines matter, so it is not cleaned like a name.
const recipeWishBody = z.strictObject({ text: z.string().trim().min(2).max(6000) });

const FAILURES: Record<AiFailure, [status: number, message: string]> = {
  unreachable: [502, 'هوش مصنوعی جواب نداد؛ کمی بعد دوباره امتحان کنید.'],
  busy: [503, 'هوش مصنوعی الان شلوغ است؛ یکی دو دقیقه‌ی دیگر دوباره امتحان کنید.'],
  account: [502, 'هوش مصنوعی الان در دسترس نیست؛ کمی بعد دوباره امتحان کنید.'],
  refused: [422, 'هوش مصنوعی به این درخواست جواب نداد؛ جور دیگری بنویسید.'],
  unreadable: [502, 'جواب هوش مصنوعی به درد نخورد؛ دوباره امتحان کنید.'],
};

/** How many more requests the home can make to the AI today. */
export function aiLeft({ central, clock, homeId, db, billing }: AppContext): number {
  const now = clock.now();
  const { timezone } = db.getHome()!;
  const today = localDay(now, timezone);
  const used = central.getAiCallTimes(homeId, now - 2 * DAY).filter((at) => localDay(at, timezone) === today).length;
  return Math.max(0, billing.planOf(central.findHome(homeId)!).aiDaily - used);
}

/** Whose fault it was that nothing came of it; the home does not pay for that of others with its few requests. */
const NOT_THEIR_FAULT: ReadonlySet<string> = new Set<AiFailure>(['unreachable', 'busy', 'account']);

/** Everything here only proposes; the member looks at it and stores it with the usual requests. */
export function aiRoutes(api: FastifyInstance) {
  /** Counts the request before it is made, so that no two at the same time take the last one. */
  async function ask<T>(request: FastifyRequest, kind: 'scan' | 'wish' | 'recipe', question: (ai: Ai, usage: Usage) => Promise<T>): Promise<T> {
    const home = homeOf(request);
    const { central, clock, homeId } = home;
    const ai = home.ai.get();
    if (!ai) throw new HttpError(409, 'ai_not_configured', 'هوش مصنوعی هنوز راه‌اندازی نشده است.');
    if (aiLeft(home) === 0) {
      const { id, aiDaily } = home.billing.planOf(central.findHome(homeId)!);
      const more = id === 'pro' ? 'فردا دوباره امتحان کنید.' : 'فردا دوباره امتحان کنید، یا پلن بالاتر بگیرید.';
      throw new HttpError(429, 'ai_cap', `سهم امروز خانه از هوش مصنوعی (${aiDaily.toLocaleString('fa-IR')} درخواست) تمام شده است؛ ${more}`);
    }
    if (home.ai.isUsedUp()) throw new HttpError(503, 'ai_busy', 'هوش مصنوعی امروز خیلی شلوغ است؛ فردا دوباره امتحان کنید.');
    const { model, visionModel } = home.ai.getSettings();
    const accountId = central.findAccountOf(homeId, request.session!.member.id)?.id ?? null;
    const startedAt = clock.now();
    const id = central.startAiCall({ homeId, accountId, kind, model: kind === 'scan' ? visionModel : model }, startedAt);
    const usage: Usage = { tokensIn: 0, tokensOut: 0 };
    const end = (failure: string | null) =>
      central.endAiCall(id, { failure, ...usage, ms: clock.now() - startedAt }, failure === null || !NOT_THEIR_FAULT.has(failure));
    try {
      const answer = await question(ai, usage);
      end(null);
      return answer;
    } catch (error) {
      end(error instanceof AiError ? error.reason : 'broken');
      if (!(error instanceof AiError)) throw error;
      request.log.warn({ kind, reason: error.reason, detail: error.message }, 'the AI did not help');
      const [status, message] = FAILURES[error.reason];
      throw new HttpError(status, `ai_${error.reason}`, message);
    }
  }

  api.get('/ai', (request): AiStatus => {
    const home = homeOf(request);
    const configured = home.ai.get() !== undefined;
    return { configured, left: configured ? aiLeft(home) : 0 };
  });

  api.post('/pantry/scan', { bodyLimit: SCAN_LIMIT }, async (request): Promise<ScanResult> => {
    const { images } = parseBody(scanBody, request.body);
    const { db, clock } = homeOf(request);
    const today = localDay(clock.now(), db.getHome()!.timezone);
    const items = db.getItems();
    const known = items.map(({ name }) => name);
    const seen = await ask(request, 'scan', (it, usage) => it.readPantry({ images, known, today }, usage));
    const listed = items.filter(({ wanted }) => wanted);
    return {
      entries: seen.slice(0, ENTRIES_MAX).flatMap((food) => {
        const entry = toEntry(food, today);
        return entry ? [{ ...entry, listed: listed.some(({ name }) => displayName(name) === entry.name) }] : [];
      }),
    };
  });

  api.post('/plans/ask', async (request): Promise<PlanWish> => {
    const { text } = parseBody(wishBody, request.body);
    const home = homeOf(request);
    const { db, clock } = home;
    const cards = recipeCards(home);
    const { timezone } = db.getHome()!;
    const now = clock.now();
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long' }).format(now);
    const found = await ask(request, 'wish', (it, usage) =>
      it.readWish({
        text,
        now: `${localDay(now, timezone)} ${localTime(now, timezone)} (${weekday})`,
        recipes: cards.map(({ id, name, about, totalMinutes: minutes, missing, rescues }) => ({
          id,
          name,
          about,
          minutes,
          missing,
          rescues,
        })),
      }, usage),
    );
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
  });

  api.post('/recipes/write', async (request): Promise<RecipeDraft> => {
    const { text } = parseBody(recipeWishBody, request.body);
    const written = await ask(request, 'recipe', (it, usage) => it.writeRecipe({ text }, usage));
    const result = recipeBody.safeParse(written);
    if (result.success) return { recipe: result.data };
    request.log.warn({ problems: result.error.issues.map(({ path }) => path.join('.')) }, 'the AI wrote no usable recipe');
    const [status, message] = FAILURES.unreadable;
    throw new HttpError(status, 'ai_unreadable', message);
  });
}

/** Nothing that an AI says is taken as it is. */
function toEntry(food: SeenFood, today: string) {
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

