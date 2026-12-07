/** Fetch wrapper for the customer portal: its own sign-in token, kept apart from the staff one. */
import { ApiError } from '../api';

const KEY = 'distro.shop.token';

export const shopToken = {
  get: () => localStorage.getItem(KEY),
  set: (t: string) => localStorage.setItem(KEY, t),
  clear: () => localStorage.removeItem(KEY),
};

let onSignedOut: () => void = () => {};
export const setShopSignedOut = (fn: () => void) => (onSignedOut = fn);

export async function shopApi<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = shopToken.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if ((res.status === 401 || res.status === 403) && token) {
    shopToken.clear();
    onSignedOut();
  }
  if (!res.ok) {
    const msg = data?.message;
    throw new ApiError(Array.isArray(msg) ? msg.join('\n') : msg || `Request failed (${res.status})`, res.status, data?.code, data);
  }
  return data as T;
}

export interface ShopMe {
  account: { loginId: string; mustChangePassword: boolean };
  customer: { name: string; code: string; city: string | null; gstin: string | null; creditLimit: number; creditDays: number };
  company: { name: string; city: string | null; phone: string | null; email: string | null };
  position: { outstanding: number; overdueAmount: number; overdueBills: number; unpaidBills: number; creditLimit: number; onAccount: number; openOrders: number };
  welcome: string;
  minOrderValue: number;
}

export interface CatalogueItem {
  id: number; code: string; name: string; uom: string; category: string | null; brand: string | null;
  mrp: number; rate: number; yourPrice: boolean; discPct: number; gstPct: number; sellMultiples: number; unitsPerCase: number;
  offers: { name: string; text: string; validTo: string | null }[];
  stock: 'IN' | 'LOW' | 'OUT'; stockQty: number | null;
  usual: { times: number; avg: number } | null;
}

export interface PricedCart {
  lines: { productId: number; name: string; uom: string; qty: number; freeQty: number; rate: number; discPct: number; amount: number; gstPct: number; gst: number; offer: string | null }[];
  value: number; gst: number; total: number; errors: string[]; warnings: string[];
}

export interface Delivery { status: 'PACKING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'NOT_DELIVERED'; tripNo: string; date: string | null; receivedBy: string | null; reason: string | null }

export const ORDER_STATUS: Record<string, string> = {
  PLACED: 'Placed, waiting to be confirmed', CONFIRMED: 'Confirmed', PART_SUPPLIED: 'Part supplied', SUPPLIED: 'Supplied',
  CLOSED: 'Closed', CANCELLED: 'Cancelled',
};
export const DELIVERY_STATUS: Record<string, string> = {
  PACKING: 'Being packed', OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', NOT_DELIVERED: 'Delivery missed',
};
