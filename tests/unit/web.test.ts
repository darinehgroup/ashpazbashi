import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cookRecipePath, newPlanPath, parseRoute, placeOf } from '../../web/src/route.ts';

test('routes come from the hash', () => {
  assert.deepEqual(parseRoute(''), { name: 'today' });
  assert.deepEqual(parseRoute('#/'), { name: 'today' });
  assert.deepEqual(parseRoute('#/shop'), { name: 'shop' });
  assert.deepEqual(parseRoute('#/home'), { name: 'home' });
  assert.deepEqual(parseRoute('#/settings'), { name: 'settings' });
  assert.deepEqual(parseRoute('#/settings/ai'), { name: 'ai' });
  assert.deepEqual(parseRoute('#/settings/history'), { name: 'history' });
  assert.deepEqual(parseRoute('#/nothing'), { name: 'today' });
  assert.deepEqual(parseRoute('#/join/AB-CD'), { name: 'today' });
});

test('the pages of the pantry and the kitchen have addresses too', () => {
  assert.deepEqual(parseRoute('#/cook'), { name: 'cook' });
  assert.deepEqual(parseRoute('#/home/add'), { name: 'put-away' });
  assert.deepEqual(parseRoute('#/home/item/3'), { name: 'item', id: 3 });
  assert.deepEqual(parseRoute('#/home/item/3/edit'), { name: 'today' });
  assert.deepEqual(parseRoute('#/cook/recipe/home-12'), { name: 'recipe', id: 'home-12' });
  assert.deepEqual(parseRoute('#/cook/recipe/<img>'), { name: 'today' });
  assert.deepEqual(parseRoute('#/cook/plan/7'), { name: 'plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/plan/7/edit'), { name: 'edit-plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/plan/7/start'), { name: 'cook-plan', id: 7 });
  assert.deepEqual(parseRoute('#/cook/recipe/chelo/start'), { name: 'cook-recipe', id: 'chelo', servings: null });
  assert.deepEqual(parseRoute(cookRecipePath('chelo', 6)), { name: 'cook-recipe', id: 'chelo', servings: 6 });
  assert.deepEqual(parseRoute('#/cook/recipe/chelo/start?for=x'), { name: 'today' });
  assert.deepEqual(parseRoute('#constructor'), { name: 'today' });
});

test('a new plan stays in its address, and only what makes sense is read from it', () => {
  const draft = { dishes: [{ recipeId: 'chelo', servings: 4 }, { recipeId: 'home-3', servings: 12 }], day: '2027-01-02', time: '20:00' };
  const path = newPlanPath(draft);
  assert.equal(path, '#/cook/new?dishes=chelo.4,home-3.12&day=2027-01-02&time=20:00');
  assert.deepEqual(parseRoute(path), { name: 'new-plan', draft });
  const empty = { name: 'new-plan', draft: { dishes: [], day: null, time: null } };
  assert.deepEqual(parseRoute(newPlanPath()), empty);
  assert.deepEqual(parseRoute('#/cook/new?dishes=chelo.0,<b>.2,x&day=2027-02-30&time=25:00'), empty);
});

test('every page knows its tab and its way back', () => {
  const place = (hash: string) => placeOf(parseRoute(hash) as Parameters<typeof placeOf>[0]);
  assert.deepEqual(place('#/cook'), { tab: 'cook', back: null });
  assert.equal(place('#/home/item/3').back?.href, '#/home');
  assert.equal(place('#/cook/plan/7').back?.href, '#/cook');
  assert.equal(place('#/cook/plan/7/edit').back?.href, '#/cook/plan/7');
  assert.deepEqual([place('#/settings/ai').tab, place('#/settings/ai').back?.href], [null, '#/settings']);
  assert.deepEqual(place('#/settings').back, { href: '#/', label: 'بازگشت به امروز' });
  assert.equal(place('#/cook/plan/7/start').back?.href, '#/cook/plan/7');
  assert.equal(place('#/cook/recipe/chelo/start').back?.href, '#/cook/recipe/chelo');
});
