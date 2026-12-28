import type { PushMessage } from './api.ts';
import type { Digest } from './digest.ts';

const TITLE = 'سبد خانه';
const MAX_NAMES = 5;

export const TEST_MESSAGE = message(TITLE, 'این یک خبر آزمایشی است');

/** The notification for a digest that is not empty. */
export function newsMessage({ added, bought, removed, actorName }: Digest): PushMessage {
  const lines = [line('لازم', added), line('خریده شد', bought), line('برداشته شد', removed)];
  return message(actorName ? `${TITLE} · ${actorName}` : TITLE, lines.filter(Boolean).join('\n'));
}

function message(title: string, body: string): PushMessage {
  return { title, body, tag: 'sabad-news', url: '/' };
}

function line(label: string, names: string[]): string {
  if (names.length === 0) return '';
  const more = names.length - MAX_NAMES;
  const rest = more > 0 ? ` و ${more.toLocaleString('fa-IR')} قلم دیگر` : '';
  return `${label}: ${names.slice(0, MAX_NAMES).join('، ')}${rest}`;
}
