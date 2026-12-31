import type { FastifyInstance } from 'fastify';
import type { Plan, PlanPreview, Plans } from '../../core/api.ts';
import { homeOf } from '../auth.ts';
import { digits, parseBody } from '../errors.ts';
import { describePlan, endBody, endPlan, listPlans, planBody, previewBody, previewPlan, savePlan, tickBody, tickTask } from '../plans.ts';

type WithId = { Params: { id: string } };

export function planRoutes(api: FastifyInstance) {
  api.get('/plans', (request): Plans => listPlans(homeOf(request)));

  api.get<WithId>('/plans/:id', (request): Plan => describePlan(homeOf(request), parseBody(digits, request.params.id)));

  api.post('/plans/preview', (request): PlanPreview => {
    const { from: _, ...preview } = previewPlan(homeOf(request), request.session!.member, parseBody(previewBody, request.body));
    return preview;
  });

  api.post('/plans', { bodyLimit: 64 * 1024 }, (request): Plan => {
    const home = homeOf(request);
    const body = parseBody(planBody, request.body);
    const plan = home.db.tx(() => savePlan(home, request.session!.member, body));
    home.streams.publish();
    return plan;
  });

  api.post<WithId>('/plans/:id/tasks', (request): Plan => {
    const home = homeOf(request);
    const { key, done } = parseBody(tickBody, request.body);
    const id = parseBody(digits, request.params.id);
    home.db.tx(() => tickTask(home, request.session!.member, id, key, done));
    home.streams.publish();
    return describePlan(home, id);
  });

  api.post<WithId>('/plans/:id/end', (request): Plan => {
    const home = homeOf(request);
    const { status } = parseBody(endBody, request.body);
    const id = parseBody(digits, request.params.id);
    home.db.tx(() => endPlan(home, request.session!.member, id, status));
    home.streams.publish();
    return describePlan(home, id);
  });
}
