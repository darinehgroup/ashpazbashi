// What the pages say about the AI: that it could be connected, and what went wrong.
import { type AiProblem, FAILURES } from '../ai/useAi.ts';
import { AI_PATH } from '../route.ts';
import { Notice } from './Notice.tsx';

export function AiFailed({ problem }: { problem: AiProblem }) {
  const { reason, detail } = problem;
  return (
    <Notice tone="problem">
      <p>{FAILURES[reason]}</p>
      {reason === 'account' && (
        <>
          {detail && (
            <p className="ai-detail" dir="auto">
              {detail}
            </p>
          )}
          <p>
            <a href={AI_PATH}>تنظیمات هوش مصنوعی</a>
          </p>
        </>
      )}
    </Notice>
  );
}

/** Where the AI could help, for whoever has not connected one: everything beside it works without. */
export function AiOffer({ children }: { children: string }) {
  return (
    <p className="hint">
      {children} <a href={AI_PATH}>وصل کردن هوش مصنوعی</a>
    </p>
  );
}
