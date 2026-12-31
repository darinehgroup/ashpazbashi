// The photos of the dishes, once there are some: web/src/food/<id of the recipe>.jpg. See the README there.
const FILES = import.meta.glob<string>('./food/*.{jpg,jpeg,webp,avif,png}', { eager: true, query: '?url', import: 'default' });

const byId = new Map(Object.entries(FILES).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url]));

export const photoOf = (recipeId: string): string | undefined => byId.get(recipeId);
