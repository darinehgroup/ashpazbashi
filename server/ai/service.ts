import { type AiSettings, type Central, dayOf } from '../central.ts';
import type { Clock } from '../clock.ts';
import type { AiAccount } from '../config.ts';
import type { Ai } from './ai.ts';
import { createChatAi } from './chat.ts';

/** What is used when only the key is known. */
export const USUAL_AI = { baseUrl: 'https://api.avalai.ir/v1', model: 'gpt-6-luna' };
/** The prices of that model at AvalAI, in dollars for a million tokens. */
const USUAL_PRICES = { priceIn: 0.1, priceOut: 0.5 };
const DAILY_CAP = 1000;

export type AiService = ReturnType<typeof createAiService>;

type Options = {
  central: Central;
  clock: Clock;
  /** From the environment; what is set in the panel comes first. */
  account: AiAccount | null;
  /** Takes the place of the real one in tests. */
  fixed?: Ai | undefined;
};

/** The AI as the owner has set it up in the panel. The members and the app never see the key or the address. */
export function createAiService({ central, clock, account, fixed }: Options) {
  let made: { key: string; ai: Ai } | undefined;

  function getSettings(): AiSettings {
    const { baseUrl = USUAL_AI.baseUrl, model = USUAL_AI.model } = account ?? {};
    return {
      baseUrl,
      apiKey: account?.apiKey ?? null,
      model,
      visionModel: account?.visionModel ?? model,
      ...USUAL_PRICES,
      dailyCap: DAILY_CAP,
      ...central.read('ai'),
    };
  }

  return {
    getSettings,
    /** Undefined when it is not set up. */
    get(): Ai | undefined {
      if (fixed) return fixed;
      const { baseUrl, apiKey, model, visionModel } = getSettings();
      // A model at home may need no key; the usual service always does.
      if (!apiKey && baseUrl === USUAL_AI.baseUrl) return undefined;
      const key = JSON.stringify([baseUrl, apiKey, model, visionModel]);
      if (made?.key !== key) made = { key, ai: createChatAi({ baseUrl, apiKey, model, visionModel }) };
      return made.ai;
    },
    /** Whether all homes together have used up what the owner allows for a day. */
    isUsedUp: () => central.countAiCalls(dayOf(clock.now())) >= getSettings().dailyCap,
  };
}
