// What others have changed, said politely to a screen reader: gathered, not more often than every
// five seconds, and not while the member is typing.
import { useEffect, useRef, useState } from 'react';
import type { Change } from './changes.ts';
import { STOCK_LABELS } from './sentences.ts';
import type { Snapshot } from './store.ts';

const APART_MS = 5000;

function sentence({ kind, item }: Change): string {
  if (kind === 'added') return `${item.name} به فهرست اضافه شد`;
  if (kind === 'bought') return `${item.name} خریده شد`;
  if (kind === 'removed') return `${item.name} از فهرست برداشته شد`;
  return item.tracked ? `${item.name}: ${STOCK_LABELS[item.stock]}` : `${item.name} عوض شد`;
}

export function useAnnouncedChanges(remote: Snapshot['remote']): string {
  const [said, setSaid] = useState('');
  const gathered = useRef<Change[]>([]);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function say() {
    clearTimeout(timer.current);
    const changes = gathered.current;
    if (!changes.length) return;
    const typing = document.activeElement?.matches('input:not([type="checkbox"], [type="radio"]), textarea');
    const wait = typing ? 1000 : last.current + APART_MS - Date.now();
    if (wait > 0) {
      timer.current = setTimeout(say, wait);
      return;
    }
    gathered.current = [];
    last.current = Date.now();
    setSaid(changes.length === 1 ? sentence(changes[0]!) : `${changes.length.toLocaleString('fa-IR')} تغییر در فهرست خرید`);
  }

  useEffect(() => {
    if (!remote.changes.length) return;
    gathered.current.push(...remote.changes);
    say();
  }, [remote.seq]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return said;
}
