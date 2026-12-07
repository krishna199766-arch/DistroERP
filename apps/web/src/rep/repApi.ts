/**
 * Sales rep app (module 33): its own sign-in token, the day's data kept on the phone, and the queue of actions
 * (orders, no-order reasons, collections, day start / end) that waits on the phone until the server takes it.
 */
import { ApiError } from '../api';

const TOKEN = 'distro.rep.token';
const TODAY = 'distro.rep.today';
const OUTBOX = 'distro.rep.outbox';
const DONE = 'distro.rep.done';

export const repToken = {
  get: () => localStorage.getItem(TOKEN),
  set: (t: string) => localStorage.setItem(TOKEN, t),
  clear: () => localStorage.removeItem(TOKEN),
};

let onSignedOut: () => void = () => {};
export const setRepSignedOut = (fn: () => void) => (onSignedOut = fn);

/** Thrown when the server cannot be reached at all (as opposed to the server refusing). */
export class OfflineError extends Error {}

export async function repApi<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = repToken.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  } catch {
    throw new OfflineError('No network: working offline.');
  }
  const text = await res.text();
  let data: { message?: string | string[]; code?: string } | null = null;
  try { data = text ? JSON.parse(text) : null; } catch { if (!res.ok) throw new OfflineError('The server is not answering: working offline.'); }
  if ((res.status === 401 || res.status === 403) && token) {
    repToken.clear();
    onSignedOut();
  }
  if (res.status >= 502 && res.status <= 504) throw new OfflineError('The server is not answering: working offline.');
  if (!res.ok) {
    const msg = data?.message;
    throw new ApiError(Array.isArray(msg) ? msg.join('\n') : msg || `Request failed (${res.status})`, res.status, data?.code, data);
  }
  return data as T;
}

export interface RepMe {
  account: { loginId: string; mustChangePassword: boolean };
  rep: { code: string; name: string; mobile: string | null };
  company: { name: string; city: string | null; phone: string | null };
}

export interface RepCustomer {
  id: number; code: string; name: string; city: string | null; address: string; mobile: string | null; area: string | null; onBeatToday: boolean;
  lat: number | null; lng: number | null; outstanding: number; overdue: number; overdueBills: number; creditLimit: number;
  bills: { billNo: string; billDate: string; balance: number; daysOverdue: number }[];
  lastOrder: string | null; calls: string[]; allowBilling: boolean;
}
export interface RepProduct { id: number; code: string; name: string; uom: string; category: string | null; mrp: number; rate: number; gstPct: number; sellMultiples: number; unitsPerCase: number; stock: number }
export interface Targets {
  month: string; target: number; billed: number; achievementPct: number | null; expectedByToday: number | null;
  orders: number; ordersValue: number; collected: number; callsToday: number; productiveToday: number;
}
export interface Today {
  date: string; weekday: string; fetchedAt: string; beats: string[]; plan: { weekday: number; area: string }[];
  day: { startAt: string; endAt: string | null } | null;
  customers: RepCustomer[]; products: RepProduct[];
  prices: Record<string, { productId: number; rate: number; offers: string[] }[]>;
  targets: Targets; reasons: string[]; gpsRequired: boolean;
}

export type ActionKind = 'ORDER' | 'NO_ORDER' | 'COLLECTION' | 'DAY_START' | 'DAY_END';
export interface RepAction {
  clientId: string; kind: ActionKind; date: string; at: string; lat: number | null; lng: number | null; accuracy: number | null;
  partyId?: number; lines?: { productId: number; qty: number }[]; remarks?: string; deliveryDate?: string | null; reason?: string;
  mode?: string; amount?: number; chequeNo?: string; chequeDate?: string; bankName?: string; reference?: string;
  /** For the phone's own lists only. */
  label: string;
}
export interface DoneAction { clientId: string; label: string; ok: boolean; docNo?: string; message?: string; warnings?: string[]; at: string; failed?: boolean }

const read = <T,>(k: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(k) ?? '') as T; } catch { return fallback; }
};
export const store = {
  today: () => read<Today | null>(TODAY, null),
  setToday: (t: Today) => localStorage.setItem(TODAY, JSON.stringify(t)),
  outbox: () => read<RepAction[]>(OUTBOX, []),
  setOutbox: (a: RepAction[]) => localStorage.setItem(OUTBOX, JSON.stringify(a)),
  done: () => read<DoneAction[]>(DONE, []),
  setDone: (a: DoneAction[]) => localStorage.setItem(DONE, JSON.stringify(a.slice(0, 60))),
  clearAll: () => [TODAY, OUTBOX, DONE].forEach((k) => localStorage.removeItem(k)),
};

export const newId = () => {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const rnd = c?.getRandomValues ? Array.from(c.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('') : Math.random().toString(36).slice(2, 14);
  return `${Date.now().toString(36)}-${rnd}`;
};

/** The phone's position, or null (no GPS, refused, or no answer in 10 s). */
export function position(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

export const OUTCOME: Record<string, string> = { ORDER: 'Order', NO_ORDER: 'No order', COLLECTION: 'Collected' };
