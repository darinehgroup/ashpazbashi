import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { Home } from '../core/api.ts';
import type { AiService } from './ai/service.ts';
import type { Billing } from './billing.ts';
import type { Central } from './central.ts';
import type { Clock } from './clock.ts';
import { type Db, openDb } from './db.ts';
import type { Limiter } from './limiter.ts';
import { createNotifier, type Notifier, type Timing } from './notifier.ts';
import type { Senders } from './senders/sender.ts';
import { KEYS_SETTING } from './senders/webpush.ts';
import { settleSqlite } from './sqlite.ts';
import { createStreams, type Streams } from './streams.ts';

const MINUTE = 60 * 1000;
/** A home that nobody uses for so long is closed, until somebody comes or a reminder of it is due. */
const IDLE_MS = 10 * MINUTE;
const WAKE_AT_ONCE = 50;
const KEEP_OPERATIONS_MS = 30 * 24 * 60 * MINUTE;

/** What the whole program shares. */
export type Shared = {
  central: Central;
  homes: Homes;
  clock: Clock;
  limiter: Limiter;
  ai: AiService;
  billing: Billing;
  /** The public one of the VAPID keys. */
  pushKey: string;
  publicUrl: string;
  /** Where the app and the programs with a key find the server; the same as publicUrl unless it has an address of its own. */
  apiUrl: string;
  https: boolean;
  /** Where our own app comes from; it signs in with a token instead of a cookie. */
  appOrigins: readonly string[];
};

/** What the routes work with: one home, and what the whole program shares. */
export type AppContext = Shared & {
  homeId: number;
  db: Db;
  streams: Streams;
  notifier: Notifier;
  /** Keeps the home open while something lasts, such as a program that listens. Call the answer when it is over. */
  pin(): () => void;
};

type Open = { context: AppContext; usedAt: number; pins: number };

export type Homes = ReturnType<typeof createHomes>;

type Options = {
  dataDir: string;
  shared: Omit<Shared, 'homes'>;
  senders: Senders;
  timing: Timing;
  log: FastifyBaseLogger;
};

export const describeHome = ({ homeId, db }: AppContext): Home => ({ id: homeId, ...db.getHome()! });

export const centralFile = (dataDir: string) => join(dataDir, 'central.db');
export const homeFile = (dataDir: string, id: number) => join(dataDir, 'homes', `${id}.db`);
/** The only database of a server from before the accounts. */
export const legacyFile = (dataDir: string) => join(dataDir, 'sabad.db');

/** Opens and closes the databases of the homes. Each home has one of its own, so nothing of one can show up in another. */
export function createHomes({ dataDir, shared, senders, timing, log }: Options) {
  const { central, clock } = shared;
  const open = new Map<number, Open>();

  function start(homeId: number): AppContext {
    const db = openDb(homeFile(dataDir, homeId));
    const entry: Open = {
      usedAt: clock.now(),
      pins: 0,
      context: {
        ...shared,
        homes,
        homeId,
        db,
        streams: createStreams(db, clock),
        notifier: createNotifier({ db, senders, timing, log: log.child({ home: homeId }) }),
        pin() {
          entry.pins += 1;
          return () => void (entry.pins -= 1);
        },
      },
    };
    db.deleteOperationsBefore(clock.now() - KEEP_OPERATIONS_MS);
    open.set(homeId, entry);
    return entry.context;
  }

  function stop(homeId: number) {
    const entry = open.get(homeId);
    if (!entry) return;
    open.delete(homeId);
    entry.context.streams.closeAll();
    entry.context.db.close();
  }

  function deleteFiles(homeId: number) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(homeFile(dataDir, homeId) + suffix, { force: true });
  }

  /** Closes a home that has nothing to do for now, and writes down when it has. */
  function rest({ context, usedAt, pins }: Open, now: number) {
    if (now - usedAt < IDLE_MS || pins > 0 || context.streams.count() > 0 || !context.notifier.isIdle()) return;
    const next = context.notifier.getNextWork();
    if (next !== null && next <= now) return;
    stop(context.homeId);
    central.setWakeAt(context.homeId, next);
  }

  const homes = {
    /** Undefined when there is no such home (any more). */
    get(homeId: number): AppContext | undefined {
      const entry = open.get(homeId);
      if (entry) {
        entry.usedAt = clock.now();
        return entry.context;
      }
      if (!central.findHome(homeId)) return undefined;
      // Until it is closed in good order it counts as one that may have something to do.
      central.markOpen(homeId);
      return start(homeId);
    },

    /** Makes a home, and fills it. Whatever goes wrong, nothing of it stays. Not inside a transaction of central. */
    create<T>(name: string, fill: (home: AppContext) => T): T {
      let made: number | undefined;
      try {
        return central.tx(() => {
          const homeId = central.createHome(name, clock.now());
          made = homeId;
          // Left behind by a server that stopped in the middle of this.
          deleteFiles(homeId);
          central.markOpen(homeId);
          const home = start(homeId);
          return home.db.tx(() => {
            home.db.createHome(name, clock.now());
            const result = fill(home);
            home.db.bumpRev();
            return result;
          });
        });
      } catch (error) {
        if (made !== undefined) {
          stop(made);
          deleteFiles(made);
        }
        throw error;
      }
    },

    /** Deletes a home with everything in it. */
    remove(homeId: number) {
      central.tx(() => central.deleteHome(homeId, clock.now()));
      stop(homeId);
      deleteFiles(homeId);
    },

    /** Sends what is due in every home, and closes those that rest. Resolves when these attempts are over. */
    async tick(now: number): Promise<void> {
      for (const homeId of central.getHomesToWake(now, WAKE_AT_ONCE)) {
        try {
          homes.get(homeId);
        } catch (error) {
          log.error(error, `home ${homeId} does not open`);
          central.setWakeAt(homeId, now + 60 * MINUTE);
        }
      }
      await Promise.all(
        [...open.values()].map(async (entry) => {
          const { notifier, homeId } = entry.context;
          try {
            const next = notifier.getNextWork();
            if (next !== null && next <= now) await notifier.tick(now);
            if (open.get(homeId) === entry) rest(entry, now);
          } catch (error) {
            // The next tick tries again; the other homes go on.
            log.error(error, `home ${homeId}`);
          }
        }),
      );
    },

    deleteOldOperations(now: number) {
      for (const { context } of open.values()) context.db.deleteOperationsBefore(now - KEEP_OPERATIONS_MS);
    },

    closeStreams() {
      for (const { context } of open.values()) context.streams.closeAll();
    },

    async closeAll() {
      await Promise.all([...open.values()].map(({ context }) => context.notifier.idle()));
      for (const { context } of [...open.values()]) {
        const next = context.notifier.getNextWork();
        stop(context.homeId);
        central.setWakeAt(context.homeId, next);
      }
    },
    countOpen: () => open.size,
  };

  central.wakeUnclosed();
  return homes;
}

/** The home of a server from before the accounts becomes the first one; its members stay signed in. */
export function adoptLegacyHome(dataDir: string, central: Central, now: number) {
  if (central.countHomes() > 0) return;
  const file = homeFile(dataDir, 1);
  const old = legacyFile(dataDir);
  if (existsSync(old)) {
    // This also makes the folder.
    const status = settleSqlite(old);
    if (status !== 'settled') throw new Error(`پایگاه داده‌ی قبلی باز نشد (${status === 'in use' ? 'برنامه‌ی دیگری با آن کار می‌کند' : 'خراب است'}): ${old}`);
    central.makeHomesFolder(join(dataDir, 'homes'));
    renameSync(old, file);
  }
  if (!existsSync(file)) return;
  const db = openDb(file);
  try {
    const home = db.getHome();
    // A server that was started once and never set up.
    if (!home) return;
    central.tx(() => {
      central.adoptHome(1, home.name, now);
      const keys = db.getSetting(KEYS_SETTING);
      if (keys && !central.getSetting(KEYS_SETTING)) central.addSetting(KEYS_SETTING, keys);
      for (const { codeHash, expiresAt } of db.getOpenCodes(now)) central.addCode(codeHash, 1, expiresAt, now);
    });
  } finally {
    db.close();
  }
}
