import type { ItemEvent } from './api.ts';
import type { ItemChange } from './stock.ts';

export type DigestEvent = Pick<ItemEvent, 'memberId' | 'memberName' | 'type' | 'itemId' | 'itemName'> & {
  detail: Pick<ItemChange, 'wantedBefore' | 'wantedAfter'>;
};

/** Names of items, each in the order in which its item first changed. */
export type Digest = {
  added: string[];
  bought: string[];
  removed: string[];
  /** Only when one member did everything. */
  actorName?: string;
};

/**
 * What the events, oldest first, changed on the shopping list, seen by one member: without their own events,
 * and without the items that are again as they were.
 */
export function digestOf(events: DigestEvent[], recipientId: number): Digest {
  const others = events.filter((event) => event.memberId !== recipientId);
  const byItem = new Map<number, DigestEvent[]>();
  for (const event of others) byItem.set(event.itemId, [...(byItem.get(event.itemId) ?? []), event]);

  const digest: Digest = { added: [], bought: [], removed: [] };
  for (const changes of byItem.values()) {
    const first = changes[0]!;
    const last = changes.at(-1)!;
    if (first.detail.wantedBefore === last.detail.wantedAfter) continue;
    if (last.detail.wantedAfter) {
      digest.added.push(last.itemName);
      continue;
    }
    const takenOff = changes.findLast(({ detail }) => detail.wantedBefore && !detail.wantedAfter);
    digest[takenOff?.type === 'item_bought' ? 'bought' : 'removed'].push(last.itemName);
  }
  const actor = others[0];
  if (actor && others.every((event) => event.memberId === actor.memberId)) digest.actorName = actor.memberName;
  return digest;
}

/** An empty digest is no news. */
export function isEmpty({ added, bought, removed }: Digest): boolean {
  return added.length + bought.length + removed.length === 0;
}
