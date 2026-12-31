// What the kitchen tells the screens, and what they ask of it.
import type { Unit } from './amounts.ts';
import type { Place } from './foods.ts';
import type { Lot } from './pantry.ts';
import type { NeedReason, NeedStatus, PlanNeed, PlanTask } from './plan.ts';
import type { Need, Recipe, Step } from './recipes.ts';
import type { ActionStatus, ItemChange, ItemEventType, ItemState, Stock } from './stock.ts';

export type Item = ItemState & {
  id: number;
  name: string;
  updatedAt: number;
  /** Purchases that were not undone; so is lastBoughtAt. */
  buyCount: number;
  lastBoughtAt: number | null;
  /** What of it is at home and where; empty when nobody has recorded that. */
  lots: Lot[];
};

export type Purchase = { id: number; itemId: number; itemName: string; boughtAt: number; quantity: string };

/** The kitchen as it is now; a new object after every change. */
export type State = {
  /** Items that are tracked, on the list, or were bought at least once. */
  items: Item[];
  /** Purchases of the last 24 hours that were not undone, newest first, 30 at most. */
  recentPurchases: Purchase[];
};

export type Op =
  | { type: 'add'; name: string; quantity?: string; note?: string; tracked?: boolean }
  | { type: 'setStock'; itemId: number; stock: Stock }
  | { type: 'remove'; itemId: number }
  | { type: 'setTracked'; itemId: number; tracked: boolean }
  | { type: 'buy'; itemId: number }
  | { type: 'undoBuy'; purchaseId: number }
  /** opId: from the result of what is to be undone. */
  | { type: 'undo'; opId: number };

export type OpResult = {
  opId: number;
  status: ActionStatus;
  /** The item after the action. */
  item: Item;
  /** With bought: the new purchase. */
  purchase?: Purchase;
};

export type HistoryEvent = {
  id: number;
  at: number;
  type: ItemEventType;
  itemId: number;
  itemName: string;
  detail: ItemChange;
  /** A purchase that was taken back later. */
  voided: boolean;
};

export type Settings = {
  /** Whether the phone tells when a step or the shopping of a plan is due. */
  reminders: boolean;
  /** Local times as HH:MM when nothing is cooked and nobody is reminded to shop; equal ones mean no such time. */
  night: { from: string; to: string };
};

// ---------- The pantry ----------

/** One thing to put away. Without a place or a date it gets the usual ones of that food. */
export type PantryEntry = {
  name: string;
  place?: Place;
  /** Both of amount and unit, or none. */
  amount?: number | null;
  unit?: Unit | null;
  /** The last good day as YYYY-MM-DD; null for "it does not matter". */
  expiresOn?: string | null;
};

export type PantryResult = {
  items: Item[];
  /** Names that were on the shopping list and now count as bought. */
  bought: string[];
};

export type LotChange = Pick<PantryEntry, 'place' | 'amount' | 'unit' | 'expiresOn'>;

// ---------- Recipes ----------

/** Enough to search and choose. */
export type RecipeCard = Omit<Recipe, 'needs' | 'steps'> & {
  /** How long the cook is busy, and how long it takes from the first step to the table. */
  handsMinutes: number;
  totalMinutes: number;
  /** Things to buy first, and things only a look can tell. */
  missing: number;
  /** Things at home that will not keep much longer and that this uses. */
  rescues: string[];
  /** The names of what goes in, for the search. */
  foods: string[];
  /** Written by the home itself. */
  own: boolean;
};

export type RecipePage = {
  recipe: Recipe;
  own: boolean;
  handsMinutes: number;
  totalMinutes: number;
  /** In the order of recipe.needs. */
  stock: { status: NeedStatus; reason: NeedReason | null; listed: boolean }[];
  /** The recipes that go well with it. */
  with: { id: string; name: string }[];
};

/** A recipe of the home before it is stored. */
export type RecipeInput = Omit<Recipe, 'id' | 'with' | 'needs' | 'steps' | 'about'> & {
  about?: string | undefined;
  needs: Need[];
  steps: (Omit<Step, 'part' | 'oven'> & { part?: string | undefined; oven?: boolean | undefined })[];
};

// ---------- Meals ----------

export type DishChoice = { recipeId: string; servings: number };

/** day as YYYY-MM-DD and time as HH:MM, both local. */
export type PlanRequest = {
  dishes: DishChoice[];
  day: string;
  time: string;
  /** The plan that this one takes the place of. */
  replaces?: number;
};

export type PlannedDish = { recipeId: string; name: string; servings: number };

export type PlanPreview = {
  dishes: PlannedDish[];
  serveAt: number;
  needs: PlanNeed[];
  tasks: PlanTask[];
  late: boolean;
  soonest: number | null;
};

/** buy has the keys of the needs that go on the shopping list; without it everything goes there that is missing. */
export type NewPlan = PlanRequest & { buy?: string[] };

export type PlanStatus = 'open' | 'cooked' | 'cancelled';

export type PlanCard = {
  id: number;
  title: string;
  serveAt: number;
  status: PlanStatus;
  dishes: PlannedDish[];
  /** What still has to be bought, and by when the first of it. */
  toBuy: number;
  buyBy: number | null;
  /** The next step that is not ticked. */
  next: { text: string; startsAt: number } | null;
};

export type Plan = PlanCard & {
  /** As things are now. */
  needs: (PlanNeed & {
    /** This plan has put it on the shopping list. */
    added: boolean;
  })[];
  tasks: (PlanTask & { doneAt: number | null })[];
};

// ---------- What the AI proposes; nothing of it is stored before the user has looked at it ----------

/** Photos of a shopping bag, a shelf or a receipt, as base64 without a prefix. */
export type ScanImage = { type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };

export type ScanEntry = Required<PantryEntry> & {
  /** The AI could not read it well. */
  unsure: boolean;
  /** The date is a guess from the kind of food. */
  guessed: boolean;
};

/** Read from a sentence like "فردا ظهر برای ۶ نفر قورمه‌سبزی و سالاد". */
export type PlanWish = {
  dishes: PlannedDish[];
  /** Null when the text does not tell. */
  day: string | null;
  time: string | null;
  /** Dishes that were asked for and are not in the recipe bank. */
  unknown: string[];
  /** Asked for ideas, the AI chose the dishes itself, and says why. */
  note: string;
};
