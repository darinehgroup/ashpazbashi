import type { FastifyInstance } from 'fastify';
import type { RecipePage, Recipes } from '../../core/api.ts';
import { homeOf } from '../auth.ts';
import { emptyBody, HttpError, parseBody } from '../errors.ts';
import { addRecipe, recipeBody, recipeCards, recipePage } from '../recipes.ts';

type WithId = { Params: { id: string } };

export function recipeRoutes(api: FastifyInstance) {
  api.get('/recipes', (request): Recipes => ({ recipes: recipeCards(homeOf(request)) }));

  api.get<WithId>('/recipes/:id', (request): RecipePage => recipePage(homeOf(request), request.params.id));

  api.post('/recipes', { bodyLimit: 64 * 1024 }, (request): { id: string } => {
    const home = homeOf(request);
    const recipe = parseBody(recipeBody, request.body);
    const id = home.db.tx(() => addRecipe(home, request.session!.member.id, recipe));
    home.streams.publish();
    return { id };
  });

  // Plans keep their own copy of the recipe, so they go on without it.
  api.delete<WithId>('/recipes/:id', (request) => {
    parseBody(emptyBody, request.body);
    const { db, clock, streams } = homeOf(request);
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
