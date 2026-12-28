import type { SmsAccount } from '../config.ts';
import type { SendResult, SmsSender } from './sender.ts';

// https://sms.ir/rest-api/
const TIMEOUT_MS = 10 * 1000;
const SUCCESS = 1;
/** Trouble of the service itself, and too many requests; the other codes are about our account or the message. */
const TRY_LATER = [0, 20];

/** Sends through sms.ir with the templates of the owner. The target is a number like 09123456789. */
export function createSmsIrSender(account: SmsAccount, timeoutMs = TIMEOUT_MS): SmsSender {
  return {
    async send({ payload }, mobile): Promise<SendResult> {
      const templateId = 'CODE' in payload ? account.templateCode : account.templateNews;
      const parameters = Object.entries(payload).map(([name, value]) => ({ name, value }));
      try {
        const response = await fetch(`${account.baseUrl}/v1/send/verify`, {
          method: 'POST',
          headers: { 'X-API-KEY': account.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ mobile, templateId, parameters }),
          // The key must not follow to another address.
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        return toResult(response.status, readStatus(await response.text()));
      } catch (error) {
        // Not the message of the error: it may quote the key.
        const { name, cause } = error as Error;
        return { ok: false, error: 'unreachable', detail: (cause as { code?: string } | undefined)?.code ?? name };
      }
    },
  };
}

/** The status in the body of an answer; null when it is not an answer of sms.ir. */
function readStatus(text: string): number | null {
  try {
    const status = JSON.parse(text)?.status;
    return typeof status === 'number' ? status : null;
  } catch {
    return null;
  }
}

function toResult(http: number, status: number | null): SendResult {
  if (http === 200 && status === SUCCESS) return { ok: true };
  const later = http === 429 || http >= 500 || (status === null ? http === 200 : TRY_LATER.includes(status));
  return { ok: false, error: later ? 'unreachable' : 'rejected', detail: `HTTP ${http}, status ${status}` };
}
