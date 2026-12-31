// The shape of a recipe and the ways to look for one.
import type { Unit } from './amounts.ts';

export const CUISINES = ['iranian', 'asian', 'european', 'world'] as const;
export const STYLES = ['traditional', 'modern'] as const;
export const COURSES = ['main', 'side', 'soup', 'breakfast', 'dessert'] as const;
export const TASTES = ['sour', 'sweet', 'sweet-sour', 'hot', 'mild', 'creamy', 'herby', 'aromatic', 'smoky', 'savory'] as const;
export const PROTEINS = ['red', 'chicken', 'fish', 'none'] as const;
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export const TIMES = ['30', '60', '120', 'long'] as const;
export const KEEPING = ['days', 'freezer', 'fresh'] as const;

export type Cuisine = (typeof CUISINES)[number];
export type Style = (typeof STYLES)[number];
export type Course = (typeof COURSES)[number];
export type Taste = (typeof TASTES)[number];
export type Protein = (typeof PROTEINS)[number];
export type Level = (typeof LEVELS)[number];
export type TimeRange = (typeof TIMES)[number];
export type Keeping = (typeof KEEPING)[number];

export const CUISINE_LABELS: Record<Cuisine, string> = {
  iranian: 'ایرانی',
  asian: 'آسیایی',
  european: 'اروپایی',
  world: 'بین‌المللی',
};
export const STYLE_LABELS: Record<Style, string> = { traditional: 'سنتی', modern: 'مدرن' };
export const COURSE_LABELS: Record<Course, string> = {
  main: 'غذای اصلی',
  side: 'کنار غذا و سالاد',
  soup: 'آش و سوپ',
  breakfast: 'صبحانه و عصرانه',
  dessert: 'دسر',
};
export const TASTE_LABELS: Record<Taste, string> = {
  sour: 'ترش',
  sweet: 'شیرین',
  'sweet-sour': 'ملس',
  hot: 'تند',
  mild: 'ملایم',
  creamy: 'خامه‌ای',
  herby: 'سبزی‌دار',
  aromatic: 'معطر',
  smoky: 'دودی و کبابی',
  savory: 'پرملات و گوشتی',
};
export const PROTEIN_LABELS: Record<Protein, string> = {
  red: 'گوشت قرمز',
  chicken: 'مرغ',
  fish: 'ماهی و میگو',
  none: 'بدون گوشت',
};
export const LEVEL_LABELS: Record<Level, string> = { easy: 'آسان', medium: 'متوسط', hard: 'حوصله می‌خواهد' };
export const TIME_LABELS: Record<TimeRange, string> = {
  '30': 'تا نیم ساعت',
  '60': 'تا یک ساعت',
  '120': 'تا دو ساعت',
  long: 'بیشتر از دو ساعت',
};
export const KEEPING_LABELS: Record<Keeping, string> = {
  days: '۳ روز یا بیشتر در یخچال',
  freezer: 'فریزشدنی',
  fresh: 'همان روز بهتر است',
};

export type Need = {
  name: string;
  /** Both are null for "as much as you like". */
  amount: number | null;
  unit: Unit | null;
  optional: boolean;
};

/** hands: the cook is busy; heat: on the stove or in the oven, only looked after; rest: nobody has to be there. */
export type StepKind = 'hands' | 'heat' | 'rest';

export type Step = {
  id: string;
  kind: StepKind;
  minutes: number;
  text: string;
  /** The steps that must be over before this one starts. */
  after: string[];
  /** The part of the dish, like 'برنج'; empty for the dish itself. */
  part: string;
  /** Names from the needs that this step is the first to touch. */
  uses: string[];
  oven: boolean;
};

export type Recipe = {
  /** 'home-12' for one that the home has written itself. */
  id: string;
  name: string;
  about: string;
  cuisine: Cuisine;
  style: Style;
  course: Course;
  tastes: Taste[];
  protein: Protein;
  level: Level;
  serves: number;
  /** Days that the cooked dish keeps; 0 when it does not. */
  keeps: { fridge: number; freezer: number };
  /** Minutes it can stand ready before the meal without getting worse. */
  waits: number;
  needs: Need[];
  steps: Step[];
  /** Ids of recipes that go well with it. */
  with: string[];
};

export const RECIPE_LIMITS = { needs: 40, steps: 30, text: 400, about: 200, servings: 30, minutes: 48 * 60 };

export function timeRange(minutes: number): TimeRange {
  return minutes <= 30 ? '30' : minutes <= 60 ? '60' : minutes <= 120 ? '120' : 'long';
}

export function keepingOf({ keeps }: Pick<Recipe, 'keeps'>): Keeping[] {
  const all: Keeping[] = [];
  if (keeps.fridge >= 3) all.push('days');
  if (keeps.freezer > 0) all.push('freezer');
  if (keeps.fridge <= 1 && keeps.freezer === 0) all.push('fresh');
  return all;
}

/** What makes the steps impossible to follow, or null when they are fine. */
export function stepsProblem(steps: readonly Pick<Step, 'id' | 'after'>[]): 'duplicate' | 'unknown' | 'circle' | null {
  const ids = new Set(steps.map(({ id }) => id));
  if (ids.size !== steps.length) return 'duplicate';
  if (steps.some(({ after }) => after.some((id) => !ids.has(id)))) return 'unknown';
  const done = new Set<string>();
  let left = [...steps];
  while (left.length) {
    const next = left.filter(({ after }) => !after.every((id) => done.has(id)));
    if (next.length === left.length) return 'circle';
    for (const { id } of left) if (!next.some((step) => step.id === id)) done.add(id);
    left = next;
  }
  return null;
}
