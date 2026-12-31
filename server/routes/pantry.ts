import type { FastifyInstance } from 'fastify';
import type { Item, PantryResult } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { digits, parseBody } from '../errors.ts';
import { changeLot, endLot, lotBody, lotEndBody, pantryBody, putAway } from '../pantry.ts';

type WithId = { Params: { id: string } };

export function pantryRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, streams } = ctx;

  // Sixty things with long names are more than the usual limit.
  api.post('/pantry', { bodyLimit: 64 * 1024 }, (request): PantryResult => {
    const body = parseBody(pantryBody, request.body);
    const result = db.tx(() => putAway(ctx, request.session!.member, body));
    streams.publish();
    return result;
  });

  api.patch<WithId>('/lots/:id', (request): Item => {
    const change = parseBody(lotBody, request.body);
    const id = parseBody(digits, request.params.id);
    const itemId = db.tx(() => changeLot(ctx, id, change));
    streams.publish();
    return db.getItem(itemId);
  });

  api.delete<WithId>('/lots/:id', (request): Item => {
    const { finished } = parseBody(lotEndBody, request.body);
    const id = parseBody(digits, request.params.id);
    const itemId = db.tx(() => endLot(ctx, request.session!.member, id, finished));
    streams.publish();
    return db.getItem(itemId);
  });
}
