// Asking the AI: whether it is there, and one question at a time.
import { useRef, useState } from 'react';
import type { AiStatus } from '../../core/api.ts';
import { call, type Result } from './api.ts';
import { useRead } from './useRead.ts';

/** The server itself waits up to three minutes for an answer. */
const AI_TIMEOUT_MS = 190_000;

export function useAi() {
  const status = useRead<AiStatus>('/api/ai', undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asking = useRef(false);

  /** Null when it did not work; the error is then set. */
  async function ask<T>(path: string, body: unknown): Promise<T | null> {
    if (asking.current) return null;
    asking.current = true;
    setBusy(true);
    setError('');
    const result: Result<T> = await call<T>(path, body, undefined, undefined, AI_TIMEOUT_MS);
    asking.current = false;
    setBusy(false);
    status.reload();
    if (result.ok) return result.data;
    setError(result.failure.status === 0 ? 'جوابی نرسید. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    return null;
  }

  return {
    /** Null until the server has told. */
    configured: status.data?.configured ?? null,
    /** Whose server it is. */
    host: status.data?.host ?? '',
    left: status.data?.left ?? 0,
    busy,
    error,
    ask,
  };
}
