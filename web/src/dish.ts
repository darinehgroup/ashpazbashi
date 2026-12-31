// How a dish looks: its color, and the plate that stands in for a photo that does not exist yet.
import type { Course } from '../../core/recipes.ts';

/** The five moods of the design: green stews, saffron rice, quick reds, fresh teal, purple feasts. */
export type Mood = 'khoresh' | 'polo' | 'fast' | 'salad' | 'feast';

export type PlateKind = 'stew' | 'rice' | 'kebab' | 'patty' | 'soup' | 'salad' | 'dip' | 'eggs' | 'pasta' | 'bread' | 'roast' | 'sweet';

const MOODS: Record<PlateKind, Mood> = {
  stew: 'khoresh',
  rice: 'polo',
  kebab: 'fast',
  patty: 'polo',
  soup: 'khoresh',
  salad: 'salad',
  dip: 'salad',
  eggs: 'fast',
  pasta: 'fast',
  bread: 'polo',
  roast: 'feast',
  sweet: 'feast',
};

/** The first that fits counts, so "ماست و خیار" is no salad and "استانبولی‌پلو" no stew. */
const NAMES: [RegExp, PlateKind][] = [
  [/املت|خاگینه|شکشوکا|نرگسی|نیمرو|تخم‌مرغ/, 'eggs'],
  [/ماست|بورانی|حمص|باباغنوش|کشک|میرزاقاسمی|گواکاموله|زیتون|حلیم|عدسی|جو دوسر/, 'dip'],
  [/سالاد|تبوله|کینوا/, 'salad'],
  [/آش|سوپ|اشکنه|کله‌جوش|آبگوشت|آبدوغ|رامن|فو |دیزی/, 'soup'],
  [/پاستا|اسپاگتی|ماکارونی|لازانیا|نودل|پد تای|مک‌اند/, 'pasta'],
  [/پیتزا|همبرگر|برگر|ساندویچ|رپ|تاکو|فاهیتا|لاهماجون|تست|نان|بروسکتا|سمبوسه|شاورما|پنکیک|کرپ|کیش|پیراشکی/, 'bread'],
  [/کوکو|کتلت|شامی|فلافل|کوفته|شنیتسل|سوخاری|کاتسو|بریان(?!ی)/, 'patty'],
  [/پلو|چلو|کته|ته‌چین|برنج|دمپخت|بریانی|پائلا|ریزوتو|مقلوبه|بی‌بیم|سوشی|قیمه‌نثار/, 'rice'],
  [/کباب|جوجه|استیک|بولگوگی/, 'kebab'],
  [/ماهی|سالمون|شکم‌پر|دلمه|فری|راتاتویی|موساکا|پای |فیش/, 'roast'],
];

const BY_COURSE: Record<Course, PlateKind> = { main: 'stew', side: 'salad', soup: 'soup', breakfast: 'eggs', dessert: 'sweet' };

/** Told by the name, since the home writes recipes of its own; the course decides when the name says nothing. */
export function plateOf(name: string, course: Course = 'main'): PlateKind {
  if (course === 'dessert') return 'sweet';
  if (/^(خورش|قلیه)/.test(name)) return 'stew';
  return NAMES.find(([pattern]) => pattern.test(name))?.[1] ?? BY_COURSE[course];
}

export type Tint = 'green' | 'red' | 'brown' | 'gold' | 'cream';

const TINTS: [RegExp, Tint][] = [
  [/سبز|اسفناج|سبزی|ترش‌تره|کرفس|باقال|باقلا|آش|پستو|اناربیج|پالاک|گواکاموله|شوید|ریواس|کلم|کدو|بروکلی|خیار/, 'green'],
  [/زرشک|آلبالو|گوجه|استانبولی|انار|لبو|برش|یتیمچه|بامیه|لوبیا|میرزا|چیلی|پیتزا|شکشوکا|تام‌یام|مرغ ترش|گولاش|واویشکا|موساکا|راتاتویی/, 'red'],
  [/فسنجان|قیمه|بادمجان|آلو|کوفته|شکلات|براونی|تیرامیسو|رنگینک|عدس|حلوا|کاچی|پیاز|استراگانف|تریاکی|گوشت|حلیم/, 'brown'],
  [/زعفران|شله|زرد|کاری|دال|ته‌چین|هویج|شیرین|تاجین|کورما|باتر|بریانی|خاگینه|پائلا|ذرت|به$/, 'gold'],
  [/ماست|شیر|دوغ|کشک|حمص|فرنی|خامه|چلو|کته|قارچ|آلفردو|چیز|موسیر|میسو|جو/, 'cream'],
];

/** The color of the food on its drawn plate. */
export const tintOf = (name: string): Tint => TINTS.find(([pattern]) => pattern.test(name))?.[1] ?? 'gold';

export const moodOf = (name: string, course?: Course): Mood => MOODS[plateOf(name, course)];
