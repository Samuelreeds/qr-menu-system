// Telegram business reports: periods, numbers, linking, bot commands, the 23:00 schedule and the endpoints.
// Uses a REAL disposable Postgres (TEST_DATABASE_URL) and a FAKE Telegram (nothing leaves this PC).
// Run: TEST_DATABASE_URL=postgresql://... node --import tsx --test tests/telegram/reports.test.mts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error('TEST_DATABASE_URL must point to a local disposable database');
process.env.DATABASE_URL = url; // the routes' shared prisma client uses this
process.env.TELEGRAM_BOT_TOKEN = 'TEST-TOKEN';
process.env.TELEGRAM_BOT_USERNAME = 'ScandineTestBot';
delete process.env.TELEGRAM_REPORT_BOT_TOKEN;

const { PrismaClient } = await import('@prisma/client');
const { PrismaPg } = await import('@prisma/adapter-pg');
const P = await import('../../src/lib/telegram-reports/period.ts');
const { buildShopReport } = await import('../../src/lib/telegram-reports/build.ts');
const { formatReport, TELEGRAM_LIMIT } = await import('../../src/lib/telegram-reports/format.ts');
const S = await import('../../src/lib/telegram-reports/service.ts');
const { createTelegramApi } = await import('../../src/lib/telegram-reports/telegram.ts');

const db: any = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) } as any);

// ---------------------------------------------------------------- fake Telegram
type Sent = { method: string; chat_id: string; text: string };
function fakeTelegram(opts: { blocked?: Set<string> } = {}) {
  const sent: Sent[] = [];
  const fetchImpl = async (u: any, init: any) => {
    const method = String(u).split('/').pop()!;
    const body = JSON.parse(init.body || '{}');
    assert.ok(String(u).includes('/botTEST-TOKEN/'), 'uses the configured token');
    if (method === 'sendMessage') {
      assert.equal(body.parse_mode, 'HTML');
      assert.ok(body.text.length <= 4096, 'within Telegram limit');
      if (opts.blocked?.has(String(body.chat_id))) return new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked by the user' }), { status: 403 });
      sent.push({ method, chat_id: String(body.chat_id), text: body.text });
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }));
    }
    if (method === 'getMe') return new Response(JSON.stringify({ ok: true, result: { username: 'ScandineTestBot' } }));
    return new Response(JSON.stringify({ ok: false, description: 'unexpected' }), { status: 400 });
  };
  return { sent, fetch: fetchImpl as any, api: createTelegramApi({ token: 'TEST-TOKEN', fetch: fetchImpl as any }) };
}
const quiet = { log() {}, error() {} };
const L = (y: number, m: number, d: number, h: number, min = 0) => P.utcFromLocal(y, m, d, h, min); // Cambodia wall clock

// ---------------------------------------------------------------- seed
let n = 0;
async function makeUser(label: string) { return db.user.create({ data: { email: `${label}-${++n}@test.local`, password: 'x' } }); }
async function makeShop(name: string, extra: any = {}) {
  const shop = await db.shop.create({ data: { name, slug: `shop-${++n}`, ...extra } });
  const cat = await db.category.create({ data: { name: 'Drinks', shopId: shop.id } });
  const product = await db.product.create({ data: { name: 'Iced Latte', price: 2.5, image: '', categoryId: cat.id, shopId: shop.id } });
  return { shop, product };
}
async function order(shopId: string, productId: string, at: Date, o: any = {}) {
  const items = o.items || [{ name: 'Iced Latte', price: 2.5, quantity: 1 }];
  const subtotal = items.reduce((s: number, i: any) => s + i.price * i.quantity, 0);
  const discount = o.discount || 0;
  return db.order.create({
    data: {
      shopId, subtotal, discount, tax: 0, total: subtotal - discount, status: o.status || 'COMPLETED', isPaid: o.status ? o.status === 'COMPLETED' : true,
      paymentMethod: o.paymentMethod || 'CASH', orderType: o.orderType || 'TAKEAWAY', currency: o.currency || 'USD', createdAt: at,
      items: { create: items.map((i: any) => ({ productId, name: i.name, price: i.price, quantity: i.quantity })) },
    },
  });
}

before(async () => {
  for (const t of ['TelegramReportDelivery', 'TelegramLinkCode', 'TelegramAccount', 'OrderItem', 'Order', 'StockLog', 'Ingredient', 'PosShift', 'Product', 'Category', 'ShopUser', 'Shop', 'User']) {
    await db.$executeRawUnsafe(`DELETE FROM "${t}"`);
  }
});
after(async () => { await db.$disconnect(); });

// ================================================================= periods
test('business day closes at 23:00 Cambodia time', () => {
  const p = P.dailyPeriod({ y: 2026, m: 12, d: 7 });
  assert.equal(p.start.toISOString(), '2026-12-06T16:00:00.000Z'); // 6 Dec 23:00 +07
  assert.equal(p.end.toISOString(), '2026-12-07T16:00:00.000Z'); // 7 Dec 23:00 +07
  assert.equal(p.label, 'Mon 7 Dec 2026');
  assert.equal(p.window, '6 Dec 23:00 → 7 Dec 23:00');
  assert.deepEqual(P.businessDateOf(L(2026, 12, 7, 22, 59)), { y: 2026, m: 12, d: 7 });
  assert.deepEqual(P.businessDateOf(L(2026, 12, 7, 23, 0)), { y: 2026, m: 12, d: 8 }, '23:00 belongs to the next day');
  assert.deepEqual(P.businessDateOf(L(2026, 12, 31, 23, 30)), { y: 2027, m: 1, d: 1 });
});

test('monthly period: last day of previous month 23:00 to last day of this month 23:00', () => {
  const dec = P.monthlyPeriod(2026, 12);
  assert.equal(dec.start.toISOString(), '2026-11-30T16:00:00.000Z');
  assert.equal(dec.end.toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(dec.label, 'December 2026');
  assert.equal(dec.prev.label, 'November 2026');
  const feb = P.monthlyPeriod(2028, 2); // leap year
  assert.equal(feb.end.toISOString(), P.utcFromLocal(2028, 2, 29, 23).toISOString());
  // consecutive months touch exactly: nothing lost, nothing double counted
  assert.equal(P.monthlyPeriod(2027, 1).start.getTime(), dec.end.getTime());
  // and a month is exactly its business days
  assert.equal(P.dailyPeriod({ y: 2026, m: 12, d: 1 }).start.getTime(), dec.start.getTime());
  assert.equal(P.dailyPeriod({ y: 2026, m: 12, d: 31 }).end.getTime(), dec.end.getTime());
});

test('the cron at 16:xx UTC reports the day that just closed; monthly only on the last day', () => {
  for (const [iso, want] of [['2026-12-07T16:00:30Z', '2026-12-07'], ['2026-12-07T16:59:00Z', '2026-12-07'], ['2026-12-07T15:59:00Z', '2026-12-06'], ['2026-12-08T03:00:00Z', '2026-12-07']]) {
    assert.equal(P.dateKey(P.lastClosedBusinessDay(new Date(iso))), want, iso);
  }
  assert.equal(P.isLastDayOfMonth({ y: 2026, m: 12, d: 31 }), true);
  assert.equal(P.isLastDayOfMonth({ y: 2026, m: 12, d: 30 }), false);
  assert.equal(P.isLastDayOfMonth({ y: 2027, m: 2, d: 28 }), true);
  assert.equal(P.isLastDayOfMonth({ y: 2028, m: 2, d: 28 }), false);
});

test('/report arguments', () => {
  const now = L(2026, 12, 7, 14, 30);
  const k = (a: string) => { const r = P.parseReportArgs(a, now); return r.period ? `${r.period.kind}:${r.period.key}:${r.period.partial}` : `ERR:${r.error}`; };
  assert.equal(k(''), 'DAILY:2026-12-07:true');
  assert.equal(k('today'), 'DAILY:2026-12-07:true');
  assert.equal(k('yesterday'), 'DAILY:2026-12-06:false');
  assert.equal(k('month'), 'MONTHLY:2026-12:true');
  assert.equal(k('lastmonth'), 'MONTHLY:2026-11:false');
  assert.equal(k('2026-11'), 'MONTHLY:2026-11:false');
  assert.equal(k('2026-12-05'), 'DAILY:2026-12-05:false');
  assert.equal(k('05/12/2026'), 'DAILY:2026-12-05:false');
  assert.equal(k('2026-12-01 2026-12-05'), 'CUSTOM:2026-12-01_2026-12-05:false');
  assert.equal(k('2026-12-01 to 2026-12-05'), 'CUSTOM:2026-12-01_2026-12-05:false');
  assert.equal(k('2026-12-05 2026-12-01'), 'CUSTOM:2026-12-01_2026-12-05:false', 'reversed dates are swapped');
  assert.match(k('2026-02-31'), /^ERR/);
  assert.match(k('2026-12-09'), /future/);
  assert.match(k('2027-01'), /future/);
  assert.match(k('2024-01-01 2026-01-01'), /at most/);
  assert.match(k('banana'), /^ERR/);
  const today = P.parseReportArgs('', now).period!;
  assert.equal(today.end.getTime(), now.getTime(), 'today so far ends now');
  const r = P.customPeriod({ y: 2026, m: 12, d: 1 }, { y: 2026, m: 12, d: 5 });
  assert.equal(r.prev.start.toISOString(), P.dailyPeriod({ y: 2026, m: 11, d: 26 }).start.toISOString(), 'compared with the 5 days before');
});

// ================================================================= numbers
test('report numbers: boundaries, income, cancellations, items, stock, cups, waste, low stock, shifts', async () => {
  const { shop, product } = await makeShop('Numbers Cafe');
  const day = { y: 2026, m: 12, d: 7 };
  // inside the business day
  await order(shop.id, product.id, L(2026, 12, 6, 23, 0), { items: [{ name: 'Iced Latte', price: 2.5, quantity: 2 }] }); // first second of the day
  await order(shop.id, product.id, L(2026, 12, 7, 8, 15), { paymentMethod: 'KHQR', currency: 'KHR', items: [{ name: 'Iced Latte', price: 2.5, quantity: 1 }, { name: 'Croissant', price: 1.75, quantity: 2 }] });
  await order(shop.id, product.id, L(2026, 12, 7, 8, 40), { discount: 1, orderType: 'TABLE', items: [{ name: 'Mocha', price: 3, quantity: 2 }] });
  await order(shop.id, product.id, L(2026, 12, 7, 22, 59), { items: [{ name: 'Iced Latte', price: 2.5, quantity: 1 }] }); // last minute
  await order(shop.id, product.id, L(2026, 12, 7, 12, 0), { status: 'CANCELLED', items: [{ name: 'Mocha', price: 3, quantity: 1 }] });
  await order(shop.id, product.id, L(2026, 12, 7, 21, 0), { status: 'PENDING', items: [{ name: 'Iced Latte', price: 2.5, quantity: 1 }] });
  // outside: belongs to other business days
  await order(shop.id, product.id, L(2026, 12, 6, 22, 59), { items: [{ name: 'Iced Latte', price: 2.5, quantity: 4 }] }); // previous day
  await order(shop.id, product.id, L(2026, 12, 7, 23, 0), { items: [{ name: 'Iced Latte', price: 2.5, quantity: 9 }] }); // next day
  // stock
  const cup = await db.ingredient.create({ data: { shopId: shop.id, name: 'Cup 16oz', unit: 'pcs', current: 40, max: 500, lowThreshold: 20 } });
  const milk = await db.ingredient.create({ data: { shopId: shop.id, name: 'Milk', unit: 'L', current: 8, max: 10, lowThreshold: 20 } });
  const log = (ing: any, change: number, reason: string, at: Date) => db.stockLog.create({ data: { shopId: shop.id, ingredientId: ing.id, change, reason, staffName: 't', previousStock: 0, newStock: 0, timestamp: at } });
  await log(cup, -3, 'Sold', L(2026, 12, 7, 8, 15));
  await log(cup, -2, 'Sold', L(2026, 12, 7, 9, 0));
  await log(cup, -1, 'Waste', L(2026, 12, 7, 10, 0));
  await log(milk, -0.5, 'Waste', L(2026, 12, 7, 11, 0));
  await log(milk, -0.25, 'Waste', L(2026, 12, 7, 12, 0));
  await log(milk, 5, 'Restock', L(2026, 12, 7, 7, 0));
  await log(milk, -0.2, 'Manual', L(2026, 12, 7, 7, 30));
  await log(milk, -9, 'Waste', L(2026, 12, 7, 23, 30)); // next business day
  const u = await makeUser('cashier');
  await db.posShift.create({ data: { shopId: shop.id, userId: u.id, status: 'CLOSED', startingCash: 20, expectedEndingCash: 50, actualEndingCash: 48.5, endTime: L(2026, 12, 7, 18, 0) } });

  const r = await buildShopReport(db, shop.id, P.dailyPeriod(day));
  assert.equal(r.sales.completed, 4);
  assert.equal(r.sales.gross, 5 + 6 + 6 + 2.5);
  assert.equal(r.sales.discount, 1);
  assert.equal(r.sales.net, 18.5);
  assert.equal(r.sales.average, 4.63);
  assert.deepEqual(r.sales.byPayment, [{ method: 'CASH', orders: 3, amount: 12.5 }, { method: 'KHQR', orders: 1, amount: 6 }]);
  assert.equal(r.sales.paidInKhr, 1);
  assert.deepEqual(r.sales.cancelled, { orders: 1, amount: 3 });
  assert.deepEqual(r.sales.open, { orders: 1, amount: 2.5 });
  assert.deepEqual(r.previous, { label: 'Sun 6 Dec 2026', net: 10, completed: 1 });
  assert.deepEqual(r.items, [
    { name: 'Iced Latte', qty: 4, amount: 10 }, { name: 'Mocha', qty: 2, amount: 6 }, { name: 'Croissant', qty: 2, amount: 3.5 },
  ]);
  assert.equal(r.itemsTotal, 8);
  assert.deepEqual(r.busiestHour, { hour: 8, orders: 2 });
  assert.deepEqual(r.stock.used, [{ name: 'Cup 16oz', unit: 'pcs', qty: 5, entries: 2 }]);
  assert.deepEqual(r.stock.cups, [{ name: 'Cup 16oz', unit: 'pcs', qty: 6, entries: 3 }], 'cups used by sales + damaged');
  assert.deepEqual(r.stock.waste, [{ name: 'Cup 16oz', unit: 'pcs', qty: 1, entries: 1 }, { name: 'Milk', unit: 'L', qty: 0.75, entries: 2 }]);
  assert.deepEqual(r.stock.restocked, [{ name: 'Milk', unit: 'L', qty: 5, entries: 1 }]);
  assert.deepEqual(r.stock.adjusted, [{ name: 'Milk', unit: 'L', qty: -0.2, entries: 1 }]);
  assert.deepEqual(r.stock.low.map((l) => l.name), ['Cup 16oz'], '40/500 = 8% < 20%');
  assert.deepEqual(r.shifts, { closed: 1, cashDifference: -1.5, shortages: 1 });

  const text = formatReport(r).join('\n');
  for (const want of ['Daily report — Numbers Cafe', 'Mon 7 Dec 2026', '6 Dec 23:00 → 7 Dec 23:00', 'Net income: <b>$18.50</b> from 4 orders', 'Cash $12.50 (3) · KHQR $6.00 (1)',
    'Cancelled: 1 ($3.00)', 'Iced Latte — 4 · $10.00', 'Cup 16oz: 6 pcs', 'Milk: 0.75 L (2 times)', 'Busiest hour:</b> 8am–9am', '📥 <b>Restocked:</b>\n• Milk: 5 L', 'Milk: -0.2 L', 'cash difference −$1.50', '1 short', 'Expenses']) {
    assert.ok(text.includes(want), `report contains: ${want}\n---\n${text}`);
  }

  // the same shop, the whole month: every order of December counted once, by business day
  const m = await buildShopReport(db, shop.id, P.monthlyPeriod(2026, 12));
  assert.equal(m.sales.completed, 6);
  assert.deepEqual(m.days.map((d) => [d.key, d.orders, d.net]), [['2026-12-06', 1, 10], ['2026-12-07', 4, 18.5], ['2026-12-08', 1, 22.5]], 'the 22:59 and 23:00 orders land on different days');
  assert.equal(m.busiestHour, null);
  assert.ok(formatReport(m).join('\n').includes('Best day: Tue 8 Dec — $22.50 (1 orders)'));
});

test('long reports split into several messages under the Telegram limit, and names are escaped', async () => {
  const { shop, product } = await makeShop('<Big> & Co');
  const items = Array.from({ length: 80 }, (_, i) => ({ name: `Drink <${i}> & a very long descriptive product name number ${i}`, price: 1 + i / 100, quantity: 1 + (i % 5) }));
  await order(shop.id, product.id, L(2026, 12, 7, 9, 0), { items });
  const msgs = formatReport(await buildShopReport(db, shop.id, P.dailyPeriod({ y: 2026, m: 12, d: 7 })));
  assert.ok(msgs.length >= 2, `split into ${msgs.length}`);
  for (const m of msgs) assert.ok(m.length <= TELEGRAM_LIMIT);
  const all = msgs.join('\n');
  assert.ok(all.includes('&lt;Big&gt; &amp; Co'));
  assert.ok(!/<(?!\/?(b|i)>)/.test(all), 'only <b>/<i> tags remain');
  assert.ok(all.includes('…and 20 more'));
});

test('a report never touches another shop', async () => {
  const a = await makeShop('Shop A');
  const b = await makeShop('Shop B');
  await order(a.shop.id, a.product.id, L(2026, 11, 3, 10, 0));
  await order(b.shop.id, b.product.id, L(2026, 11, 3, 10, 0), { items: [{ name: 'Secret B item', price: 99, quantity: 1 }] });
  const r = await buildShopReport(db, a.shop.id, P.dailyPeriod({ y: 2026, m: 11, d: 3 }));
  assert.equal(r.sales.net, 2.5);
  assert.ok(!formatReport(r).join('').includes('Secret B'));
});

// ================================================================= linking + bot commands
async function linkedAdmin(shopId: string, role = 'OWNER', chat = 1000 + ++n) {
  const user = await makeUser(role.toLowerCase());
  await db.shopUser.create({ data: { userId: user.id, shopId, role } });
  const code = await S.createLinkCode(db, user.id);
  const r = await S.consumeLinkCode(db, code, { id: chat, username: `u${chat}` });
  assert.equal(r.ok, true);
  return { user, chatId: String(chat) };
}
const pm = (chatId: number | string, text: string, type = 'private') => ({ update_id: ++n, message: { message_id: n, text, chat: { id: Number(chatId), type }, from: { id: Number(chatId), is_bot: false, first_name: 'Owner', username: 'owner' } } });

test('linking: one-time code, expiry, reuse, and one chat per user', async () => {
  const { shop } = await makeShop('Link Cafe');
  const owner = await makeUser('owner');
  await db.shopUser.create({ data: { userId: owner.id, shopId: shop.id, role: 'OWNER' } });
  const tg = fakeTelegram();

  const code = await S.createLinkCode(db, owner.id);
  assert.match(code, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(await db.telegramLinkCode.count({ where: { codeHash: code } }), 0, 'the code itself is not stored');

  await S.handleTelegramUpdate(pm(555, `/start ${code}`), { db, api: tg.api, log: quiet });
  const acc = await db.telegramAccount.findUnique({ where: { userId: owner.id } });
  assert.equal(acc.chatId, '555');
  assert.match(tg.sent.at(-1)!.text, /Connected.*Link Cafe/s);

  await S.handleTelegramUpdate(pm(556, `/start ${code}`), { db, api: tg.api, log: quiet });
  assert.match(tg.sent.at(-1)!.text, /expired or was already used/);
  assert.equal(await db.telegramAccount.count({ where: { chatId: '556' } }), 0, 'a used code cannot link another chat');

  const old = await S.createLinkCode(db, owner.id, new Date(Date.now() - 16 * 60_000));
  await S.handleTelegramUpdate(pm(557, `/start ${old}`), { db, api: tg.api, log: quiet });
  assert.match(tg.sent.at(-1)!.text, /expired/);

  const first = await S.createLinkCode(db, owner.id);
  const second = await S.createLinkCode(db, owner.id);
  assert.equal((await S.consumeLinkCode(db, first, { id: 558 })).ok, false, 'a newer code cancels the older one');
  assert.equal((await S.consumeLinkCode(db, second, { id: 558 })).ok, true);
  assert.equal((await db.telegramAccount.findUnique({ where: { userId: owner.id } })).chatId, '558', 're-linking moves the account to the new chat');
  assert.equal(await db.telegramAccount.count({ where: { userId: owner.id } }), 1);

  // the same Telegram chat linked by a different user: it now belongs to that user only
  const other = await makeUser('other');
  await db.shopUser.create({ data: { userId: other.id, shopId: shop.id, role: 'ADMIN' } });
  assert.equal((await S.consumeLinkCode(db, await S.createLinkCode(db, other.id), { id: 558 })).ok, true);
  assert.equal(await db.telegramAccount.count({ where: { chatId: '558' } }), 1);
  assert.equal((await db.telegramAccount.findUnique({ where: { chatId: '558' } })).userId, other.id);

  assert.equal((await S.consumeLinkCode(db, 'not a code!', { id: 1 })).ok, false);
});

test('/report: only linked owner/admins, only their shops, only in private chat', async () => {
  const { shop, product } = await makeShop('Command Cafe');
  await order(shop.id, product.id, L(2026, 12, 6, 10, 0));
  const tg = fakeTelegram();
  const now = L(2026, 12, 7, 10, 0);
  const owner = await linkedAdmin(shop.id, 'OWNER');
  const staff = await linkedAdmin(shop.id, 'STAFF');

  await S.handleTelegramUpdate(pm(owner.chatId, '/report yesterday'), { db, api: tg.api, now, log: quiet });
  const msg = tg.sent.filter((s) => s.chat_id === owner.chatId).map((s) => s.text).join('\n');
  assert.match(msg, /Daily report — Command Cafe/);
  assert.match(msg, /Net income: <b>\$2\.50<\/b>/);

  const before = tg.sent.length;
  await S.handleTelegramUpdate(pm(staff.chatId, '/report'), { db, api: tg.api, now, log: quiet });
  assert.equal(tg.sent.length, before + 1);
  assert.match(tg.sent.at(-1)!.text, /not an owner or admin/);

  await S.handleTelegramUpdate(pm(999999, '/report'), { db, api: tg.api, now, log: quiet });
  assert.match(tg.sent.at(-1)!.text, /not connected/);

  const c = tg.sent.length;
  await S.handleTelegramUpdate(pm(owner.chatId, '/report', 'group'), { db, api: tg.api, now, log: quiet });
  await S.handleTelegramUpdate(pm(owner.chatId, '/report', 'supergroup'), { db, api: tg.api, now, log: quiet });
  await S.handleTelegramUpdate({ update_id: 1, edited_message: {} }, { db, api: tg.api, now, log: quiet });
  assert.equal(tg.sent.length, c, 'group chats and other updates get no answer');

  await S.handleTelegramUpdate(pm(owner.chatId, '/report@ScandineTestBot 2026-12-99'), { db, api: tg.api, now, log: quiet });
  assert.match(tg.sent.at(-1)!.text, /didn't understand/);

  // demoted to staff: reports stop at once
  await db.shopUser.updateMany({ where: { userId: owner.user.id }, data: { role: 'STAFF' } });
  await S.handleTelegramUpdate(pm(owner.chatId, '/report'), { db, api: tg.api, now, log: quiet });
  assert.match(tg.sent.at(-1)!.text, /not an owner or admin/);

  // pause / resume / disconnect
  await db.shopUser.updateMany({ where: { userId: owner.user.id }, data: { role: 'OWNER' } });
  await S.handleTelegramUpdate(pm(owner.chatId, '/pause'), { db, api: tg.api, now, log: quiet });
  assert.equal((await db.telegramAccount.findUnique({ where: { userId: owner.user.id } })).reportsEnabled, false);
  await S.handleTelegramUpdate(pm(owner.chatId, '/resume'), { db, api: tg.api, now, log: quiet });
  assert.equal((await db.telegramAccount.findUnique({ where: { userId: owner.user.id } })).reportsEnabled, true);
  await S.handleTelegramUpdate(pm(owner.chatId, '/disconnect'), { db, api: tg.api, now, log: quiet });
  assert.equal(await db.telegramAccount.count({ where: { userId: owner.user.id } }), 0);
});

// ================================================================= scheduled 23:00 run
test('23:00 run: daily to every linked owner/admin, monthly on the last day, never twice, retries failures', async () => {
  await db.telegramAccount.deleteMany({});
  const { shop, product } = await makeShop('Schedule Cafe');
  await order(shop.id, product.id, L(2026, 12, 31, 9, 0));
  await order(shop.id, product.id, L(2026, 12, 15, 9, 0));
  const owner = await linkedAdmin(shop.id, 'OWNER');
  const admin = await linkedAdmin(shop.id, 'ADMIN');
  const staff = await linkedAdmin(shop.id, 'STAFF');
  const paused = await linkedAdmin(shop.id, 'ADMIN');
  await db.telegramAccount.update({ where: { userId: paused.user.id }, data: { reportsEnabled: false } });
  const demo = await makeShop('Demo Cafe', { isDemo: true });
  await linkedAdmin(demo.shop.id, 'OWNER');
  const locked = await makeShop('Locked Cafe', { status: 'LOCKED' });
  await linkedAdmin(locked.shop.id, 'OWNER');

  const blocked = new Set([admin.chatId]);
  const tg = fakeTelegram({ blocked });
  const now = new Date('2026-12-31T16:07:00Z'); // 23:07 on the last day of December
  const r1 = await S.runScheduledReports({ db, api: tg.api, now, log: quiet });
  assert.equal(r1.businessDay, '2026-12-31');
  assert.equal(r1.monthly, '2026-12');
  assert.equal(r1.shops, 1, 'demo and locked shops are skipped');
  assert.equal(r1.sent, 2, 'owner: daily + monthly');
  assert.equal(r1.failed, 2, 'admin blocked the bot: daily + monthly failed');
  const toOwner = tg.sent.filter((s) => s.chat_id === owner.chatId).map((s) => s.text);
  assert.ok(toOwner.some((t) => t.includes('Daily report — Schedule Cafe') && t.includes('Thu 31 Dec 2026') && t.includes('$2.50')));
  assert.ok(toOwner.some((t) => t.includes('Monthly report — Schedule Cafe') && t.includes('December 2026') && t.includes('Net income: <b>$5.00</b>')));
  assert.ok(toOwner.findIndex((t) => t.includes('Daily report')) < toOwner.findIndex((t) => t.includes('Monthly report')), 'daily first');
  for (const who of [staff, paused]) assert.equal(tg.sent.filter((s) => s.chat_id === who.chatId).length, 0);
  assert.equal(await db.telegramReportDelivery.count({ where: { shopId: shop.id, status: 'SENT' } }), 2);
  assert.equal(await db.telegramReportDelivery.count({ where: { shopId: shop.id, status: 'FAILED' } }), 2);

  // cron fires again (Vercel retry): the owner is not sent anything twice; the admin is retried
  blocked.clear();
  const count = tg.sent.length;
  const r2 = await S.runScheduledReports({ db, api: tg.api, now: new Date('2026-12-31T16:40:00Z'), log: quiet });
  assert.equal(r2.sent, 2);
  assert.equal(r2.skipped, 2);
  assert.equal(tg.sent.slice(count).every((s) => s.chat_id === admin.chatId), true);
  const r3 = await S.runScheduledReports({ db, api: tg.api, now: new Date('2026-12-31T16:50:00Z'), log: quiet });
  assert.equal(r3.sent, 0);
  assert.equal(r3.skipped, 4);

  // two runs at the same moment still send once
  const tg2 = fakeTelegram();
  const day = { y: 2026, m: 12, d: 30 };
  const [a, b] = await Promise.all([
    S.runScheduledReports({ db, api: tg2.api, now: new Date('2026-12-30T16:05:00Z'), log: quiet, day }),
    S.runScheduledReports({ db, api: tg2.api, now: new Date('2026-12-30T16:05:00Z'), log: quiet, day }),
  ]);
  assert.equal(a.sent + b.sent, 2, 'owner + admin, once each');
  assert.equal(a.monthly, null, '30 Dec is not the last day: no monthly');
});

// ================================================================= HTTP endpoints
test('webhook endpoint: secret required, links and answers through Telegram', async () => {
  const { POST } = await import('../../src/app/api/telegram/webhook/route.ts');
  const tg = fakeTelegram();
  const realFetch = globalThis.fetch;
  globalThis.fetch = tg.fetch;
  try {
    const req = (body: any, secret?: string) => new Request('http://x/api/telegram/webhook', { method: 'POST', headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {}, body: JSON.stringify(body) });
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    assert.equal((await POST(req(pm(1, '/help'), 'anything'))).status, 503, 'disabled until a secret is configured');
    process.env.TELEGRAM_WEBHOOK_SECRET = 'S'.repeat(40);
    assert.equal((await POST(req(pm(1, '/help')))).status, 401);
    assert.equal((await POST(req(pm(1, '/help'), 'wrong'))).status, 401);
    assert.equal(tg.sent.length, 0);

    const { shop } = await makeShop('Webhook Cafe');
    const owner = await makeUser('owner');
    await db.shopUser.create({ data: { userId: owner.id, shopId: shop.id, role: 'OWNER' } });
    const code = await S.createLinkCode(db, owner.id);
    const res = await POST(req(pm(4242, `/start ${code}`), 'S'.repeat(40)));
    assert.equal(res.status, 200);
    assert.equal((await db.telegramAccount.findUnique({ where: { userId: owner.id } })).chatId, '4242');
    assert.match(tg.sent.at(-1)!.text, /Connected.*Webhook Cafe/s);
    assert.equal((await POST(new Request('http://x', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S'.repeat(40) }, body: 'not json' }))).status, 200);
  } finally { globalThis.fetch = realFetch; }
});

test('cron endpoint: CRON_SECRET required', async () => {
  const { GET } = await import('../../src/app/api/cron/telegram-reports/route.ts');
  const tg = fakeTelegram();
  const realFetch = globalThis.fetch;
  globalThis.fetch = tg.fetch;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await GET(new Request('http://x/api/cron/telegram-reports'))).status, 503, 'refuses to run without a secret');
    process.env.CRON_SECRET = 'C'.repeat(40);
    assert.equal((await GET(new Request('http://x/api/cron/telegram-reports'))).status, 401);
    assert.equal((await GET(new Request('http://x/api/cron/telegram-reports', { headers: { authorization: 'Bearer nope' } }))).status, 401);
    const auth = { authorization: `Bearer ${'C'.repeat(40)}` };
    assert.equal((await GET(new Request('http://x/api/cron/telegram-reports?day=bad', { headers: auth }))).status, 400);
    assert.equal((await GET(new Request('http://x/api/cron/telegram-reports?day=2099-01-01', { headers: auth }))).status, 400, 'a day that has not closed');
    // a past day through the real endpoint: Schedule Cafe owner + admin, Webhook Cafe owner (no sales: still told)
    const res = await GET(new Request('http://x/api/cron/telegram-reports?day=2026-12-01', { headers: auth }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.businessDay, '2026-12-01');
    assert.equal(body.monthly, null);
    assert.equal(body.sent, 3);
    assert.ok(tg.sent.some((s) => s.chat_id === '4242' && s.text.includes('Webhook Cafe') && s.text.includes('Net income: <b>$0.00</b> from 0 orders')));
    const again = await (await GET(new Request('http://x/api/cron/telegram-reports?day=2026-12-01', { headers: auth }))).json();
    assert.equal(again.sent, 0);
    assert.equal(again.skipped, 3);
    assert.ok(!JSON.stringify(body).includes('TEST-TOKEN'), 'the token is never returned');
  } finally { globalThis.fetch = realFetch; }
});
