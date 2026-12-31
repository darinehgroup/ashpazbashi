// Everything the app remembers, in memory. A row is never changed, only replaced, and so is every table: the ones
// that are the same object as before have not changed, and an old set of tables is still whole. No DOM here.
import type { HistoryEvent, Item, PlanStatus, Purchase, Settings } from '../../../core/shapes.ts';
import { nameKey } from '../../../core/normalize.ts';
import type { Lot, LotState } from '../../../core/pantry.ts';
import type { Dish, PlanTask } from '../../../core/plan.ts';
import type { Recipe } from '../../../core/recipes.ts';
import { USUAL_NIGHT } from '../../../core/schedule.ts';
import { type BoughtState, type ItemChange, type ItemEventType, type ItemState, NEW_ITEM } from '../../../core/stock.ts';
import { DAY } from '../../../core/time.ts';

export type ItemRow = { id: number; name: string; state: ItemState; updatedAt: number };
export type PurchaseRow = { id: number; itemId: number; boughtAt: number; voided: boolean; bought: BoughtState };
/** What has brought or ended a lot, to undo both together. */
export type Cause = `op:${number}` | `purchase:${number}` | `plan:${number}` | 'user';
export type LotRow = LotState & { id: number; itemId: number; cause: Cause; ended: { at: number; by: Cause } | null };
export type EventRow = { id: number; at: number; type: ItemEventType; itemId: number; itemName: string; detail: ItemChange; purchaseId?: number };
export type RecipeRow = { id: number; recipe: Omit<Recipe, 'id'> };
export type TaskRow = PlanTask & { doneAt: number | null };
/** What a plan put on the shopping list, and how it was there before. */
export type ShoppingRow = {
  key: string;
  itemId: number;
  wantId: string;
  /** Nothing else wanted it, so it leaves the list with the plan. */
  isNew: boolean;
  wasTracked: boolean;
  quantityBefore: string;
  quantityAfter: string;
  buyBy: number;
};
export type PlanRow = {
  id: number;
  title: string;
  serveAt: number;
  status: PlanStatus;
  endedAt: number | null;
  /** With the whole recipes: a plan stays as it was made. */
  dishes: Dish[];
  tasks: TaskRow[];
  shopping: ShoppingRow[];
};

export type Tables = {
  /** The last number that was given to a row of any table. A number is never used again. */
  lastId: number;
  settings: Settings;
  items: readonly ItemRow[];
  purchases: readonly PurchaseRow[];
  lots: readonly LotRow[];
  /** The oldest first. */
  events: readonly EventRow[];
  recipes: readonly RecipeRow[];
  plans: readonly PlanRow[];
};

export const EMPTY: Tables = {
  lastId: 0,
  settings: { reminders: true, night: USUAL_NIGHT },
  items: [],
  purchases: [],
  lots: [],
  events: [],
  recipes: [],
  plans: [],
};

const RECENT_MAX = 30;
/** Years of an ordinary home. */
const EVENTS_MAX = 10_000;
const ENDED_PLANS_KEPT = 50;
/** An ended lot is only kept for the undo of a purchase, which has a day. */
const ENDED_LOTS_MS = 2 * DAY;

export type Db = ReturnType<typeof createDb>;

export function createDb(start: Tables) {
  let tables = start;

  const set = (part: Partial<Tables>) => void (tables = { ...tables, ...part });
  const nextId = () => {
    set({ lastId: tables.lastId + 1 });
    return tables.lastId;
  };
  function requireRow<T extends { id: number }>(rows: readonly T[], id: number): T {
    const row = rows.find((each) => each.id === id);
    if (!row) throw new Error(`There is no row ${id}.`);
    return row;
  }
  const replace = <T extends { id: number }>(rows: readonly T[], id: number, part: Partial<T>) =>
    rows.map((row) => (row.id === id ? { ...row, ...part } : row));

  function changePlan(id: number, part: Partial<PlanRow>) {
    set({ plans: replace(tables.plans, id, part) });
  }

  const getLots = (itemId: number): LotRow[] => tables.lots.filter((lot) => lot.itemId === itemId && !lot.ended);

  const toPurchase = ({ id, itemId, boughtAt, bought }: PurchaseRow): Purchase => ({
    id,
    itemId,
    itemName: requireRow(tables.items, itemId).name,
    boughtAt,
    quantity: bought.quantity,
  });

  return {
    nextId,
    getTables: () => tables,
    /** All together: another window has changed them, or a backup takes their place. */
    setTables: (next: Tables) => void (tables = next),
    /** Does everything or, when it throws, nothing. */
    tx<T>(work: () => T): T {
      const before = tables;
      try {
        return work();
      } catch (error) {
        tables = before;
        throw error;
      }
    },
    /** Lets go of what nothing can ask for any more. */
    tidy(now: number) {
      const lots = tables.lots.filter(({ ended }) => !ended || ended.at > now - ENDED_LOTS_MS);
      if (lots.length < tables.lots.length) set({ lots });
      // Not at every event: a table that changes is written anew.
      if (tables.events.length > EVENTS_MAX * 1.1) set({ events: tables.events.slice(-EVENTS_MAX) });
      const ended = tables.plans.filter(({ status }) => status !== 'open').toSorted((a, b) => b.endedAt! - a.endedAt! || b.id - a.id);
      const gone = new Set(ended.slice(ENDED_PLANS_KEPT).map(({ id }) => id));
      if (gone.size) set({ plans: tables.plans.filter(({ id }) => !gone.has(id)) });
    },

    getSettings: () => tables.settings,
    setSettings: (settings: Settings) => set({ settings }),

    /** Items that are tracked, on the list, or were bought at least once. */
    getItems(): Item[] {
      const lots = Map.groupBy(tables.lots.filter(({ ended }) => !ended), ({ itemId }) => itemId);
      const purchases = Map.groupBy(tables.purchases.filter(({ voided }) => !voided), ({ itemId }) => itemId);
      return tables.items
        .filter(({ id, state }) => state.tracked || state.wanted || purchases.has(id))
        .map((row) => toItem(row, lots.get(row.id) ?? [], purchases.get(row.id) ?? []));
    },
    getItem(id: number): Item {
      const purchases = tables.purchases.filter(({ itemId, voided }) => itemId === id && !voided);
      return toItem(requireRow(tables.items, id), getLots(id), purchases);
    },
    findItem: (id: number): ItemRow | undefined => tables.items.find((item) => item.id === id),
    findItemByKey: (key: string): ItemRow | undefined => tables.items.find(({ name }) => nameKey(name) === key),
    /** The item stays hidden until updateItem gives it a state. */
    createItem(name: string, now: number): ItemRow {
      const item = { id: nextId(), name, state: NEW_ITEM, updatedAt: now };
      set({ items: [...tables.items, item] });
      return item;
    },
    updateItem(id: number, state: ItemState, now: number) {
      set({ items: replace(tables.items, id, { state, updatedAt: now }) });
    },

    createPurchase(itemId: number, bought: BoughtState, now: number): number {
      const id = nextId();
      set({ purchases: [...tables.purchases, { id, itemId, boughtAt: now, voided: false, bought }] });
      return id;
    },
    findPurchase: (id: number): PurchaseRow | undefined => tables.purchases.find((purchase) => purchase.id === id),
    getPurchase: (id: number): Purchase => toPurchase(requireRow(tables.purchases, id)),
    /** Newest first. */
    getRecentPurchases(since: number): Purchase[] {
      return tables.purchases
        .filter(({ boughtAt, voided }) => boughtAt >= since && !voided)
        .toSorted((a, b) => b.boughtAt - a.boughtAt || b.id - a.id)
        .slice(0, RECENT_MAX)
        .map(toPurchase);
    },
    voidPurchase(id: number) {
      set({ purchases: replace(tables.purchases, id, { voided: true }) });
    },

    addEvent(event: Omit<EventRow, 'id'>) {
      set({ events: [...tables.events, { id: nextId(), ...event }] });
    },
    /** Newest first. */
    getHistory({ limit, onlyPurchases }: { limit: number; onlyPurchases: boolean }): HistoryEvent[] {
      const wanted = onlyPurchases ? tables.events.filter(({ type }) => type === 'item_bought') : tables.events;
      const voided = new Set(tables.purchases.flatMap((purchase) => (purchase.voided ? [purchase.id] : [])));
      return wanted
        .slice(-limit)
        .toReversed()
        .map(({ purchaseId, ...event }) => ({ ...event, voided: event.type === 'item_bought' && voided.has(purchaseId!) }));
    },
    countEvents: () => tables.events.length,

    getLots,
    findLot: (id: number): LotRow | undefined => tables.lots.find((lot) => lot.id === id && !lot.ended),
    createLot(itemId: number, lot: LotState, cause: Cause) {
      const { place, amount, unit, expiresOn, guessed } = lot;
      set({ lots: [...tables.lots, { id: nextId(), itemId, place, amount, unit, expiresOn, guessed, cause, ended: null }] });
    },
    updateLot(id: number, { place, amount, unit, expiresOn, guessed }: LotState) {
      set({ lots: replace(tables.lots, id, { place, amount, unit, expiresOn, guessed }) });
    },
    endLot(id: number, by: Cause, now: number) {
      set({ lots: tables.lots.map((lot) => (lot.id === id && !lot.ended ? { ...lot, ended: { at: now, by } } : lot)) });
    },
    endLotsOf(itemId: number, by: Cause, now: number) {
      if (!getLots(itemId).length) return;
      set({ lots: tables.lots.map((lot) => (lot.itemId === itemId && !lot.ended ? { ...lot, ended: { at: now, by } } : lot)) });
    },
    /** What this has brought goes, and what it has ended comes back. */
    undoLots(cause: Cause, by: Cause, now: number) {
      set({
        lots: tables.lots.map((lot) => {
          if (lot.ended?.by === cause) return { ...lot, ended: null };
          return lot.cause === cause && !lot.ended ? { ...lot, ended: { at: now, by } } : lot;
        }),
      });
    },

    /** The recipes that the home has written itself, the newest first. */
    getRecipes: (): Recipe[] => tables.recipes.toReversed().map(({ id, recipe }) => ({ ...recipe, id: `home-${id}` })),
    createRecipe(recipe: Omit<Recipe, 'id'>): string {
      const id = nextId();
      set({ recipes: [...tables.recipes, { id, recipe }] });
      return `home-${id}`;
    },
    /** Tells whether there was one. */
    deleteRecipe(id: string): boolean {
      const left = tables.recipes.filter((row) => `home-${row.id}` !== id);
      if (left.length === tables.recipes.length) return false;
      set({ recipes: left });
      return true;
    },

    createPlan(plan: Pick<PlanRow, 'title' | 'serveAt' | 'dishes'>, tasks: readonly PlanTask[]): number {
      const id = nextId();
      const rows = tasks
        .map((task) => ({ ...task, doneAt: null }))
        .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt || (a.key < b.key ? -1 : 1));
      set({ plans: [...tables.plans, { id, ...plan, status: 'open', endedAt: null, tasks: rows, shopping: [] }] });
      return id;
    },
    findPlan: (id: number): PlanRow | undefined => tables.plans.find((plan) => plan.id === id),
    /** The next meal first. */
    getOpenPlans: (): PlanRow[] =>
      tables.plans.filter(({ status }) => status === 'open').sort((a, b) => a.serveAt - b.serveAt || a.id - b.id),
    /** The latest first. */
    getEndedPlans: (limit: number): PlanRow[] =>
      tables.plans
        .filter(({ status }) => status !== 'open')
        .sort((a, b) => b.endedAt! - a.endedAt! || b.id - a.id)
        .slice(0, limit),
    changePlan,
    addShopping(planId: number, row: ShoppingRow) {
      changePlan(planId, { shopping: [...requireRow(tables.plans, planId).shopping, row] });
    },
    /** An open plan that put this request on the list too, the earliest first. */
    findShoppingOf(wantId: string): { planId: number; key: string } | undefined {
      for (const { id, status, shopping } of tables.plans) {
        const row = status === 'open' && shopping.find((each) => each.wantId === wantId);
        if (row) return { planId: id, key: row.key };
      }
      return undefined;
    },
    inheritShopping({ planId, key }: { planId: number; key: string }, wasTracked: boolean) {
      const { shopping } = requireRow(tables.plans, planId);
      changePlan(planId, { shopping: shopping.map((row) => (row.key === key ? { ...row, isNew: true, wasTracked } : row)) });
    },
  };
}

function toItem({ id, name, state, updatedAt }: ItemRow, lots: readonly LotRow[], purchases: readonly PurchaseRow[]): Item {
  return {
    ...state,
    id,
    name,
    updatedAt,
    buyCount: purchases.length,
    lastBoughtAt: purchases.length ? Math.max(...purchases.map(({ boughtAt }) => boughtAt)) : null,
    lots: lots.map(({ id, place, amount, unit, expiresOn, guessed }): Lot => ({ id, place, amount, unit, expiresOn, guessed })),
  };
}
