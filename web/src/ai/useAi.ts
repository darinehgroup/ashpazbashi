// Asking the AI, one question at a time.
import { useRef, useState } from 'react';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { type AiAccount, useAccount } from './account.ts';
import { AiError, type AiFailure } from './ai.ts';

type Asking = typeof import('./ask.ts');
type Question<T> = (asking: Asking, context: import('./ask.ts').Context) => Promise<T>;

export const FAILURES: Record<AiFailure, string> = {
  unreachable: 'هوش مصنوعی جواب نداد. اتصال اینترنت را بررسی کنید و دوباره امتحان کنید.',
  busy: 'هوش مصنوعی الان شلوغ است؛ یکی دو دقیقه‌ی دیگر دوباره امتحان کنید.',
  account: 'سرویس هوش مصنوعی درخواست را نپذیرفت؛ کلید، اعتبار و نام مدل را در تنظیمات ببینید.',
  refused: 'هوش مصنوعی به این درخواست جواب نداد؛ جور دیگری بنویسید.',
  unreadable: 'جواب هوش مصنوعی به درد نخورد؛ دوباره امتحان کنید.',
};

export type AiProblem = { reason: AiFailure; /** What the service said, for whoever set it up. */ detail: string };

let made: { account: AiAccount; ai: import('./ai.ts').Ai } | undefined;

export async function askAi<T>(account: AiAccount, kitchen: Kitchen, question: Question<T>): Promise<T> {
  const [asking, { createChatAi }] = await Promise.all([import('./ask.ts'), import('./chat.ts')]);
  // It remembers which models want a simpler question.
  if (made?.account !== account) made = { account, ai: createChatAi(account) };
  return question(asking, { ai: made.ai, kitchen });
}

export function toProblem(error: unknown): AiProblem {
  if (error instanceof AiError) return { reason: error.reason, detail: error.message };
  throw error;
}

export function useAi(kitchen: Kitchen) {
  const account = useAccount();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const asking = useRef(false);

  /** Null when it did not work; the problem is then set. */
  async function ask<T>(question: Question<T>): Promise<T | null> {
    if (asking.current || !account) return null;
    asking.current = true;
    setBusy(true);
    setProblem(null);
    try {
      return await askAi(account, kitchen, question);
    } catch (error) {
      setProblem(toProblem(error));
      return null;
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }

  return { connected: account !== null, busy, problem, ask };
}
