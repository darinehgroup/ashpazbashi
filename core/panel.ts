// Shapes of the JSON between the server and the panel of the owner, under /api/panel.
import type { DeviceKind, PlanId, PlanOffer } from './api.ts';

/** GET /api/panel/session. ready is false until the owner has chosen a password. */
export type PanelSession = { ready: boolean; signedIn: boolean };

type Count = { day: number; week: number; month: number };

/** GET /api/panel/report?days=30 */
export type Report = {
  accounts: number;
  homes: number;
  members: number;
  installs: { android: number; pwa: number };
  devices: { all: number; web: number };
  /** Devices, and homes that have changed something, in the last 1, 7 and 30 days. */
  active: Count;
  activeHomes: Count;
  paying: number;
  plans: { plan: PlanId; n: number }[];
  versions: { kind: DeviceKind; version: string; n: number }[];
  days: { names: string[]; signups: number[]; installs: number[]; devices: number[]; changes: number[]; ai: number[] };
  ai: {
    today: number;
    dailyCap: number;
    month: number;
    failed: number;
    tokensIn: number;
    tokensOut: number;
    /** An estimate in dollars, from the prices in the settings. */
    cost: number;
    averageMs: number;
    kinds: { kind: string; n: number; failed: number; tokensIn: number; tokensOut: number }[];
    failures: { failure: string; n: number }[];
    homes: { homeId: number; name: string; n: number }[];
  };
  server: { startedAt: number; openHomes: number; diskBytes: number; lastBackupAt: number | null };
};

/** GET /api/panel/accounts?q=&page= */
export type PanelAccounts = {
  accounts: {
    id: number;
    phone: string;
    name: string;
    createdAt: number;
    seenAt: number;
    blockedAt: number | null;
    homes: number;
    devices: number;
  }[];
  hasMore: boolean;
};

/** GET /api/panel/homes?q=&page= */
export type PanelHomes = {
  homes: {
    id: number;
    name: string;
    plan: PlanId;
    planUntil: number | null;
    planSource: 'bazaar' | 'gift';
    createdAt: number;
    members: number;
    phones: string[];
    /** In the last 30 days. */
    changes: number;
    ai: number;
  }[];
  hasMore: boolean;
};

/** GET /api/panel/purchases */
export type PanelPurchases = {
  purchases: { product: string; homeId: number; home: string; phone: string | null; createdAt: number; validUntil: number; renews: boolean }[];
};

/** GET /api/panel/log */
export type PanelLog = { log: { at: number; text: string }[] };

/** GET /api/panel/settings. A secret never comes back, only whether there is one and how it ends. */
export type PanelSettings = {
  ai: {
    baseUrl: string;
    model: string;
    visionModel: string;
    priceIn: number;
    priceOut: number;
    dailyCap: number;
    keyEnd: string | null;
  };
  offers: PlanOffer[];
  bazaar: { packageName: string; secretEnd: string | null };
  signupOpen: boolean;
};

/** PATCH /api/panel/settings: any part of it. A key or a secret that is left out stays; null takes it away. */
export type PanelChanges = {
  ai?: { baseUrl?: string; model?: string; visionModel?: string; priceIn?: number; priceOut?: number; dailyCap?: number; apiKey?: string | null } | undefined;
  offers?: { id: PlanId; title: string; aiDaily: number; productId: string | null; price: string }[] | undefined;
  bazaar?: { packageName?: string; apiSecret?: string | null } | undefined;
  signupOpen?: boolean | undefined;
};

/** POST /api/panel/check with {what: 'ai' | 'bazaar'} */
export type PanelCheck = { ok: true } | { ok: false; message: string };
