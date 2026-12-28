import type { FailureReason } from '../../core/api.ts';
import type { Delivery } from '../db.ts';
import type { SendResult } from './sender.ts';

export type FakeSender<Target> = ReturnType<typeof createFakeSender<Target>>;

/** A Sender for tests: sends nothing and remembers every attempt. */
export function createFakeSender<Target>() {
  const attempts: { delivery: Delivery; target: Target; result: SendResult }[] = [];
  let failures = 0;
  let error: FailureReason = 'unreachable';

  return {
    /** Every attempt, also the failed ones, oldest first. */
    attempts,
    /** The next attempts fail; with 'gone' the target is forgotten too. 0 ends it. */
    failNext(count: number, reason: FailureReason = 'unreachable') {
      failures = count;
      error = reason;
    },
    async send(delivery: Delivery, target: Target): Promise<SendResult> {
      const result: SendResult = failures > 0 ? { ok: false, error, gone: error === 'gone' } : { ok: true };
      failures = Math.max(0, failures - 1);
      attempts.push({ delivery, target, result });
      return result;
    },
  };
}
