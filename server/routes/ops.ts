import type { FastifyInstance } from 'fastify';
import type { OpResult } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { parseBody } from '../errors.ts';
import { opBody, performOp } from '../items.ts';

export function opsRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, streams } = ctx;

  api.post('/ops', (request): OpResult => {
    const op = parseBody(opBody, request.body);
    const { member } = request.session!;
    const result = db.tx(() => performOp(ctx, member, op));
    streams.publish();
    return result;
  });
}
