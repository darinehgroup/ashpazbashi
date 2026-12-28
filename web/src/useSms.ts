// Verifying a phone number: what is typed, the code that was asked for and how long it still works. One per
// signed-in device, above the page, so that a look at another page and back finds it as it was.
// The number stays in the memory of the page only.
import { useEffect, useRef, useState } from 'react';
import type { Notifications, PhoneCode } from '../../core/api.ts';
import { latinDigits } from '../../core/text.ts';
import { call, type Failure, SMS_TIMEOUT_MS } from './api.ts';
import { CODE_KEY } from './local.ts';
import { checkNumber, CODE_MS, codeProblem, persianDigits, RESEND_MS } from './sms.ts';
import type { News } from './useNews.ts';

/** A code that is on its way or has arrived. The times are on the clock of this device. */
export type Pending = {
  /** Empty when the app was opened again meanwhile: the number is kept nowhere. */
  phone: string;
  expiresAt: number;
  resendAt: number;
  /** Why this code is over, when the server has said so. */
  ended: string | null;
  /** The answer to the request got lost, so whether an SMS went out is not known. */
  unsure?: boolean;
};

export type SendError = { kind: 'failed' | 'unknown'; text: string };

/** Until then no code can be asked for; the text says why, when the server has said it. */
export type Limit = { until: number; text: string | null };

export type Busy = 'send' | 'resend' | 'verify' | 'check' | null;

const UNKNOWN = 'نتیجه‌ی درخواست مشخص نشد. اتصال اینترنت را بررسی کنید.';

/** A server that could not be reached, or something in front of it: the request may have arrived. */
const lost = ({ status, error }: Failure) => status === 0 || (status >= 500 && error !== 'sms_not_sent');

/** Survives the app being closed while the SMS app is read; on iPhones that happens. */
function keptTimes(): Pending | null {
  try {
    const kept = JSON.parse(localStorage.getItem(CODE_KEY) ?? 'null') as Partial<Pending> | null;
    const { expiresAt, resendAt } = kept ?? {};
    if (typeof expiresAt !== 'number' || typeof resendAt !== 'number') return null;
    const now = Date.now();
    // A time further ahead than a code lasts is from a clock that has moved.
    if (expiresAt <= now || expiresAt > now + CODE_MS) return null;
    return { phone: '', expiresAt, resendAt, ended: null };
  } catch {
    return null;
  }
}

function keepTimes(pending: Pending | null) {
  try {
    if (!pending || pending.ended) localStorage.removeItem(CODE_KEY);
    else {
      const { expiresAt, resendAt } = pending;
      localStorage.setItem(CODE_KEY, JSON.stringify({ expiresAt, resendAt }));
    }
  } catch {
    // Without storage the code box only stays while the app stays open.
  }
}

export function useSms(news: News, onVerified: () => void) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending | null>(keptTimes);
  /** "Change the number": the form of the number, while the code before it may still work. */
  const [changing, setChanging] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [numberError, setNumberError] = useState<string | null>(null);
  /** What became of the last request for a code, from either form. */
  const [sendError, setSendError] = useState<SendError | null>(null);
  const [limit, setLimit] = useState<Limit | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  /** The server has refused the code: it is selected, to be typed over. */
  const [wrong, setWrong] = useState(0);
  const [resent, setResent] = useState(false);
  /** Grows with every code that this page was told about; the code box then gets the focus. */
  const [sent, setSent] = useState(0);
  const running = useRef(false);
  /** The request whose answer got lost, for "check again". */
  const unanswered = useRef<{ phone: string; at: number } | null>(null);

  useEffect(() => keepTimes(pending), [pending]);

  function reset() {
    setDraft('');
    setPending(null);
    setChanging(false);
    setCode('');
    setNumberError(null);
    setSendError(null);
    setLimit(null);
    setCodeError(null);
    setResent(false);
  }

  // Verified, here or on another device: nothing of the steps before stays.
  const verified = news.settings?.phoneVerified === true;
  useEffect(() => {
    if (verified) reset();
  }, [verified]);

  async function run(kind: Exclude<Busy, null>, work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    try {
      await work();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  function toCodeBox(next: Pending) {
    setPending(next);
    setChanging(false);
    setCode('');
    setCodeError(null);
    setNumberError(null);
    setSendError(null);
    setSent((count) => count + 1);
  }

  /**
   * A refusal because SMS has been taken out of the settings while this page was open: the settings are
   * read again, and the part shows that. False when they could not be read, or say otherwise.
   */
  async function goneFromServer({ error }: Failure): Promise<boolean> {
    return error === 'sms_not_configured' && (await news.reread())?.smsConfigured === false;
  }

  /** A new code for the number; "from" is the step the request was made in. */
  const ask = (phone: string, from: 'number' | 'code') =>
    run(from === 'number' ? 'send' : 'resend', async () => {
      setSendError(null);
      setCodeError(null);
      setResent(false);
      const at = Date.now();
      const result = await call<PhoneCode>('/api/me/phone', { phone }, undefined, undefined, SMS_TIMEOUT_MS);
      if (result.ok) {
        const now = Date.now();
        const { expiresInMs, resendInMs } = result.data;
        setLimit(null);
        setResent(from === 'code');
        return toCodeBox({ phone, expiresAt: now + expiresInMs, resendAt: now + resendInMs, ended: null });
      }
      const { failure } = result;
      if (failure.status === 429) {
        return setLimit({ until: Date.now() + (failure.retryAfter ?? 60) * 1000, text: failure.message });
      }
      if (failure.error === 'sms_not_sent') {
        // The attempt counts for the limits, and the server has already ended the code before it.
        setLimit({ until: at + RESEND_MS, text: null });
        if (from === 'number') {
          setPending(null);
          return setSendError({ kind: 'failed', text: `${failure.message}.` });
        }
        const ended = `${failure.message}. کد قبلی دیگر کار نمی‌کند.`;
        return setPending((old) => old && { ...old, ended });
      }
      if (lost(failure)) {
        unanswered.current = { phone, at };
        return setSendError({ kind: 'unknown', text: UNKNOWN });
      }
      // Only the form of the number has a field to put this under.
      if (failure.status === 400 && from === 'number') return setNumberError(failure.message);
      if (await goneFromServer(failure)) return;
      setSendError({ kind: 'failed', text: failure.message });
    });

  return {
    draft,
    pending,
    changing,
    code,
    busy,
    numberError,
    sendError,
    limit,
    codeError,
    wrong,
    resent,
    sent,

    type(text: string) {
      setDraft(text);
      setNumberError(null);
      setSendError(null);
    },

    typeCode(text: string) {
      setCode(text);
      setCodeError(null);
    },

    /** The button of the number form. */
    send() {
      if (running.current) return;
      const checked = checkNumber(draft);
      if ('error' in checked) return setNumberError(checked.error);
      void ask(checked.phone, 'number');
    },

    /**
     * Back to a code that still works, without any request. Apart from send(), so that a button that
     * says "back" can never cost an SMS, however old its label is.
     */
    goBack() {
      setChanging(false);
      setSent((count) => count + 1);
    },

    /** Whether the number in the field is the one whose code still works, and no new one can be asked for. */
    canReturn(now = Date.now()) {
      const checked = checkNumber(draft);
      if (!pending || pending.ended || !('phone' in checked) || checked.phone !== pending.phone) return false;
      // Only while a new one cannot be asked for anyway.
      return now < pending.expiresAt && (now < pending.resendAt || (limit !== null && now < limit.until));
    },

    resend() {
      if (!pending || running.current) return;
      // Without the number, it has to be typed again.
      if (!pending.phone) return this.change();
      void ask(pending.phone, 'code');
    },

    change() {
      if (pending?.phone) setDraft(persianDigits(pending.phone));
      setChanging(true);
      // An SMS that may be on its way can still be looked for from the other form.
      setSendError((old) => (old?.kind === 'unknown' ? old : null));
      setNumberError(null);
      setCodeError(null);
      setResent(false);
      // A code that is over, or whose number is gone, is nothing to come back to.
      if (pending && (pending.ended || !pending.phone)) setPending(null);
    },

    /** After a request whose answer got lost: looks before anything is sent a second time. */
    check() {
      const request = unanswered.current;
      if (!request) return setSendError(null);
      void run('check', async () => {
        if (!(await news.reread())) return;
        setSendError(null);
        const expiresAt = request.at + CODE_MS;
        if (Date.now() >= expiresAt) return;
        const resendAt = request.at + RESEND_MS;
        toCodeBox({ phone: request.phone, expiresAt, resendAt, ended: null, unsure: true });
      });
    },

    verify() {
      const problem = codeProblem(code);
      if (problem) return setCodeError(problem);
      void run('verify', async () => {
        setCodeError(null);
        setResent(false);
        const result = await news.change(() =>
          call<Notifications>('/api/me/phone/verify', { code: latinDigits(code) }),
        );
        if (result.ok) {
          reset();
          return onVerified();
        }
        const { failure } = result;
        // It may have arrived before: then the number is verified already, and the page shows that.
        if (failure.status === 410 || lost(failure)) {
          if ((await news.reread())?.phoneVerified) return onVerified();
        }
        if (failure.status === 410) {
          // The server has no code that works: there is none on its way to look for.
          setSendError(null);
          return setPending((old) => old && { ...old, ended: failure.message });
        }
        if (lost(failure)) return setCodeError('کد بررسی نشد. اتصال اینترنت را بررسی کنید.');
        if (await goneFromServer(failure)) return;
        setCodeError(failure.message);
        if (failure.error === 'invalid_code') setWrong((count) => count + 1);
      });
    },

    reset,
  };
}

export type Sms = ReturnType<typeof useSms>;
