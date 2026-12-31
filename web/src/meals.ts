// What the cooking pages say about recipes and plans, and how recipes are looked for.
import type { PlanNeed, PlanTask } from '../../core/plan.ts';
import type { RecipeCard } from '../../core/shapes.ts';
import { amountLabel, shoppingAmount } from '../../core/amounts.ts';
import { nameKey } from '../../core/normalize.ts';
import { localDay, localTime } from '../../core/quiet.ts';
import type { Course, Cuisine, Keeping, Level, Protein, Style, Taste, TimeRange } from '../../core/recipes.ts';
import { keepingOf, timeRange } from '../../core/recipes.ts';
import { addDays } from '../../core/time.ts';
import { plateOf } from './dish.ts';
import { dayName, timeLabel } from './format.ts';

/** What is looked for most, one tap away. */
export type Group = 'rice' | 'fresh' | 'feast';

export const GROUP_LABELS: Record<Group, string> = { rice: 'پلو و چلو', fresh: 'سالاد و ماست', feast: 'مهمانی' };

/** For guests: a main dish with meat or fish that asks for more than a quick hand. */
const inGroup: Record<Group, (card: RecipeCard) => boolean> = {
  rice: ({ name, course }) => plateOf(name, course) === 'rice',
  fresh: ({ name, course }) => ['side', 'main'].includes(course) && ['salad', 'dip'].includes(plateOf(name, course)),
  feast: ({ course, level, protein, totalMinutes }) => course === 'main' && level !== 'easy' && protein !== 'none' && totalMinutes >= 90,
};

export type Filters = {
  query: string;
  group: Group | '';
  course: Course | '';
  cuisine: Cuisine | '';
  style: Style | '';
  taste: Taste | '';
  time: TimeRange | '';
  keeping: Keeping | '';
  protein: Protein | '';
  level: Level | '';
  /** Nothing has to be bought. */
  ready: boolean;
  /** It uses something that will not keep much longer. */
  rescue: boolean;
  own: boolean;
  sort: 'usual' | 'quick' | 'name';
};

export const NO_FILTERS: Filters = {
  query: '',
  group: '',
  course: '',
  cuisine: '',
  style: '',
  taste: '',
  time: '',
  keeping: '',
  protein: '',
  level: '',
  ready: false,
  rescue: false,
  own: false,
  sort: 'usual',
};

/** How many of the choices behind the button "filters" are in use. */
export function filterCount({ query: _, group: ______, sort: __, ready: ___, rescue: ____, own: _____, ...rest }: Filters): number {
  return Object.values(rest).filter(Boolean).length;
}

const collator = new Intl.Collator('fa');
/** Each range takes in the shorter ones: whoever has two hours has one hour too. */
const RANGES: TimeRange[] = ['30', '60', '120', 'long'];

export function findRecipes(recipes: readonly RecipeCard[], filters: Filters): RecipeCard[] {
  const words = filters.query.split(/\s+/).map(nameKey).filter(Boolean);
  const { group, course, cuisine, style, taste, time, keeping, protein, level } = filters;
  const found = recipes.filter((card) => {
    const range = timeRange(card.totalMinutes);
    return (
      (!group || inGroup[group](card)) &&
      (!course || card.course === course) &&
      (!cuisine || card.cuisine === cuisine) &&
      (!style || card.style === style) &&
      (!taste || card.tastes.includes(taste)) &&
      (!time || (time === 'long' ? range === 'long' : RANGES.indexOf(range) <= RANGES.indexOf(time))) &&
      (!keeping || keepingOf(card).includes(keeping)) &&
      (!protein || card.protein === protein) &&
      (!level || card.level === level) &&
      (!filters.ready || card.missing === 0) &&
      (!filters.rescue || card.rescues.length > 0) &&
      (!filters.own || card.own) &&
      words.every((word) => nameKey([card.name, card.about, ...card.foods].join(' ')).includes(word))
    );
  });
  const byName = (a: RecipeCard, b: RecipeCard) => collator.compare(a.name, b.name);
  // What was looked for by its name comes before what only has it inside.
  const named = (card: RecipeCard) => Number(words.length > 0 && words.every((word) => nameKey(card.name).includes(word)));
  const orders: Record<Filters['sort'], (a: RecipeCard, b: RecipeCard) => number> = {
    usual: (a, b) => b.rescues.length - a.rescues.length || a.missing - b.missing || byName(a, b),
    quick: (a, b) => a.totalMinutes - b.totalMinutes || byName(a, b),
    name: byName,
  };
  return found.sort((a, b) => named(b) - named(a) || orders[filters.sort](a, b));
}

/** The next usual hour to eat, with some time left to cook: [day, time]. */
export function nextMeal(now: number, timeZone: string): { day: string; time: string } {
  const today = localDay(now, timeZone);
  const time = localTime(now, timeZone);
  if (time < '10:00') return { day: today, time: '13:00' };
  return time < '17:00' ? { day: today, time: '20:00' } : { day: addDays(today, 1), time: '13:00' };
}

/** "امروز تا ۱۸:۳۰", "شنبه ۵ دی تا ۱۰:۰۰" */
export function byLabel(at: number, now: number, timeZone: string): string {
  return `${dayName(localDay(at, timeZone), localDay(now, timeZone))} تا ${timeLabel(at, timeZone)}`;
}

/** What to buy of it: as much as is missing, in the way shops sell it. */
export function toBuyLabel({ missing }: Pick<PlanNeed, 'missing'>): string {
  const amount = missing && shoppingAmount(missing);
  return amount ? amountLabel(amount) : '';
}

/** Why something has to be bought or looked at. */
export function reasonLabel({ reason, missing }: Pick<PlanNeed, 'reason' | 'missing'>): string {
  switch (reason) {
    case 'out':
      return 'تمام شده';
    case 'low':
      return 'رو به اتمام است';
    case 'short':
      return missing ? `${amountLabel(missing)} کم است` : 'کم است';
    case 'expired':
      return 'تاریخش گذشته است';
    case 'stale':
      return 'شاید تا آن وقت مانده باشد؛ نگاهش کنید';
    case 'staple':
      return 'معمولاً هست؛ نگاهی بیندازید';
    case 'optional':
      return 'بدون این هم می‌شود';
    default:
      return 'در خانه ثبت نشده';
  }
}

export type TaskDay<T extends PlanTask> = { day: string; tasks: T[] };

/** The steps under the local day on which they start. */
export function byDay<T extends PlanTask>(tasks: readonly T[], timeZone: string): TaskDay<T>[] {
  const days: TaskDay<T>[] = [];
  for (const task of tasks) {
    const day = localDay(task.startsAt, timeZone);
    if (days.at(-1)?.day !== day) days.push({ day, tasks: [] });
    days.at(-1)!.tasks.push(task);
  }
  return days;
}

export const KIND_LABELS: Record<PlanTask['kind'], string> = {
  hands: 'کار دستی',
  heat: 'روی حرارت؛ گاهی سر بزنید',
  rest: 'خودش آماده می‌شود',
  thaw: 'یخ‌زدایی',
};
