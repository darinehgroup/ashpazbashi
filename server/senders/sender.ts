import type { FailureReason } from '../../core/api.ts';
import type { CodeSms, NewsSms } from '../../core/smsText.ts';
import type { PushDelivery, SubscriptionRow } from '../db.ts';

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

/** Its target is a phone number. The code that verifies one is sent without a row in the deliveries. */
export type SmsSender = Sender<{ payload: NewsSms | CodeSms }, string>;

export type Senders = {
  push: Sender<PushDelivery, SubscriptionRow>;
  /** Without it, SMS is not set up and is off for everyone. */
  sms?: SmsSender | undefined;
};
