import type { Digest } from './digest.ts';
import { cleanText } from './text.ts';

/** The parameters of the template for news. */
export type NewsSms = { ADDED: string; BOUGHT: string };

/** The parameters of the template for the code that verifies a number. */
export type CodeSms = { CODE: string };

const NOTHING = '-';

export const TEST_SMS: NewsSms = { ADDED: 'خبر آزمایشی', BOUGHT: NOTHING };

/** The news for a digest, or null when it only has what an SMS does not tell: items that were taken off the list. */
export function newsSms({ added, bought }: Digest, max: number): NewsSms | null {
  if (added.length + bought.length === 0) return null;
  return { ADDED: shorten(added.map(cleanText), max), BOUGHT: shorten(bought.map(cleanText), max) };
}

/** As many of the names as fit into max characters, and how many more there are. */
export function shorten(names: string[], max: number): string {
  if (names.length === 0) return NOTHING.slice(0, max);
  const all = names.join('، ');
  if (all.length <= max) return all;
  for (let shown = names.length - 1; shown > 0; shown--) {
    const text = `${names.slice(0, shown).join('، ')} و ${count(names.length - shown)} دیگر`;
    if (text.length <= max) return text;
  }
  return count(names.length).slice(0, max);
}

function count(items: number): string {
  return `${items.toLocaleString('fa-IR')} قلم`;
}
