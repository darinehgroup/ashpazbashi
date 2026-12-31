import type { RecipeInput, ScanRequest } from '../../core/api.ts';
import type { Unit } from '../../core/amounts.ts';
import type { Place } from '../../core/foods.ts';

export type SeenFood = {
  name: string;
  amount: number | null;
  unit: Unit | null;
  place: Place | null;
  /** Only a date that is printed on it, as YYYY-MM-DD. */
  expiresOn: string | null;
  unsure: boolean;
};

export type RecipeLine = {
  id: string;
  name: string;
  about: string;
  minutes: number;
  missing: number;
  rescues: string[];
};

export type ReadWish = {
  dishes: { recipeId: string; servings: number | null }[];
  day: string | null;
  time: string | null;
  unknown: string[];
  note: string;
};

/** What an answer has used; every question adds to it. */
export type Usage = { tokensIn: number; tokensOut: number };

/** What the program asks an AI. It proposes, and never changes anything itself. Failures are AiErrors. */
export type Ai = {
  /** Where the questions go, such as api.example.com; the members are told, because their photos go there. */
  host: string;
  /** The food in photos. known has the names the home already uses. */
  readPantry(input: { images: ScanRequest['images']; known: string[]; today: string }, usage?: Usage): Promise<SeenFood[]>;
  /** What meal a sentence asks for. now is the local day and time, like '2026-12-31 14:05 (Thursday)'. */
  readWish(input: { text: string; recipes: RecipeLine[]; now: string }, usage?: Usage): Promise<ReadWish>;
  /** A recipe from a wish or from pasted text; it still has to pass the checks for every recipe. */
  writeRecipe(input: { text: string }, usage?: Usage): Promise<RecipeInput>;
  /** A tiny question, to see whether the service, the key and the model work. */
  check(): Promise<void>;
};

/**
 * unreachable: no answer; busy: too many requests or an overloaded service; account: the address, the key, the
 * credit or the model is wrong; refused: it does not want to answer this; unreadable: the answer makes no sense.
 */
export type AiFailure = 'unreachable' | 'busy' | 'account' | 'refused' | 'unreadable';

export class AiError extends Error {
  reason: AiFailure;

  /** The detail is for the log of the owner and never has the key. */
  constructor(reason: AiFailure, detail: string) {
    super(detail);
    this.reason = reason;
  }
}
