import type { PushMessage } from './api.ts';
import type { Digest } from './digest.ts';

const TITLE = 'آشپزباشی';
/** What the news is about: the shopping list. */
const SHOP_URL = '/#/shop';
const MAX_NAMES = 5;
const MAX_STEPS = 3;

export const TEST_MESSAGE = message(TITLE, 'این یک خبر آزمایشی است');

/** The notification for a digest that is not empty. */
export function newsMessage({ added, bought, removed, actorName }: Digest): PushMessage {
  const lines = [line('لازم', added), line('خریده شد', bought), line('برداشته شد', removed)];
  return message(actorName ? `${TITLE} · ${actorName}` : TITLE, lines.filter(Boolean).join('\n'));
}

/** The address of a plan inside the program. */
export function planUrl(planId: number): string {
  return `/#/cook/plan/${planId}`;
}

/** It is time to start these steps of a plan; time is local, like '10:30'. */
export function stepReminder(planId: number, steps: { text: string; dish: string; time: string }[]): PushMessage {
  const dishes = [...new Set(steps.map(({ dish }) => dish).filter(Boolean))];
  const lines = steps.slice(0, MAX_STEPS).map(({ text, time }) => `${persianDigits(time)} · ${text}`);
  return {
    title: dishes.length ? `وقت آشپزی · ${dishes.slice(0, MAX_STEPS).join('، ')}` : 'وقت آشپزی',
    body: lines.join('\n'),
    tag: `sabad-plan-${planId}`,
    url: planUrl(planId),
  };
}

/** What a plan still misses, and the local time until when it has to be at home. */
export function shoppingReminder(planId: number, title: string, names: string[], time: string): PushMessage {
  return {
    title: `خرید تا ساعت ${persianDigits(time)}`,
    body: `${line('لازم', names)}\nبرای ${title}`,
    tag: `sabad-shopping-${planId}`,
    url: SHOP_URL,
  };
}

function persianDigits(text: string): string {
  return text.replace(/\d/g, (digit) => String.fromCharCode(0x6f0 + Number(digit)));
}

function message(title: string, body: string): PushMessage {
  return { title, body, tag: 'sabad-news', url: SHOP_URL };
}

function line(label: string, names: string[]): string {
  if (names.length === 0) return '';
  const more = names.length - MAX_NAMES;
  const rest = more > 0 ? ` و ${more.toLocaleString('fa-IR')} قلم دیگر` : '';
  return `${label}: ${names.slice(0, MAX_NAMES).join('، ')}${rest}`;
}
