import { randomUUID } from 'node:crypto';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Item, Member, Plan, PlanPreview } from '../core/api.ts';
import { AMOUNT_MAX, UNITS } from '../core/amounts.ts';
import { isSameFood, PLACES } from '../core/foods.ts';
import { nameKey } from '../core/normalize.ts';
import { freshness, LOTS_MAX } from '../core/pantry.ts';
import { DISHES_MAX } from '../core/plan.ts';
import { localDay, localTime } from '../core/quiet.ts';
import { COURSES, CUISINES, PROTEINS, RECIPE_LIMITS, STYLES, TASTES } from '../core/recipes.ts';
import { DAY_PATTERN, isDay, MINUTE, TIME_PATTERN } from '../core/time.ts';
import { hashToken, homeOf } from './auth.ts';
import { HttpError } from './errors.ts';
import type { AppContext, Shared } from './homes.ts';
import { performOp } from './items.ts';
import { changeLot, endLot, putAway } from './pantry.ts';
import { describePlan, endPlan, listPlans, previewPlan, savePlan, tickTask } from './plans.ts';
import { addRecipe, recipeBody, recipeCards, recipePage } from './recipes.ts';
import { homeOfKey, KEY_IDLE_MS } from './routes/keys.ts';

const INSTRUCTIONS = `The household app of a Persian-speaking home: a shared shopping list, a pantry with places and expiry dates, a recipe bank, and meal plans that work out what to buy by when and when to start each cooking step.
Names of food, recipes and notes are Persian; write new ones in Persian too. Days and times are local to the home; get them from get_home.
To plan a meal: search_recipes, then preview_meal_plan, then plan_meal once the person agrees. plan_meal puts what is missing on the shared shopping list, which the other members see and are notified about.`;

const NAMES_MAX = 60;

const name = z.string().describe('Persian name, such as "شیر" or "برنج"');
const day = z.string().regex(DAY_PATTERN).refine(isDay).describe('Local day as YYYY-MM-DD (Gregorian)');
const time = z.string().regex(TIME_PATTERN).describe('Local time as HH:MM, 24-hour');
const amount = z.number().positive().max(AMOUNT_MAX);
const id = z.int().positive();
const amountFields = {
  amount: amount.optional().describe('Give amount and unit together, or neither'),
  unit: z.enum(UNITS).optional(),
};
const lotFields = {
  place: z.enum(PLACES).optional().describe('Where it is kept; left out, the usual place of that food'),
  ...amountFields,
  expires_on: day.optional().describe('The date on the package; left out, a usual one is guessed'),
};
const dishes = z
  .array(z.object({ recipe_id: z.string(), servings: z.int().min(1).max(RECIPE_LIMITS.servings) }))
  .min(1)
  .max(DISHES_MAX)
  .describe('Dishes of one meal, all ready at the same time');

const READ = { readOnlyHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

/** The way in for AI assistants and other programs, with a key that acts as the member who made it. */
export function mcpRoutes(scope: FastifyInstance, { homes, publicUrl, apiUrl }: Shared) {
  const handler = createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: 'ashpazbashi', title: 'آشپزباشی', version: '1.0.0' }, { instructions: INSTRUCTIONS });
    const [homeId, memberId] = authInfo!.clientId.split(':').map(Number);
    const home = homes.get(homeId!)!;
    addTools(server, home, scope.log, home.db.findMember(memberId!)!);
    return server;
  });
  // Before the server waits for its open connections: a program may be listening for changes.
  scope.addHook('preClose', () => handler.close());

  function readKey({ headers }: FastifyRequest): string | null {
    const header = headers['x-api-key'];
    if (typeof header === 'string') return header.trim();
    return /^Bearer\s+(\S+)\s*$/i.exec(headers.authorization ?? '')?.[1] ?? null;
  }

  /** The member whose key it is. */
  function findMember(key: string): { home: AppContext; member: Member } | undefined {
    const home = homes.get(homeOfKey(key));
    if (!home) return undefined;
    const { db, clock } = home;
    const row = db.findAccessKey(hashToken(key));
    const now = clock.now();
    if (!row || now - row.usedAt > KEY_IDLE_MS) return undefined;
    if (now - row.usedAt > MINUTE) db.accessKeyUsed(row.id, now);
    const member = db.findMember(row.memberId);
    return member && { home, member };
  }

  scope.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: 64 * 1024,
    onRequest: async (request, reply) => {
      reply.header('cache-control', 'no-store');
      // Assistants send no Origin; a page of somebody else's site does.
      const { origin } = request.headers;
      if (origin !== undefined && origin !== publicUrl && origin !== apiUrl) {
        throw new HttpError(403, 'bad_origin', 'این درخواست از نشانی خود برنامه نیامده است.');
      }
      const key = readKey(request);
      const found = key ? findMember(key) : undefined;
      if (!found) {
        reply.header('www-authenticate', 'Bearer realm="ashpazbashi"');
        throw new HttpError(401, 'unauthenticated', 'کلید دسترسی نیست یا دیگر کار نمی‌کند؛ از «خانه‌ی ما» کلید تازه بسازید.');
      }
      request.session = { tokenHash: '', ...found };
      // A program may listen for hours; its home stays open that long.
      reply.raw.once('close', found.home.pin());
    },
    handler: async (request, reply) => {
      const headers = Object.entries(request.headers).flatMap(([header, value]): [string, string][] =>
        // The key ends here; the tools only know the member.
        value === undefined || ['authorization', 'x-api-key', 'content-length'].includes(header) ? [] : [[header, String(value)]],
      );
      const { method, body } = request;
      const hasBody = method === 'POST';
      const web = new Request(`${apiUrl}/mcp`, { method, headers, ...(hasBody ? { body: JSON.stringify(body) } : {}) });
      const authInfo = { token: '', clientId: `${homeOf(request).homeId}:${request.session!.member.id}`, scopes: [] };
      const response = await handler.fetch(web, { authInfo, ...(hasBody ? { parsedBody: body } : {}) });
      return reply.send(response);
    },
  });
}

function addTools(server: McpServer, ctx: AppContext, log: FastifyBaseLogger, member: Member) {
  const { db, clock, streams } = ctx;
  const { timezone } = db.getHome()!;
  const local = (at: number) => `${localDay(at, timezone)} ${localTime(at, timezone)}`;

  /** What a tool answers. A refusal is for the assistant to read and correct, not an error of the protocol. */
  function answer(work: () => unknown) {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(work()) }] };
    } catch (error) {
      if (!(error instanceof HttpError)) log.error(error);
      const text = error instanceof HttpError ? error.message : 'خطایی در سرور رخ داد؛ دوباره امتحان کنید.';
      return { content: [{ type: 'text' as const, text }], isError: true };
    }
  }

  /** The same for a tool that changes something: all of it or nothing, and the other members see it at once. */
  function change(work: () => unknown) {
    const result = answer(() => db.tx(work));
    streams.publish();
    return result;
  }

  function findItem(wanted: string): Item {
    const items = db.getItems();
    const same = items.filter((item) => isSameFood(item.name, wanted));
    const item = items.find((other) => nameKey(other.name) === nameKey(wanted)) ?? (same.length === 1 ? same[0] : undefined);
    if (item) return item;
    const near = same.length ? ` نزدیک‌ها: ${same.map((other) => other.name).join('، ')}.` : '';
    throw new HttpError(404, 'item_not_found', `قلمی با نام «${wanted}» در خانه نیست.${near}`);
  }

  function toEntry(input: { name: string; place?: (typeof PLACES)[number]; amount?: number; unit?: (typeof UNITS)[number]; expires_on?: string }) {
    if ((input.amount === undefined) !== (input.unit === undefined)) {
      throw new HttpError(400, 'invalid_amount', `برای «${input.name}» مقدار و واحد را با هم بدهید.`);
    }
    return { name: input.name, place: input.place, amount: input.amount, unit: input.unit, expiresOn: input.expires_on };
  }

  function showItem({ name, stock, lots = [] }: Item) {
    const today = localDay(clock.now(), timezone);
    return {
      name,
      stock,
      lots: lots.map((lot) => ({
        lot_id: lot.id,
        place: lot.place,
        amount: lot.amount,
        unit: lot.unit,
        expires_on: lot.expiresOn,
        expiry_is_a_guess: lot.guessed,
        freshness: freshness(lot, today),
      })),
    };
  }

  function showNeeds(needs: PlanPreview['needs']) {
    return needs.map((need) => ({
      key: need.key,
      name: need.name,
      amount: need.amount,
      unit: need.unit,
      status: need.status,
      reason: need.reason,
      on_shopping_list: need.listed,
      buy_by: need.status === 'have' ? undefined : local(need.buyBy),
      not_before: need.notBefore ?? undefined,
    }));
  }

  function showTask({ key, kind, startsAt, endsAt, text, dish, part, chill }: PlanPreview['tasks'][number]) {
    const place = [dish, part].filter(Boolean).join(' / ');
    return { step: key, kind, starts: local(startsAt), ends: local(endsAt), dish: place, text, then_refrigerate: chill || undefined };
  }

  function showPlan(plan: Plan) {
    return {
      plan_id: plan.id,
      title: plan.title,
      serve_at: local(plan.serveAt),
      status: plan.status,
      dishes: plan.dishes.map(({ recipeId, name, servings }) => ({ recipe_id: recipeId, name, servings })),
      needs: showNeeds(plan.needs),
      steps: plan.tasks.map((task) => ({ ...showTask(task), done: task.doneAt !== null })),
    };
  }

  server.registerTool(
    'get_home',
    { description: 'The home, its local day and time now, and its members. Call it first to work out days like "tomorrow".', inputSchema: z.object({}), annotations: READ },
    async () =>
      answer(() => {
        const now = clock.now();
        return {
          name: db.getHome()!.name,
          timezone,
          now: local(now),
          weekday: new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long' }).format(now),
          you_act_as: member.name,
          members: db.getMembers().filter(({ removed }) => !removed).map((other) => other.name),
        };
      }),
  );

  server.registerTool(
    'list_shopping',
    { description: 'What is on the shared shopping list now.', inputSchema: z.object({}), annotations: READ },
    async () =>
      answer(() => {
        const names = new Map(db.getMembers().map((other) => [other.id, other.name]));
        const wanted = db.getItems().filter((item) => item.wanted);
        return wanted.map((item) => ({
          name: item.name,
          quantity: item.quantity || undefined,
          note: item.note || undefined,
          added_by: item.addedBy === null ? undefined : names.get(item.addedBy),
          stock_at_home: item.tracked ? item.stock : undefined,
        }));
      }),
  );

  server.registerTool(
    'add_shopping',
    {
      description: 'Puts things on the shared shopping list. One that is there already only gets the new quantity or note.',
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              name,
              quantity: z.string().optional().describe('Free text, such as "۲ کیلو" or "۳ بسته"'),
              note: z.string().optional(),
            }),
          )
          .min(1)
          .max(NAMES_MAX),
      }),
      annotations: ADD,
    },
    async ({ items }) =>
      change(() =>
        items.map((item) => {
          const { name, quantity = '', note = '' } = item;
          const { status, item: after } = performOp(ctx, member, { opId: randomUUID(), type: 'add', name, quantity, note, tracked: true });
          return { name: after!.name, status, quantity: after!.quantity || undefined };
        }),
      ),
  );

  server.registerTool(
    'remove_shopping',
    { description: 'Takes things off the shopping list without buying them.', inputSchema: z.object({ names: z.array(name).min(1).max(NAMES_MAX) }), annotations: CHANGE },
    async ({ names }) =>
      change(() =>
        names.map((wanted) => {
          const item = findItem(wanted);
          return { name: item.name, status: performOp(ctx, member, { opId: randomUUID(), type: 'remove', itemId: item.id }).status };
        }),
      ),
  );

  server.registerTool(
    'mark_bought',
    {
      description: 'Records that things on the shopping list were bought; they leave the list and go into the pantry.',
      inputSchema: z.object({ items: z.array(z.object({ name, ...lotFields })).min(1).max(NAMES_MAX) }),
      annotations: CHANGE,
    },
    async ({ items }) =>
      change(() =>
        items.map((input) => {
          const item = findItem(input.name);
          if (!item.wanted) throw new HttpError(409, 'not_wanted', `«${item.name}» روی لیست خرید نیست.`);
          const isPlain = !input.place && input.amount === undefined && !input.unit && !input.expires_on;
          if (isPlain) performOp(ctx, member, { opId: randomUUID(), type: 'buy', itemId: item.id, wantId: item.wantId! });
          else putAway(ctx, member, { requestId: randomUUID(), entries: [toEntry({ ...input, name: item.name })] });
          return showItem(db.getItem(item.id));
        }),
      ),
  );

  server.registerTool(
    'list_pantry',
    {
      description: 'What the home has: the stock of each item (have, low, out) and, where recorded, its lots with place, amount and expiry date.',
      inputSchema: z.object({
        place: z.enum(PLACES).optional(),
        expiring_only: z.boolean().optional().describe('Only what spoils within 3 days or is past its date'),
      }),
      annotations: READ,
    },
    async ({ place, expiring_only: isExpiring = false }) =>
      answer(() => {
        const items = db.getItems().filter((item) => item.tracked).map(showItem);
        if (!place && !isExpiring) return items;
        return items.flatMap((item) => {
          const lots = item.lots.filter((lot) => (!place || lot.place === place) && (!isExpiring || ['soon', 'over'].includes(lot.freshness ?? '')));
          return lots.length ? [{ ...item, lots }] : [];
        });
      }),
  );

  server.registerTool(
    'add_to_pantry',
    {
      description: `Records food that is at home. What is on the shopping list counts as bought. An item can have up to ${LOTS_MAX} lots.`,
      inputSchema: z.object({ items: z.array(z.object({ name, ...lotFields })).min(1).max(NAMES_MAX) }),
      annotations: ADD,
    },
    async ({ items }) =>
      change(() => {
        const result = putAway(ctx, member, { requestId: randomUUID(), entries: items.map(toEntry) });
        return { items: result.items.map(showItem), counted_as_bought: result.bought };
      }),
  );

  server.registerTool(
    'update_pantry_lot',
    {
      description: 'Changes one lot of the pantry, or takes it away. Get lot_id from list_pantry.',
      inputSchema: z.object({
        lot_id: id,
        place: z.enum(PLACES).optional(),
        ...amountFields,
        expires_on: day.optional(),
        remove: z.enum(['used_up', 'mistake']).optional().describe('used_up: the last lot of an item also puts it on the shopping list'),
      }),
      annotations: CHANGE,
    },
    async ({ lot_id: lotId, remove, ...input }) =>
      change(() => {
        if (remove) return showItem(db.getItem(endLot(ctx, member, lotId, remove === 'used_up')));
        const { name: _, ...entry } = toEntry({ ...input, name: '' });
        return showItem(db.getItem(changeLot(ctx, lotId, entry)));
      }),
  );

  server.registerTool(
    'set_stock',
    {
      description: 'Says whether the home has enough of an item. low and out put it on the shopping list; have takes it off.',
      inputSchema: z.object({ items: z.array(z.object({ name, stock: z.enum(['have', 'low', 'out']) })).min(1).max(NAMES_MAX) }),
      annotations: CHANGE,
    },
    async ({ items }) =>
      change(() =>
        items.map(({ name: wanted, stock }) => {
          const item = findItem(wanted);
          return showItem(performOp(ctx, member, { opId: randomUUID(), type: 'setStock', itemId: item.id, stock }).item!);
        }),
      ),
  );

  server.registerTool(
    'search_recipes',
    {
      description: 'Finds recipes by words, kitchen, taste, time and what is at home. missing counts the ingredients to buy; uses_expiring names food at home that spoils soon.',
      inputSchema: z.object({
        query: z.string().optional().describe('Persian words from the name or the ingredients'),
        cuisine: z.enum(CUISINES).optional(),
        style: z.enum(STYLES).optional(),
        course: z.enum(COURSES).optional(),
        taste: z.enum(TASTES).optional(),
        protein: z.enum(PROTEINS).optional(),
        max_minutes: z.int().positive().optional().describe('From the first step to the table'),
        max_missing: z.int().min(0).optional(),
        limit: z.int().min(1).max(100).default(20),
      }),
      annotations: READ,
    },
    async (filter) =>
      answer(() => {
        const words = (filter.query ?? '').split(/\s+/).map(nameKey).filter(Boolean);
        const found = recipeCards(ctx).filter((card) => {
          const text = nameKey([card.name, card.about, ...card.foods].join(' '));
          return (
            words.every((word) => text.includes(word)) &&
            (!filter.cuisine || card.cuisine === filter.cuisine) &&
            (!filter.style || card.style === filter.style) &&
            (!filter.course || card.course === filter.course) &&
            (!filter.taste || card.tastes.includes(filter.taste)) &&
            (!filter.protein || card.protein === filter.protein) &&
            card.totalMinutes <= (filter.max_minutes ?? Infinity) &&
            card.missing <= (filter.max_missing ?? Infinity)
          );
        });
        const shown = found.toSorted((a, b) => a.missing - b.missing).slice(0, filter.limit);
        return {
          found: found.length,
          recipes: shown.map((card) => ({
            recipe_id: card.id,
            name: card.name,
            about: card.about,
            cuisine: card.cuisine,
            style: card.style,
            course: card.course,
            tastes: card.tastes,
            total_minutes: card.totalMinutes,
            hands_minutes: card.handsMinutes,
            keeps_days: card.keeps,
            missing: card.missing,
            uses_expiring: card.rescues.length ? card.rescues : undefined,
          })),
        };
      }),
  );

  server.registerTool(
    'get_recipe',
    { description: 'A whole recipe, with what of it is at home.', inputSchema: z.object({ recipe_id: z.string() }), annotations: READ },
    async ({ recipe_id: recipeId }) =>
      answer(() => {
        const { recipe, stock, totalMinutes, handsMinutes, with: sides } = recipePage(ctx, recipeId);
        const needs = recipe.needs.map((need, index) => ({ ...need, at_home: stock[index]!.status }));
        return { ...recipe, needs, with: sides, total_minutes: totalMinutes, hands_minutes: handsMinutes };
      }),
  );

  server.registerTool(
    'add_recipe',
    {
      description:
        'Stores a recipe of the home. The planner calculates backwards from the meal, so every step needs its kind (hands: the cook is busy; heat: cooks alone; rest: nobody has to be there), its minutes, and after: the ids of the steps that must be finished before it. uses has names from needs, letter for letter.',
      inputSchema: recipeBody,
      annotations: ADD,
    },
    async (recipe) => change(() => ({ recipe_id: addRecipe(ctx, member.id, recipe) })),
  );

  const toRequest = (input: { dishes: { recipe_id: string; servings: number }[]; day: string; time: string }) => ({
    dishes: input.dishes.map(({ recipe_id: recipeId, servings }) => ({ recipeId, servings })),
    day: input.day,
    time: input.time,
  });

  server.registerTool(
    'preview_meal_plan',
    {
      description:
        'Works out, without storing anything, what is missing for a meal, by when to buy it, and when to start each step so that everything is ready on time. In needs, status buy is missing, check means somebody should look (reason says why), have is at home.',
      inputSchema: z.object({ dishes, day, time }),
      annotations: READ,
    },
    async (input) =>
      answer(() => {
        const plan = previewPlan(ctx, member, toRequest(input));
        return {
          serve_at: local(plan.serveAt),
          too_late: plan.late,
          soonest_possible: plan.soonest === null ? undefined : local(plan.soonest),
          needs: showNeeds(plan.needs),
          steps: plan.tasks.map(showTask),
        };
      }),
  );

  server.registerTool(
    'plan_meal',
    {
      description: 'Stores a meal plan, puts what is missing on the shared shopping list, and reminds the member of deadlines and steps.',
      inputSchema: z.object({
        dishes,
        day,
        time,
        title: z.string().optional(),
        buy: z.array(z.string()).optional().describe('Keys of the needs from the preview that go on the list; left out, all with status buy'),
      }),
      annotations: ADD,
    },
    async (input) => {
      const { title, buy } = input;
      return change(() => showPlan(savePlan(ctx, member, { ...toRequest(input), requestId: randomUUID(), title, buy })));
    },
  );

  server.registerTool(
    'list_meal_plans',
    { description: 'The open meal plans, the next meal first, and the last few that are over.', inputSchema: z.object({}), annotations: READ },
    async () =>
      answer(() =>
        listPlans(ctx).plans.map((plan) => ({
          plan_id: plan.id,
          title: plan.title,
          serve_at: local(plan.serveAt),
          status: plan.status,
          still_to_buy: plan.toBuy,
          buy_by: plan.buyBy === null ? undefined : local(plan.buyBy),
          next_step: plan.next ? { starts: local(plan.next.startsAt), text: plan.next.text } : undefined,
        })),
      ),
  );

  server.registerTool(
    'get_meal_plan',
    { description: 'One meal plan with its needs as things are now and all its steps.', inputSchema: z.object({ plan_id: id }), annotations: READ },
    async ({ plan_id: planId }) => answer(() => showPlan(describePlan(ctx, planId))),
  );

  server.registerTool(
    'tick_step',
    {
      description: 'Marks a step of a meal plan as done, or not done.',
      inputSchema: z.object({ plan_id: id, step: z.string(), done: z.boolean().default(true) }),
      annotations: ADD,
    },
    async ({ plan_id: planId, step, done }) =>
      change(() => {
        tickTask(ctx, member, planId, step, done);
        return showPlan(describePlan(ctx, planId));
      }),
  );

  server.registerTool(
    'end_meal_plan',
    {
      description: 'Ends a meal plan. cooked takes the used amounts out of the pantry; cancelled takes what only this plan wanted off the shopping list.',
      inputSchema: z.object({ plan_id: id, status: z.enum(['cooked', 'cancelled']) }),
      annotations: CHANGE,
    },
    async ({ plan_id: planId, status }) =>
      change(() => {
        endPlan(ctx, member, planId, status);
        const { title, status: now } = describePlan(ctx, planId);
        return { plan_id: planId, title, status: now };
      }),
  );
}
