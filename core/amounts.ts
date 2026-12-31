// Amounts of food: units, how they are written, and when two of them can be compared.
import { latinDigits } from './text.ts';

export const UNITS = ['g', 'kg', 'ml', 'l', 'piece', 'pack', 'bunch', 'clove', 'cup', 'tbsp', 'tsp'] as const;

export type Unit = (typeof UNITS)[number];

export type Amount = { amount: number; unit: Unit };

export const AMOUNT_MAX = 100_000;

export const UNIT_LABELS: Record<Unit, string> = {
  g: 'گرم',
  kg: 'کیلو',
  ml: 'میلی‌لیتر',
  l: 'لیتر',
  piece: 'عدد',
  pack: 'بسته',
  bunch: 'دسته',
  clove: 'حبه',
  cup: 'پیمانه',
  tbsp: 'قاشق غذاخوری',
  tsp: 'قاشق چای‌خوری',
};

/** Two units of the same kind can always be compared. A pack or a bunch says nothing about grams. */
type Kind = 'mass' | 'volume' | 'piece' | 'pack' | 'bunch' | 'clove';

const KINDS: Record<Unit, { kind: Kind; size: number }> = {
  g: { kind: 'mass', size: 1 },
  kg: { kind: 'mass', size: 1000 },
  ml: { kind: 'volume', size: 1 },
  l: { kind: 'volume', size: 1000 },
  cup: { kind: 'volume', size: 240 },
  tbsp: { kind: 'volume', size: 15 },
  tsp: { kind: 'volume', size: 5 },
  piece: { kind: 'piece', size: 1 },
  pack: { kind: 'pack', size: 1 },
  bunch: { kind: 'bunch', size: 1 },
  clove: { kind: 'clove', size: 1 },
};

/** What is known about a food that makes more of its units comparable, all in grams. */
export type Weights = { piece?: number; ml?: number; bunch?: number; clove?: number };

function grams({ amount, unit }: Amount, weights: Weights): number | null {
  const { kind, size } = KINDS[unit];
  if (kind === 'mass') return amount * size;
  const weight = { volume: weights.ml, piece: weights.piece, bunch: weights.bunch, clove: weights.clove, pack: undefined }[kind];
  return weight === undefined ? null : amount * size * weight;
}

/** The amount in another unit; null when nothing says how the two relate. */
export function convert(from: Amount, unit: Unit, weights: Weights = {}): number | null {
  const a = KINDS[from.unit];
  const b = KINDS[unit];
  if (a.kind === b.kind) return (from.amount * a.size) / b.size;
  const mass = grams(from, weights);
  const one = grams({ amount: 1, unit }, weights);
  return mass === null || !one ? null : mass / one;
}

const WORDS: [RegExp, Unit][] = [
  [/^(کیلوگرم|کیلو|kg)$/, 'kg'],
  [/^(گرم|گرمی|g|gr)$/, 'g'],
  [/^(میلیلیتر|سیسی|ml|cc)$/, 'ml'],
  [/^(لیتر|لیتری|l)$/, 'l'],
  [/^(عدد|تا|دانه|دونه)$/, 'piece'],
  [/^(بسته|پاکت|پک)$/, 'pack'],
  [/^(دسته)$/, 'bunch'],
  [/^(حبه)$/, 'clove'],
  [/^(پیمانه|لیوان|فنجان)$/, 'cup'],
  [/^(قاشقغذاخوری)$/, 'tbsp'],
  [/^(قاشقچایخوری|قاشقمرباخوری)$/, 'tsp'],
];

const NUMBER_WORDS: Record<string, number> = { نیم: 0.5, یک: 1, دو: 2, سه: 3, چهار: 4, پنج: 5, شش: 6, ده: 10 };

/** Reads a quantity as people write it: "۲ کیلو", "نیم لیتر", "۶ تا". Null when it is anything else. */
export function parseAmount(text: string): Amount | null {
  const clean = latinDigits(text)
    .replace(/[\u066b/]/g, '.')
    .replace(/[\u200c\u200f\u200e]/g, '')
    .trim()
    .toLowerCase();
  const match = /^(\d+(?:\.\d+)?|[آ-ی]+)\s*(.+)$/.exec(clean);
  if (!match) return null;
  // "یک" would otherwise lose its last letters to the unit.
  const [number, rest] = /^\d/.test(clean) ? [match[1]!, match[2]!] : splitWord(clean);
  const amount = NUMBER_WORDS[number] ?? Number(number);
  const unit = WORDS.find(([word]) => word.test(rest.replace(/\s+/g, '')))?.[1];
  return unit && amount > 0 && amount <= AMOUNT_MAX ? { amount, unit } : null;
}

function splitWord(text: string): [string, string] {
  const space = text.search(/\s/);
  return space === -1 ? [text, ''] : [text.slice(0, space), text.slice(space + 1)];
}

/** "۵۰۰ گرم", "۱٫۲ کیلو". Large grams and millilitres become kilos and litres, and small ones the other way round. */
export function amountLabel({ amount, unit }: Amount): string {
  if (unit === 'g' && amount >= 1000) return amountLabel({ amount: amount / 1000, unit: 'kg' });
  if (unit === 'ml' && amount >= 1000) return amountLabel({ amount: amount / 1000, unit: 'l' });
  if (unit === 'kg' && amount < 1) return amountLabel({ amount: amount * 1000, unit: 'g' });
  if (unit === 'l' && amount < 1) return amountLabel({ amount: amount * 1000, unit: 'ml' });
  // Halves of a spoon and 50 grams of a kilo matter, a third of a gram does not.
  const digits = unit === 'g' || unit === 'ml' ? 0 : unit === 'kg' || unit === 'l' ? 2 : amount < 10 ? 1 : 0;
  const rounded = Math.max(Number(amount.toFixed(digits)), 10 ** -digits);
  return `${rounded.toLocaleString('fa-IR', { maximumFractionDigits: digits, useGrouping: false })} ${UNIT_LABELS[unit]}`;
}

/** What to ask for in a shop: rounded up, and nothing for spoons, because nobody buys by the spoon. */
export function shoppingAmount({ amount, unit }: Amount): Amount | null {
  if (unit === 'tbsp' || unit === 'tsp' || unit === 'cup' || unit === 'clove') return null;
  if (unit === 'g' || unit === 'ml') {
    const step = amount > 1000 ? 100 : amount > 100 ? 50 : 10;
    return { amount: Math.ceil(amount / step - 1e-6) * step, unit };
  }
  return { amount: Math.ceil(amount - 1e-6), unit };
}
