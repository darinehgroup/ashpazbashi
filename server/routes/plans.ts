import type { FastifyInstance } from 'fastify';
import type { Plan, PlanPreview, Plans } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { digits, parseBody } from '../errors.ts';
import { describePlan, endBody, endPlan, listPlans, planBody, previewBody, previewPlan, savePlan, tickBody, tickTask } from '../plans.ts';

type WithId = { Params: { id: string } };

export function planRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, streams } = ctx;

  api.get('/plans', (): Plans => listPlans(ctx));

  api.get<WithId>('/plans/:id', (request): Plan => describePlan(ctx, parseBody(digits, request.params.id)));

  api.post('/plans/preview', (request): PlanPreview => {
    const { from: _, ...preview } = previewPlan(ctx, request.session!.member, parseBody(previewBody, request.body));
    return preview;
  });

  api.post('/plans', { bodyLimit: 64 * 1024 }, (request): Plan => {
    const body = parseBody(planBody, request.body);
    const plan = db.tx(() => savePlan(ctx, request.session!.member, body));
    streams.publish();
    return plan;
  });

  api.post<WithId>('/plans/:id/tasks', (request): Plan => {
    const { key, done } = parseBody(tickBody, request.body);
    const id = parseBody(digits, request.params.id);
    db.tx(() => tickTask(ctx, request.session!.member, id, key, done));
    streams.publish();
    return describePlan(ctx, id);
  });

  api.post<WithId>('/plans/:id/end', (request): Plan => {
    const { status } = parseBody(endBody, request.body);
    const id = parseBody(digits, request.params.id);
    db.tx(() => endPlan(ctx, request.session!.member, id, status));
    streams.publish();
    return describePlan(ctx, id);
  });
}
