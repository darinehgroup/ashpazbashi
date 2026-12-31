import type { FastifyInstance } from 'fastify';
import type { Item, PantryResult } from '../../core/api.ts';
import { homeOf } from '../auth.ts';
import { digits, parseBody } from '../errors.ts';
import { changeLot, endLot, lotBody, lotEndBody, pantryBody, putAway } from '../pantry.ts';

type WithId = { Params: { id: string } };

export function pantryRoutes(api: FastifyInstance) {
  // Sixty things with long names are more than the usual limit.
  api.post('/pantry', { bodyLimit: 64 * 1024 }, (request): PantryResult => {
    const home = homeOf(request);
    const body = parseBody(pantryBody, request.body);
    const result = home.db.tx(() => putAway(home, request.session!.member, body));
    home.streams.publish();
    return result;
  });

  api.patch<WithId>('/lots/:id', (request): Item => {
    const home = homeOf(request);
    const change = parseBody(lotBody, request.body);
    const id = parseBody(digits, request.params.id);
    const itemId = home.db.tx(() => changeLot(home, id, change));
    home.streams.publish();
    return home.db.getItem(itemId);
  });

  api.delete<WithId>('/lots/:id', (request): Item => {
    const home = homeOf(request);
    const { finished } = parseBody(lotEndBody, request.body);
    const id = parseBody(digits, request.params.id);
    const itemId = home.db.tx(() => endLot(home, request.session!.member, id, finished));
    home.streams.publish();
    return home.db.getItem(itemId);
  });
}
