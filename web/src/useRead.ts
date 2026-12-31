// Something that a page reads from the server and keeps up to date while it is open.
import { useEffect, useRef, useState } from 'react';
import { call, type Failure } from './api.ts';
import { useCut } from './hooks.ts';

export type Reading<T> = {
  data: T | null;
  /** Why there is nothing to show; a failed refresh keeps what is on screen. */
  failure: Failure | null;
  reload(): void;
  /** Takes over what another request has just answered with. */
  set(data: T): void;
};

/** The last answers, to show at once on the way back to a page while they are read again. */
const kept = new Map<string, unknown>();
const KEPT_MAX = 30;

export function forgetReadings() {
  kept.clear();
}

function keep(path: string, data: unknown) {
  kept.delete(path);
  kept.set(path, data);
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
}

/** rev: of the home as last heard of; a newer one means that the answer may have changed. */
export function useRead<T extends object>(path: string, rev: number | undefined): Reading<T> {
  const [data, setData] = useState((kept.get(path) as T | undefined) ?? null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const cutOff = useCut();
  // Counts the requests, so that a late answer does not take the place of a newer one.
  const asked = useRef(0);

  async function read() {
    const request = ++asked.current;
    const result = await call<T>(path);
    if (request !== asked.current) return;
    if (result.ok) {
      keep(path, result.data);
      setData(result.data);
      setFailure(null);
    } else {
      // Gone for good is not the same as a failed refresh.
      if (result.failure.status === 404) {
        kept.delete(path);
        setData(null);
      }
      setFailure(result.failure);
    }
  }

  const known = useRef({ path, rev });
  useEffect(() => {
    if (known.current.path !== path) {
      setData((kept.get(path) as T | undefined) ?? null);
      setFailure(null);
    }
    known.current = { path, rev };
    void read();
    return () => void asked.current++;
  }, [path, rev]);

  useEffect(() => {
    if (!cutOff && failure) void read();
  }, [cutOff]);

  function reload() {
    setFailure(null);
    void read();
  }

  function set(next: T) {
    asked.current++;
    keep(path, next);
    setData(next);
    setFailure(null);
  }

  return { data, failure: data === null ? failure : null, reload, set };
}
