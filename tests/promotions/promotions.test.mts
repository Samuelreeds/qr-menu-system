// Campaign deal engine (src/lib/promotions.ts). Pure: no database.
// Run: npm run test:promotions
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPromotions, isPromotionLive, toPromotionRule, promotionProblem, promotionLabel, describePromotion } from '../../src/lib/promotions';

// Wed 16 Dec 2026, 14:00 shop time (UTC+7) = 07:00 UTC
const NOW = new Date('2026-12-16T07:00:00Z');
const rule = (over: any) => ({ id: over.id || 'p', name: over.name || 'Deal', type: 'BUY_X_GET_Y', active: true, scope: 'ALL', targetIds: [], buyQty: 1, getQty: 1, minQty: 2, discountType: 'PERCENT', discountValue: 0, minSpend: 0, startsAt: null, endsAt: null, days: [], startTime: null, endTime: null, ...over });
const line = (key: string, unitPrice: number, qty: number, over: any = {}) => ({ key, productId: over.productId || key, categoryId: over.categoryId ?? 'drinks', unitPrice, qty, ...over });

test('Buy 1 get 1 free: every second item free, cheapest first; odd item pays', () => {
  const b1g1 = rule({ name: 'B1G1 Latte', scope: 'PRODUCTS', targetIds: ['latte'] });
  assert.equal(applyPromotions([line('latte', 2.5, 1)], [b1g1], NOW).discount, 0);
  assert.equal(applyPromotions([line('latte', 2.5, 2)], [b1g1], NOW).discount, 2.5);
  assert.equal(applyPromotions([line('latte', 2.5, 3)], [b1g1], NOW).discount, 2.5);
  assert.equal(applyPromotions([line('latte', 2.5, 4)], [b1g1], NOW).discount, 5);
  assert.equal(applyPromotions([line('mocha', 3, 2)], [b1g1], NOW).discount, 0, 'other products do not qualify');
  const r = applyPromotions([line('latte', 2.5, 2)], [b1g1], NOW);
  assert.deepEqual(r.applied, [{ id: 'p', name: 'B1G1 Latte', amount: 2.5 }]);
  assert.equal(r.label, 'B1G1 Latte');
});

test('Buy 2 get 1 free across a category: the cheapest of each 3 is free', () => {
  const deal = rule({ buyQty: 2, getQty: 1, scope: 'CATEGORY', targetIds: ['drinks'] });
  const cart = [line('latte', 2.5, 1), line('mocha', 3, 1), line('tea', 1.5, 1), line('cake', 4, 1, { categoryId: 'food' })];
  assert.equal(applyPromotions(cart, [deal], NOW).discount, 1.5);
});

test('Buy N get a discount: needs N qualifying items; percent or dollars off each', () => {
  const pct = rule({ type: 'BUY_N_DISCOUNT', minQty: 2, discountType: 'PERCENT', discountValue: 20, scope: 'CATEGORY', targetIds: ['drinks'] });
  assert.equal(applyPromotions([line('latte', 2.5, 1)], [pct], NOW).discount, 0);
  assert.equal(applyPromotions([line('latte', 2.5, 1), line('mocha', 3, 1)], [pct], NOW).discount, 1.1);
  const fixed = rule({ type: 'BUY_N_DISCOUNT', minQty: 3, discountType: 'FIXED', discountValue: 1 });
  assert.equal(applyPromotions([line('latte', 2.5, 3)], [fixed], NOW).discount, 3);
  assert.equal(applyPromotions([line('water', 0.5, 3)], [fixed], NOW).discount, 1.5, 'never below free');
});

test('Spend $X get off: minimum spend, percent or dollars; $0 minimum = plain % off', () => {
  const spend = rule({ type: 'SPEND_DISCOUNT', minSpend: 20, discountType: 'FIXED', discountValue: 3 });
  assert.equal(applyPromotions([line('a', 19.99, 1)], [spend], NOW).discount, 0);
  assert.equal(applyPromotions([line('a', 10, 2)], [spend], NOW).discount, 3);
  const tenOff = rule({ type: 'SPEND_DISCOUNT', minSpend: 0, discountValue: 10 });
  assert.equal(applyPromotions([line('a', 2.5, 2), line('b', 3, 1)], [tenOff], NOW).discount, 0.8);
  assert.equal(applyPromotions([line('a', 2, 1)], [rule({ type: 'SPEND_DISCOUNT', discountType: 'FIXED', discountValue: 5 })], NOW).discount, 2, 'capped at the order');
});

test('best deal only: a product discount that is already better wins; deals never stack on an item', () => {
  const b1g1 = rule({ scope: 'PRODUCTS', targetIds: ['latte'] });
  // 50% product discount: 2 x $1.25 = $2.50 already; B1G1 would also cost $2.50 -> no deal
  assert.equal(applyPromotions([line('latte', 1.25, 2, { fullPrice: 2.5 })], [b1g1], NOW).discount, 0);
  // 30% product discount: 2 x $1.75 = $3.50; B1G1 at full price costs $2.50 -> saves $1
  assert.equal(applyPromotions([line('latte', 1.75, 2, { fullPrice: 2.5 })], [b1g1], NOW).discount, 1);
  // 10% spend deal vs a 20% product discount: product discount stays, no extra
  assert.equal(applyPromotions([line('x', 8, 1, { fullPrice: 10 })], [rule({ type: 'SPEND_DISCOUNT', discountValue: 10 })], NOW).discount, 0);
  // 30% spend deal vs a 20% product discount: only the difference is added
  assert.equal(applyPromotions([line('x', 8, 1, { fullPrice: 10 })], [rule({ type: 'SPEND_DISCOUNT', discountValue: 30 })], NOW).discount, 1);
});

test('item deal plus spend deal: the spend deal only covers items no other deal took', () => {
  const b1g1 = rule({ id: 'b', name: 'B1G1 Latte', scope: 'PRODUCTS', targetIds: ['latte'] });
  const tenOff = rule({ id: 's', name: '10% off', type: 'SPEND_DISCOUNT', discountValue: 10 });
  const r = applyPromotions([line('latte', 2.5, 2), line('cake', 4, 1)], [b1g1, tenOff], NOW);
  assert.deepEqual(r.applied.map((a) => [a.id, a.amount]), [['b', 2.5], ['s', 0.4]]);
  assert.equal(r.discount, 2.9);
  assert.equal(r.label, 'B1G1 Latte +1');
});

test('two item deals on the same items: the bigger saving wins, the other gets what is left', () => {
  const b1g1 = rule({ id: 'b', scope: 'PRODUCTS', targetIds: ['latte'] });
  const buy2 = rule({ id: 'n', type: 'BUY_N_DISCOUNT', minQty: 2, discountValue: 10 });
  const r = applyPromotions([line('latte', 2.5, 2), line('mocha', 3, 2)], [buy2, b1g1], NOW);
  assert.deepEqual(r.applied.map((a) => [a.id, a.amount]), [['b', 2.5], ['n', 0.6]]);
});

test('schedule: switched off, dates, weekdays, hours (also past midnight)', () => {
  const ok = (over: any) => isPromotionLive(toPromotionRule(rule(over))!, NOW);
  assert.equal(ok({}), true);
  assert.equal(ok({ active: false }), false);
  assert.equal(ok({ startsAt: '2026-12-17T00:00:00Z' }), false);
  assert.equal(ok({ endsAt: '2026-12-16T06:59:00Z' }), false);
  assert.equal(ok({ days: [3] }), true, 'Wednesday');
  assert.equal(ok({ days: '[0,6]' }), false, 'weekends only (stored as JSON text)');
  assert.equal(ok({ startTime: '14:00', endTime: '16:00' }), true, 'happy hour 14-16 shop time');
  assert.equal(ok({ startTime: '15:00', endTime: '16:00' }), false);
  assert.equal(ok({ startTime: '22:00', endTime: '15:00' }), true, 'overnight window still open at 14:00');
  assert.equal(ok({ startTime: '22:00', endTime: '02:00' }), false);
  assert.equal(applyPromotions([line('latte', 2.5, 2)], [rule({ active: false })], NOW).discount, 0);
});

test('bad or incomplete deals are ignored and explained', () => {
  const r = (over: any) => promotionProblem(toPromotionRule(rule(over))!);
  assert.equal(r({}), null);
  assert.match(r({ name: '  ' })!, /name/);
  assert.match(r({ scope: 'CATEGORY' })!, /category/);
  assert.match(r({ type: 'BUY_N_DISCOUNT', discountValue: 0 })!, /discount/);
  assert.match(r({ type: 'SPEND_DISCOUNT', discountValue: 120 })!, /100%/);
  assert.match(r({ startTime: '10:00' })!, /both/);
  assert.equal(toPromotionRule({ id: 'x', type: 'NOPE' }), null);
  assert.equal(applyPromotions([line('latte', 2.5, 2)], [{ id: 'x', type: 'NOPE' }, null, rule({ type: 'BUY_N_DISCOUNT' })], NOW).discount, 0);
});

test('labels fit the order field; descriptions read well', () => {
  assert.equal(promotionLabel([{ name: 'x'.repeat(60) }, { name: 'y' }])!.length, 40);
  assert.equal(describePromotion(toPromotionRule(rule({ buyQty: 2 }))!), 'Buy 2, get 1 free');
  assert.equal(describePromotion(toPromotionRule(rule({ type: 'BUY_N_DISCOUNT', minQty: 2, discountValue: 20 }))!), 'Buy 2 or more: 20% off');
  assert.equal(describePromotion(toPromotionRule(rule({ type: 'SPEND_DISCOUNT', minSpend: 20, discountType: 'FIXED', discountValue: 3 }))!), 'Spend $20.00: $3.00 off');
});
