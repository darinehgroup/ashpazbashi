import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeSubscription = { sku: string; validUntil: number; autoRenewing: boolean; id: string };

export const PACKAGE = 'com.darineh.ashpazbashi';
export const SECRET = 'bazaar-secret-1234';

/** Stands in for the developer API of Cafe Bazaar, as its documentation describes it. */
export async function startBazaar(port = 0) {
  /** What each token leads to. */
  const purchases = new Map<string, FakeSubscription>();
  const asked: string[] = [];
  let isDown = false;
  const server = createServer((request, response) => {
    const answer = (status: number, body: object) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    asked.push(request.url!);
    if (isDown) return answer(503, {});
    if (request.headers['cafebazaar-pishkhan-api-secret'] !== SECRET) return answer(403, { error: 'permission_denied' });
    const [, name, token] = /^\/applications\/([^/]+)\/active-subscriptions\/([^/]+)\/$/.exec(request.url!) ?? [];
    if (name !== PACKAGE) return answer(404, { error: 'invalid_value', error_description: 'Package name is invalid' });
    const found = purchases.get(decodeURIComponent(token!));
    if (!found) return answer(404, { error: 'not_found', error_description: 'no subscription found!' });
    const { sku, validUntil, autoRenewing, id } = found;
    answer(200, {
      subscriptions: [
        {
          kind: 'androidpublisher#subscriptionPurchase',
          initiationTimestampMsec: 1,
          validUntilTimestampMsec: validUntil,
          autoRenewing,
          linkedSubscriptionToken: id,
          sku,
        },
      ],
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    purchases,
    asked,
    goDown: (down: boolean) => void (isDown = down),
    close: () => void server.close(),
  };
}
