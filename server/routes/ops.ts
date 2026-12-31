import type { FastifyInstance } from 'fastify';
import type { OpResult } from '../../core/api.ts';
import { homeOf } from '../auth.ts';
import { parseBody } from '../errors.ts';
import { opBody, performOp } from '../items.ts';

export function opsRoutes(api: FastifyInstance) {
  api.post('/ops', (request): OpResult => {
    const op = parseBody(opBody, request.body);
    const home = homeOf(request);
    const { member } = request.session!;
    const result = home.db.tx(() => performOp(home, member, op));
    home.streams.publish();
    return result;
  });
}
