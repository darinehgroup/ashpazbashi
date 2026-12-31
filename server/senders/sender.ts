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
export type Sender<Message, Target> = { send(delivery: Message, target: Target): Promise<SendResult> };

export type Senders = { push: Sender<Delivery, SubscriptionRow> };
