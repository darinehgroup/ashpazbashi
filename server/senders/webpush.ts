import { generateRequestDetails, generateVAPIDKeys, type VapidKeys } from 'web-push';
import type { Central } from '../central.ts';
import type { Delivery, SubscriptionRow } from '../db.ts';
import type { Sender, SendResult } from './sender.ts';

const TTL_SECONDS = 12 * 60 * 60;
const TIMEOUT_MS = 10 * 1000;
export const KEYS_SETTING = 'vapid_keys';

const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
];

/** Only addresses of the known push services: the server must not send requests to any other place. */
export function isPushEndpoint(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, hostname, port, username, password } = new URL(text);
  if (protocol !== 'https:' || port || username || password) return false;
  return PUSH_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

/** The keys that identify this server to the push services. They are made once: new ones would end every subscription. */
export function loadVapidKeys(db: Pick<Central, 'tx' | 'getSetting' | 'addSetting'>): VapidKeys {
  return db.tx(() => {
    const saved = db.getSetting(KEYS_SETTING);
    if (saved) return JSON.parse(saved) as VapidKeys;
    const keys = generateVAPIDKeys();
    db.addSetting(KEYS_SETTING, JSON.stringify(keys));
    return keys;
  });
}

export function createWebPushSender(
  subject: string,
  vapidKeys: VapidKeys,
  timeoutMs = TIMEOUT_MS,
): Sender<Delivery, SubscriptionRow> {
  return {
    async send({ payload }, { endpoint, p256dh, auth }): Promise<SendResult> {
      let request;
      try {
        request = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
          vapidDetails: { subject, ...vapidKeys },
          TTL: TTL_SECONDS,
        });
      } catch (error) {
        // The keys of the subscription cannot encrypt anything.
        return { ok: false, error: 'rejected', detail: String(error) };
      }
      const { 'Content-Length': _, ...headers } = request.headers;
      try {
        // Not sendNotification of web-push: its timeout starts again with every byte, and it reads an answer of any size.
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: new Uint8Array(request.body),
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        await response.body?.cancel();
        return toResult(response.status);
      } catch (error) {
        const { name, cause } = error as Error;
        return { ok: false, error: 'unreachable', detail: (cause as { code?: string } | undefined)?.code ?? name };
      }
    },
  };
}

function toResult(status: number): SendResult {
  if (status >= 200 && status < 300) return { ok: true };
  const detail = `HTTP ${status}`;
  if (status === 404 || status === 410) return { ok: false, error: 'gone', gone: true, detail };
  return { ok: false, error: status === 429 || status >= 500 ? 'unreachable' : 'rejected', detail };
}
