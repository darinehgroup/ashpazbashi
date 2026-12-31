import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Account, NewInvite } from '../../core/api.ts';
import type { Ai } from '../../server/ai/ai.ts';
import { createBilling } from '../../server/billing.ts';
import { PACKAGE, SECRET, startBazaar } from '../helpers/bazaar.ts';
import { cookieOf, DAY, errorOf, fakeClock, newPhone, setupHome, START, startTestServer } from '../helpers/server.ts';

const BASE = 'ashpazbashi.base.monthly';
const PRO = 'ashpazbashi.pro.monthly';
const HOUR = 60 * 60 * 1000;

async function start(t: TestContext) {
  const bazaar = await startBazaar();
  t.after(() => bazaar.close());
  const clock = fakeClock();
  const ai = { readWish: async () => ({ dishes: [], day: null, time: null, unknown: [], note: '' }) } as unknown as Ai;
  const server = await startTestServer(t, { clock, ai, aiCap: 2, bazaarUrl: bazaar.url });
  server.central.write('bazaar', { packageName: PACKAGE, apiSecret: SECRET });
  const maryam = await setupHome(server);
  const claim = (purchaseToken: string, cookie = maryam, productId = PRO) => server.post('/api/plan/bazaar', { productId, purchaseToken }, { cookie });
  const account = async (cookie = maryam) => (await (await server.request('/api/account', { cookie })).json()) as Account;
  const ask = async (cookie = maryam) => (await server.post('/api/plans/ask', { text: 'شام' }, { cookie })).status;
  /** What the server does once an hour. */
  const renew = () => createBilling({ central: server.central, clock, baseUrl: bazaar.url, log: server.app.log }).renew();
  return { bazaar, clock, server, maryam, claim, account, ask, renew };
}

async function refused(response: Response | Promise<Response>, status: number, error: string) {
  const answer = await response;
  assert.deepEqual([answer.status, (await errorOf(answer)).error], [status, error]);
}

test('the free plan has two requests a day, and a subscription in Bazaar opens more at once', async (t) => {
  const { bazaar, claim, account, ask } = await start(t);
  assert.deepEqual([await ask(), await ask(), await ask()], [200, 200, 429]);
  bazaar.purchases.set('token-1', { sku: BASE, validUntil: START + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  const response = await claim('token-1');
  assert.equal(response.status, 200);
  const { plan } = (await response.json()) as Account;
  assert.deepEqual([plan.id, plan.aiDaily, plan.aiLeft, plan.until, plan.renews], ['base', 20, 18, START + 30 * DAY, true]);
  assert.equal(await ask(), 200);
  assert.equal((await account()).plan.aiLeft, 17);
});

test('what the app says about a purchase counts for nothing; only what Bazaar says', async (t) => {
  const { bazaar, claim, account, server, clock } = await start(t);
  await refused(claim('made-up'), 409, 'purchase_not_valid');
  // The app claims the big plan with a token of the small one.
  bazaar.purchases.set('small', { sku: BASE, validUntil: START + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  assert.equal(((await (await claim('small', undefined, PRO)).json()) as Account).plan.id, 'base');
  bazaar.purchases.set('old', { sku: PRO, validUntil: START - 1, autoRenewing: false, id: 'sub-2' });
  await refused(claim('old'), 409, 'purchase_not_valid');
  bazaar.purchases.set('strange', { sku: 'another.product', validUntil: START + DAY, autoRenewing: true, id: 'sub-3' });
  await refused(claim('strange'), 409, 'unknown_product');
  // A path in the token stays a token.
  await refused(claim('../../other/active-subscriptions/small'), 409, 'purchase_not_valid');
  bazaar.goDown(true);
  await refused(claim('small'), 502, 'store_unreachable');
  bazaar.goDown(false);
  server.central.write('bazaar', { packageName: PACKAGE, apiSecret: 'wrong' });
  await refused(claim('small'), 502, 'store_unreachable');
  assert.ok(!server.log().includes('wrong') && !server.log().includes(SECRET));
  clock.time += 10 * 60 * 1000;
  assert.equal((await account()).plan.id, 'base', 'trouble with Bazaar takes nothing away');
});

test('one subscription pays for one home; its owner may take it along, nobody else can use it', async (t) => {
  const { bazaar, claim, account, server, maryam } = await start(t);
  bazaar.purchases.set('token-1', { sku: PRO, validUntil: START + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  // Bazaar gives a new token at each renewal, for the same subscription.
  bazaar.purchases.set('token-2', { sku: PRO, validUntil: START + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  assert.equal((await claim('token-1')).status, 200);
  const ali = await setupHome(server, newPhone(), 'علی');
  await refused(claim('token-1', ali), 409, 'purchase_taken');
  await refused(claim('token-2', ali), 409, 'purchase_taken');
  assert.equal((await account(ali)).plan.id, 'free');

  const second = cookieOf(await server.post('/api/account/homes', { name: 'ویلا' }, { cookie: maryam }));
  assert.equal((await account(second)).plan.id, 'free');
  assert.equal((await claim('token-2', second)).status, 200);
  assert.equal((await account(second)).plan.id, 'pro');
  assert.equal(server.central.findHome(1)!.plan, 'free');
});

test('the members share the plan of the home', async (t) => {
  const { bazaar, claim, account, server, maryam, ask } = await start(t);
  const { code } = (await (await server.post('/api/invites', {}, { cookie: maryam })).json()) as NewInvite;
  const sara = cookieOf(await server.post('/api/signup', { phone: newPhone(), password: 'long enough', name: 'سارا', invite: code }));
  assert.deepEqual([await ask(sara), await ask(), await ask(sara)], [200, 200, 429]);
  bazaar.purchases.set('token-1', { sku: PRO, validUntil: START + 30 * DAY, autoRenewing: true, id: 'sub-1' });
  assert.equal((await claim('token-1', sara)).status, 200);
  assert.equal((await account()).plan.id, 'pro');
});

test('a subscription that renews goes on, and one that does not ends', async (t) => {
  const { bazaar, clock, claim, account, renew } = await start(t);
  const end = START + 30 * DAY;
  bazaar.purchases.set('token-1', { sku: PRO, validUntil: end, autoRenewing: true, id: 'sub-1' });
  await claim('token-1');
  clock.time = end + HOUR;
  // Bazaar is late, or cannot be reached: nothing changes for a day.
  bazaar.goDown(true);
  await renew();
  assert.equal((await account()).plan.id, 'pro');
  bazaar.goDown(false);
  clock.time += 2 * HOUR;
  bazaar.purchases.set('token-1', { sku: PRO, validUntil: end + 30 * DAY, autoRenewing: false, id: 'sub-1' });
  await renew();
  const { plan } = await account();
  assert.deepEqual([plan.id, plan.until, plan.renews], ['pro', end + 30 * DAY, false]);
  // It was cancelled meanwhile, so it runs out without a day more.
  clock.time = end + 30 * DAY - 1;
  assert.equal((await account()).plan.id, 'pro');
  clock.time += 1;
  assert.equal((await account()).plan.id, 'free');
  assert.equal((await account()).plan.until, null);
});

test('a subscription that Bazaar does not know any more ends after the day of grace, and is not asked about for ever', async (t) => {
  const { bazaar, clock, claim, account, renew } = await start(t);
  bazaar.purchases.set('token-1', { sku: BASE, validUntil: START + DAY, autoRenewing: true, id: 'sub-1' });
  await claim('token-1', undefined, BASE);
  bazaar.purchases.clear();
  clock.time = START + DAY + 2 * HOUR;
  await renew();
  assert.equal((await account()).plan.id, 'base');
  clock.time = START + 2 * DAY + HOUR;
  await renew();
  assert.equal((await account()).plan.id, 'free');
  const count = bazaar.asked.length;
  clock.time += 10 * DAY;
  await renew();
  assert.equal(bazaar.asked.length, count);
});
