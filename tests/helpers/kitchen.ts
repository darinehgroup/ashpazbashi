import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { ApiError, Item, NewPlan, OpResult, PantryEntry, PantryResult, Plan, State } from '../../core/api.ts';
import { fromLocal } from '../../core/time.ts';
import type { AppOptions } from '../../server/app.ts';
import { addMember, fakeClock, newSubscription, openSql, type OpInput, setupHome, startTestServer } from './server.ts';

export const TEHRAN = 'Asia/Tehran';
/** A moment in Tehran, in January 2027. */
export const at = (day: number, time: string) => fromLocal(`2027-01-${String(day).padStart(2, '0')}`, time, TEHRAN);

type Options = { now?: number; ai?: AppOptions['ai']; aiCap?: number; publicUrl?: string };

/** A home with an admin, a clock, and short ways to the routes of the kitchen. */
export async function startKitchen(t: TestContext, { now = at(9, '10:00'), ...options }: Options = {}) {
  const clock = fakeClock(now);
  const server = await startTestServer(t, { clock, ...options });
  const maryam = await setupHome(server);
  const sql = openSql(t, server);

  async function call<T>(method: string, path: string, body?: unknown, cookie = maryam): Promise<T> {
    const response = await server.request(path, { method, body, cookie });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${response.status} ${(JSON.parse(text) as ApiError).error}`);
    return JSON.parse(text) as T;
  }
  const get = <T>(path: string, cookie?: string) => call<T>('GET', path, undefined, cookie);
  const post = <T>(path: string, body: unknown = {}, cookie?: string) => call<T>('POST', path, body, cookie);
  const op = (input: OpInput, cookie?: string) => post<OpResult>('/api/ops', { opId: randomUUID(), ...input }, cookie);

  return {
    server,
    clock,
    sql,
    maryam,
    call,
    get,
    post,
    op,
    addMember: (name: string) => addMember(sql, name),
    async item(name: string): Promise<Item | undefined> {
      return (await get<State>('/api/state')).items.find((item) => item.name === name);
    },
    putAway: (...entries: PantryEntry[]) => post<PantryResult>('/api/pantry', { requestId: randomUUID(), entries }),
    plan: (input: Omit<NewPlan, 'requestId'>) => post<Plan>('/api/plans', { requestId: randomUUID(), ...input }),
    async subscribe(cookie = maryam) {
      await post('/api/push/subscriptions', newSubscription(), cookie);
      await call('PATCH', '/api/me/notifications', { notifyPush: true }, cookie);
    },
  };
}

export type Kitchen = Awaited<ReturnType<typeof startKitchen>>;
