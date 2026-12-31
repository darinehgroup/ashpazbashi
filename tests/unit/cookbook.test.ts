import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foodOf } from '../../core/foods.ts';
import { stepsProblem } from '../../core/recipes.ts';
import { minutesNeeded } from '../../core/schedule.ts';
import { cookbook } from '../../server/cookbook/index.ts';

const ids = new Set(cookbook.map(({ id }) => id));

test('every recipe of the cookbook has an id and a name of its own', () => {
  assert.equal(ids.size, cookbook.length);
  assert.equal(new Set(cookbook.map(({ name }) => name)).size, cookbook.length);
  for (const { id } of cookbook) assert.match(id, /^[a-z]+(-[a-z]+)*$/);
});

for (const recipe of cookbook) {
  test(`${recipe.id} can be cooked and shopped for`, () => {
    assert.equal(stepsProblem(recipe.steps), null);
    assert.ok(recipe.tastes.length > 0 && recipe.serves > 0);
    for (const { name } of recipe.needs) assert.ok(foodOf(name), `unknown food: ${name}`);
    const needs = recipe.needs.map(({ name }) => name);
    const used = recipe.steps.flatMap(({ uses }) => uses);
    assert.deepEqual(new Set(used), new Set(needs), 'every need is used in a step, and nothing else');
    for (const id of recipe.with) assert.ok(ids.has(id), `unknown side: ${id}`);
    for (const { text } of recipe.steps) assert.doesNotMatch(text, /[{}|]/);

    const jobs = recipe.steps.map((step) => ({ ...step, key: step.id, waits: 0 }));
    const minutes = minutesNeeded(jobs);
    assert.ok(minutes >= 10 && minutes <= 18 * 60, `${minutes} minutes`);
  });
}

test('the cookbook has something for every taste, kitchen and style', () => {
  for (const cuisine of ['iranian', 'asian', 'european', 'world']) {
    for (const style of ['traditional', 'modern']) {
      assert.ok(cookbook.some((recipe) => recipe.cuisine === cuisine && recipe.style === style), `${cuisine} ${style}`);
    }
  }
  const tastes = new Set(cookbook.flatMap((recipe) => recipe.tastes));
  assert.equal(tastes.size, 10);
});
