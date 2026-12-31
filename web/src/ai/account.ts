// How this device reaches an AI: the user's own key, and the model they have chosen. It stays on the device; it is
// not in a backup, and goes to nobody but the service itself.
import { useSyncExternalStore } from 'react';

export type AiAccount = {
  baseUrl: string;
  /** Empty only for a service that needs none. */
  apiKey: string;
  model: string;
  /** Looks at the photos; empty for the same one. */
  visionModel: string;
};

/** Reads text and photos, answers in a fixed shape, and costs little. */
export const USUAL_MODEL = 'gpt-6-luna';
/** AvalAI: the models of many makers, paid in Iran. */
export const USUAL_URL = 'https://api.avalai.ir/v1';

const KEY = 'ashpazbashi.ai';
const listeners = new Set<() => void>();

function stored(): AiAccount | null {
  try {
    const { baseUrl = USUAL_URL, apiKey = '', model = USUAL_MODEL, visionModel = '' } = JSON.parse(localStorage.getItem(KEY)!) as Partial<AiAccount>;
    return { baseUrl, apiKey, model, visionModel };
  } catch {
    return null;
  }
}

let account = stored();

export function setAccount(next: AiAccount | null) {
  account = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage it lasts as long as the page.
  }
  for (const listener of listeners) listener();
}

/** Null when none is connected. */
export function useAccount(): AiAccount | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => account,
  );
}
