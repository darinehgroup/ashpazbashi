import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { History, State } from '../../core/api.ts';
import { homeOf } from '../auth.ts';
import { digits, parseBody } from '../errors.ts';
import { describeHome } from '../homes.ts';
import { UNDO_BUY_MS } from '../items.ts';

const RECENT_PURCHASES = 30;

const historyQuery = z.strictObject({
  before: digits.default(Number.MAX_SAFE_INTEGER),
  limit: digits.refine((limit) => limit >= 1 && limit <= 100).default(50),
  filter: z.enum(['all', 'purchases']).default('all'),
});

export function stateRoutes(api: FastifyInstance) {
  api.get('/state', (request, reply): State | undefined => {
    const { db, clock } = homeOf(request);
    const now = clock.now();
    // Read first: if another process writes meanwhile, the interface only asks once more.
    const rev = db.getRev();
    reply.header('etag', `"${rev}"`);
    if (hasTag(request.headers['if-none-match'], rev)) {
      reply.code(304).send();
      return;
    }
    return {
      rev,
      serverTime: now,
      home: describeHome(homeOf(request)),
      me: request.session!.member,
      members: db.getMembers(),
      items: db.getItems(),
      // The same span as undoBuy, so everything listed here can be undone.
      recentPurchases: db.getRecentPurchases(now - UNDO_BUY_MS, RECENT_PURCHASES),
    };
  });

  api.get('/history', (request): History => {
    const { before, limit, filter } = parseBody(historyQuery, request.query);
    // One more than asked for tells whether there is a next page.
    const events = homeOf(request).db.getHistory({ before, limit: limit + 1, onlyPurchases: filter === 'purchases' });
    const hasMore = events.length > limit;
    if (hasMore) events.pop();
    return { events, nextBefore: hasMore ? events.at(-1)!.id : null };
  });
}

/** Whether an If-None-Match header names this rev. A proxy that compresses may have made the tag weak. */
function hasTag(header: string | undefined, rev: number): boolean {
  const tags = header?.split(',').map((tag) => tag.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1'));
  return tags?.includes(String(rev)) ?? false;
}
