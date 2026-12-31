import type { FastifyInstance } from 'fastify';
import type { RecipePage, Recipes } from '../../core/api.ts';
import type { AppContext } from '../app.ts';
import { emptyBody, HttpError, parseBody } from '../errors.ts';
import { addRecipe, recipeBody, recipeCards, recipePage } from '../recipes.ts';

type WithId = { Params: { id: string } };

export function recipeRoutes(api: FastifyInstance, ctx: AppContext) {
  const { db, clock, streams } = ctx;

  api.get('/recipes', (): Recipes => ({ recipes: recipeCards(ctx) }));

  api.get<WithId>('/recipes/:id', (request): RecipePage => recipePage(ctx, request.params.id));

  api.post('/recipes', { bodyLimit: 64 * 1024 }, (request): { id: string } => {
    const recipe = parseBody(recipeBody, request.body);
    const id = db.tx(() => addRecipe(ctx, request.session!.member.id, recipe));
    streams.publish();
    return { id };
  });

  // Plans keep their own copy of the recipe, so they go on without it.
  api.delete<WithId>('/recipes/:id', (request) => {
    parseBody(emptyBody, request.body);
    const own = /^home-(\d{1,15})$/.exec(request.params.id);
    const isGone = db.tx(() => {
      const isDeleted = own !== null && db.deleteRecipe(Number(own[1]), clock.now());
      if (isDeleted) db.bumpRev();
      return isDeleted;
    });
    if (!isGone) throw new HttpError(404, 'recipe_not_found', 'این رسپی پیدا نشد؛ فقط رسپی‌های خودتان حذف می‌شوند.');
    streams.publish();
    return { ok: true };
  });
}
