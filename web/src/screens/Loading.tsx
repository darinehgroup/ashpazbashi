import { useEffect, useState } from 'react';
import type { Failure } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { Bashi, Wordmark } from '../components/brand.tsx';
import { Dots } from '../components/Waiting.tsx';
import { useCut, useTitle } from '../hooks.ts';

/** Shown only while the app cannot yet tell where to go. */
export function Loading({ failure, onRetry }: { failure: Failure | null; onRetry(): void }) {
  const [slow, setSlow] = useState(false);
  const online = useCut() !== 'device';
  useTitle();

  useEffect(() => {
    setSlow(false);
    if (failure) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [failure]);

  let message = '';
  if (failure?.status === 0) {
    message = online
      ? 'آشپزباشی باز نشد. دوباره امتحان کنید.'
      : 'اینترنت قطع است. برای باز کردن آشپزباشی به اینترنت وصل شوید.';
  } else if (failure) message = failure.message;

  return (
    <main className="loading">
      <Wordmark />
      <h1 className="visually-hidden">آشپزباشی</h1>
      <Bashi mood={failure ? 'oops' : 'thinking'} />
      {failure ? (
        <>
          <p role="alert">{message}</p>
          <Button variant="secondary" onClick={onRetry}>
            تلاش دوباره
          </Button>
        </>
      ) : (
        <div className="loading-wait" role="status">
          <span className="visually-hidden">در حال آماده‌سازی آشپزباشی</span>
          <Dots />
          {slow && <p aria-hidden="true">در حال آماده‌سازی…</p>}
        </div>
      )}
    </main>
  );
}
