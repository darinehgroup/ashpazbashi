import { useEffect, useState } from 'react';
import { ask } from './ask.ts';

/** What one part of the panel shows; read again whenever the path changes. */
export function usePart<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let isOld = false;
    void ask<T>(path).then((result) => {
      if (isOld) return;
      if (result.ok) {
        setData(result.data);
        setError('');
      } else setError(result.message);
    });
    return () => void (isOld = true);
  }, [path, round]);
  return { data, error, reload: () => setRound((old) => old + 1), set: setData };
}
