// "Goes well with" suggestions for customer QR orders (src/lib/menu-suggestions.ts). Pure functions.
// Run: node --import tsx --test tests/menu-suggestions/menu-suggestions.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPairings, suggestFor, SUGGEST_MAX } from '../../src/lib/menu-suggestions.ts';

// rice + iced tea are ordered together 3 times, rice + spring roll twice, rice + soup once
const rows = [
  ...['o1', 'o2', 'o3'].flatMap((o) => [{ orderId: o, productId: 'rice' }, { orderId: o, productId: 'tea' }]),
  { orderId: 'o1', productId: 'roll' }, { orderId: 'o4', productId: 'rice' }, { orderId: 'o4', productId: 'roll' },
  { orderId: 'o5', productId: 'rice' }, { orderId: 'o5', productId: 'soup' },
  { orderId: 'o6', productId: 'rice' }, { orderId: 'o6', productId: 'rice' }, // same item twice: not a pair
];

const P = (id: string, cat: string, extra: Record<string, unknown> = {}) => ({ id, categoryId: cat, ...extra });
const products = [
  P('rice', 'food'), P('roll', 'food', { isPopular: true }), P('soup', 'food'), P('cake', 'dessert', { isPopular: true }),
  P('tea', 'drinks'), P('coffee', 'drinks', { isPopular: true }), P('juice', 'drinks', { isSoldOut: true }), P('water', 'drinks'),
];
const drinks = new Set(['drinks']);

test('pairs are counted both ways, most often first, rare pairs dropped', () => {
  const p = buildPairings(rows);
  assert.deepEqual(p.rice, ['tea', 'roll'], 'soup only once together: below the minimum');
  assert.deepEqual(p.tea, ['rice']);
  assert.deepEqual(p.roll, ['rice']);
  assert.equal(p.soup, undefined);
  assert.deepEqual(buildPairings(rows, { minCount: 1 }).rice, ['tea', 'roll', 'soup']);
});

test('very large orders and removed items do not count', () => {
  const big = Array.from({ length: 30 }, (_, i) => ({ orderId: 'party', productId: `p${i}` }));
  assert.deepEqual(buildPairings([...big, ...big.map((r) => ({ ...r, orderId: 'party2' }))]), {});
  const kept = buildPairings(rows, { keep: new Set(['rice', 'roll']) });
  assert.deepEqual(kept.rice, ['roll']);
  assert.equal(kept.tea, undefined);
});

test('ordered-together items come first, then the fallback', () => {
  const ids = suggestFor('rice', { products, drinkCategoryIds: drinks, pairings: buildPairings(rows) });
  assert.deepEqual(ids.slice(0, 2), ['tea', 'roll']);
  assert.ok(ids.includes('coffee'), 'popular drink with food');
  assert.ok(!ids.includes('rice'), 'never the item just added');
  assert.ok(!ids.includes('juice'), 'never sold out');
  assert.ok(ids.length <= SUGGEST_MAX);
});

test('items already in the order are not suggested', () => {
  const ids = suggestFor('rice', { products, drinkCategoryIds: drinks, pairings: buildPairings(rows), exclude: ['tea', 'coffee'] });
  assert.ok(!ids.includes('tea') && !ids.includes('coffee'));
  assert.equal(ids[0], 'roll');
});

test('no history: food gets drinks, a drink gets popular food', () => {
  const food = suggestFor('soup', { products, drinkCategoryIds: drinks });
  assert.equal(food[0], 'coffee', 'popular drink first');
  assert.ok(food.includes('tea') && food.includes('water'), 'then other drinks');
  const drink = suggestFor('tea', { products, drinkCategoryIds: drinks });
  assert.deepEqual(drink.slice(0, 2), ['roll', 'cake'], 'popular food first');
  assert.ok(!drink.includes('water'), 'a drink does not get every other drink');
});

test('nothing sensible to suggest: empty (the sheet does not open)', () => {
  const only = [P('a', 'food'), P('b', 'food')];
  assert.deepEqual(suggestFor('a', { products: only, drinkCategoryIds: new Set() }), []);
  assert.deepEqual(suggestFor('missing', { products: only, drinkCategoryIds: new Set() }), []);
});

test('at most 6, and the limit can be lowered', () => {
  const many = [P('main', 'food'), ...Array.from({ length: 10 }, (_, i) => P(`d${i}`, 'drinks'))];
  assert.equal(suggestFor('main', { products: many, drinkCategoryIds: drinks }).length, SUGGEST_MAX);
  assert.equal(suggestFor('main', { products: many, drinkCategoryIds: drinks, max: 3 }).length, 3);
});
