export type Clock = { now(): number };

/** The only place that reads the real time; tests use a clock of their own. */
export const systemClock: Clock = { now: () => Date.now() };
