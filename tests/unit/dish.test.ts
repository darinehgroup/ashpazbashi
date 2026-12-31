// How a dish looks before it has a photo, the groups of the recipes, and the kinds of food.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foodKind } from '../../core/foods.ts';
import { moodOf, plateOf } from '../../web/src/dish.ts';

test('the plate of a dish is told by its name, else by its course', () => {
  assert.equal(plateOf('قورمه‌سبزی'), 'stew');
  assert.equal(plateOf('خورش آلو اسفناج'), 'stew');
  assert.equal(plateOf('چلوی زعفرانی', 'side'), 'rice');
  assert.equal(plateOf('استانبولی‌پلو'), 'rice');
  assert.equal(plateOf('ماست و خیار', 'side'), 'dip');
  assert.equal(plateOf('سالاد شیرازی', 'side'), 'salad');
  assert.equal(plateOf('شله‌زرد', 'dessert'), 'sweet');
  assert.equal(plateOf('چیزی که خودمان اختراع کردیم', 'soup'), 'soup');
  assert.equal(moodOf('قورمه‌سبزی'), 'khoresh');
  assert.equal(moodOf('چلوی زعفرانی', 'side'), 'polo');
});

test('every food stands in its part of the shop', () => {
  const kinds = { پیاز: 'produce', 'ران مرغ': 'meat', شیر: 'dairy', 'نان سنگک': 'bread', برنج: 'dry', روغن: 'jar', زعفران: 'spice', اسکاچ: 'other' };
  for (const [name, kind] of Object.entries(kinds)) assert.equal(foodKind(name), kind, name);
});
