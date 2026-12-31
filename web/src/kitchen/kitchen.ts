// The kitchen: everything the screens can read and do. It answers at once, from memory; what changes is written to
// the device right after. No DOM here, so node:test can run it.
import type {
  HistoryEvent,
  LotChange,
  NewPlan,
  Op,
  OpResult,
  PantryEntry,
  PantryResult,
  Plan,
  PlanCard,
  PlanPreview,
  PlanRequest,
  PlanStatus,
  RecipeCard,
  RecipeInput,
  RecipePage,
  Settings,
  State,
} from '../../../core/shapes.ts';
import { localDay } from '../../../core/quiet.ts';
import { MINUTE } from '../../../core/time.ts';
import { createDb, EMPTY, type PlanRow, type Tables } from './db.ts';
import { performOp, type Tools, UNDO_BUY_MS } from './items.ts';
import { changeLot, endLot, putAway } from './pantry.ts';
import { describePlan, endPlan, listPlans, previewPlan, savePlan, tickTask } from './plans.ts';
import { addRecipe, recipeCards, recipePage } from './recipes.ts';
import { Refusal } from './refusal.ts';

export type Kitchen = ReturnType<typeof createKitchen>;

type Options = {
  tables?: Tables;
  now?(): number;
  timezone?(): string;
  /** Gets every change, with the tables as they were before it. */
  onChange?(next: Tables, before: Tables): void;
};

const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function createKitchen({ tables = EMPTY, now = Date.now, timezone = deviceTimezone, onChange }: Options = {}) {
  const db = createDb(tables);
  const tools: Tools = { db, now, timezone, undos: new Map() };
  const listeners = new Set<() => void>();
  /** What has been worked out since the last change; some of it takes a while on a phone. */
  let worked = new Map<string, unknown>();
  db.tidy(now());

  function changed() {
    worked = new Map();
    for (const listener of listeners) listener();
  }

  /** Changes something, completely or not at all; a Refusal says why not. */
  function change<T>(work: () => T): T {
    const before = db.getTables();
    const result = db.tx(work);
    if (db.getTables() !== before) {
      onChange?.(db.getTables(), before);
      changed();
    }
    return result;
  }

  /** The same object until something changes. What also depends on the clock is worked out anew every minute. */
  function read<T>(key: string, work: () => T, minutely = false): T {
    const place = minutely ? `${key} ${Math.floor(now() / MINUTE)}` : key;
    if (!worked.has(place)) worked.set(place, work());
    return worked.get(place) as T;
  }

  /** Undefined for what is not there any more. */
  function orNothing<T>(work: () => T): T | undefined {
    try {
      return work();
    } catch (error) {
      if (error instanceof Refusal) return undefined;
      throw error;
    }
  }

  const today = () => localDay(now(), timezone());

  return {
    now,
    timezone,
    today,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    getState: (): State =>
      read('state', () => ({ items: db.getItems(), recentPurchases: db.getRecentPurchases(now() - UNDO_BUY_MS) }), true),
    perform: (op: Op): OpResult => change(() => performOp(tools, op)),
    putAway: (entries: readonly PantryEntry[]): PantryResult => change(() => putAway(tools, entries)),
    changeLot: (id: number, part: LotChange) => change(() => changeLot(tools, id, part)),
    /** finished: it was used up; otherwise it was only a mistake. */
    endLot: (id: number, finished: boolean) => change(() => endLot(tools, id, finished)),

    getRecipes: (): RecipeCard[] => read(`recipes ${today()}`, () => recipeCards(tools)),
    findRecipe: (id: string): RecipePage | undefined => read(`recipe ${today()} ${id}`, () => orNothing(() => recipePage(tools, id))),
    /** Throws a Refusal for one that makes no sense, or that is there already; else tells its id. */
    async addRecipe(input: RecipeInput): Promise<string> {
      const { recipeBody } = await import('./checkRecipe.ts');
      const checked = recipeBody.safeParse(input);
      if (!checked.success) throw new Refusal('invalid_recipe', 'رسپی کامل نیست؛ مواد و مرحله‌ها را نگاه کنید.');
      return change(() => addRecipe(tools, checked.data));
    },
    deleteRecipe: (id: string): boolean => change(() => db.deleteRecipe(id)),

    getPlans: (): PlanCard[] => read('plans', () => listPlans(tools), true),
    findPlan: (id: number): Plan | undefined => read(`plan ${id}`, () => orNothing(() => describePlan(tools, id)), true),
    previewPlan(request: PlanRequest): PlanPreview {
      const { from: _, ...preview } = previewPlan(tools, request);
      return preview;
    },
    savePlan: (plan: NewPlan): Plan => change(() => savePlan(tools, plan)),
    endPlan: (id: number, status: Exclude<PlanStatus, 'open'>) => change(() => endPlan(tools, id, status)),
    tickTask: (id: number, key: string, done: boolean) => change(() => tickTask(tools, id, key, done)),
    /** With what it takes to remind of them. */
    getOpenPlans: (): PlanRow[] => db.getOpenPlans(),

    /** Newest first. */
    getHistory: (options: { limit: number; onlyPurchases: boolean }): HistoryEvent[] =>
      read(`history ${options.limit} ${options.onlyPurchases}`, () => db.getHistory(options)),

    getSettings: (): Settings => db.getSettings(),
    setSettings: (part: Partial<Settings>) => change(() => db.setSettings({ ...db.getSettings(), ...part })),

    getTables: () => db.getTables(),
    /** A backup takes the place of everything. */
    restore: (next: Tables) => change(() => db.setTables(next)),
    /** Another window has changed something, and has written it down already. */
    takeOver(next: Tables) {
      db.setTables(next);
      changed();
    },
  };
}

