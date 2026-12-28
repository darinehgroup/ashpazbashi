import type { FailureReason } from '../../core/api.ts';
import type { Delivery, SubscriptionRow } from '../db.ts';

export type SendResult =
  | { ok: true }
  | {
      ok: false;
      error: FailureReason;
      /** The target does not exist any more and must be forgotten. */
      gone?: boolean;
      /** For the log; without the address of the target. */
      detail?: string;
    };

/** Makes one attempt to bring a delivery to one target. It never throws. */
export type Sender<Target> = { send(delivery: Delivery, target: Target): Promise<SendResult> };

/** A channel without a sender is off for everyone. */
export type Senders = { push: Sender<SubscriptionRow> };
