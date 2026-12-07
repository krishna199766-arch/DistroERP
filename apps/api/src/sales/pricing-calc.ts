/**
 * Pricing maths shared by the API (to check and record a bill) and the web screens (to fill them in live).
 * Pure functions, no database: the caller passes only the rules valid for the customer and the date.
 */

/** One step of a slab scheme: from minQty units, freeQty free (per multiple of minQty) or discPct off. */
export interface SchemeSlab { minQty: number | string; freeQty?: number | string; discPct?: number | string }

export interface SchemeRule {
  id: number;
  code: string;
  name: string;
  type: 'FREE_QTY' | 'DISCOUNT' | string;
  buyQty: number | string;
  freeQty: number | string;
  minQty: number | string;
  discPct: number | string;
  productId: number | null;
  categoryId: number | null;
  manufacturerId: number | null;
  /** When present, replaces buyQty/freeQty/minQty/discPct: the highest slab reached applies. */
  slabs?: SchemeSlab[] | null;
}

export interface PricedProduct { id: number; categoryId: number | null; manufacturerId: number | null }

/** Everything that sets a customer's prices on a date. */
export interface PricingRules {
  special: { productId: number; rate: number; discPct: number; remarks?: string | null }[];
  schemes: SchemeRule[];
  /** The customer's price level (retail / wholesale / stockist …) and its price list. */
  level?: { id: number; code: string; name: string; discPct: number; rates: { productId: number; rate: number }[] } | null;
}

export interface SchemeBenefit {
  scheme: SchemeRule;
  /** Free units the scheme gives for this quantity. */
  free: number;
  /** Discount % the scheme gives for this quantity. */
  discPct: number;
  /** Value to the customer at the line's rate, used to pick the best scheme. */
  value: number;
}

const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** Does the scheme cover this product? A scheme with no product, category or manufacturer covers everything. */
export function schemeCovers(s: SchemeRule, p: PricedProduct) {
  if (s.productId) return s.productId === p.id;
  if (s.categoryId) return s.categoryId === p.categoryId;
  if (s.manufacturerId) return s.manufacturerId === p.manufacturerId;
  return true;
}

/** How specific the scheme is: product beats category beats manufacturer beats all (breaks ties). */
const specificity = (s: SchemeRule) => (s.productId ? 3 : s.categoryId ? 2 : s.manufacturerId ? 1 : 0);

/** The scheme's steps, lowest first: its slabs, or one step made of its single values. */
export function schemeSteps(s: SchemeRule): { minQty: number; freeQty: number; discPct: number }[] {
  if (Array.isArray(s.slabs) && s.slabs.length) {
    return s.slabs.map((x) => ({ minQty: num(x.minQty), freeQty: num(x.freeQty), discPct: num(x.discPct) })).sort((a, b) => a.minQty - b.minQty);
  }
  return s.type === 'FREE_QTY'
    ? [{ minQty: num(s.buyQty), freeQty: num(s.freeQty), discPct: 0 }]
    : [{ minQty: num(s.minQty), freeQty: 0, discPct: num(s.discPct) }];
}

/** What a scheme gives on a line of `qty` units at `rate`; null when the quantity does not reach it. */
export function schemeBenefit(s: SchemeRule, qty: number, rate: number): SchemeBenefit | null {
  const reached = schemeSteps(s).filter((x) => qty >= x.minQty && (s.type === 'FREE_QTY' ? x.minQty > 0 && x.freeQty > 0 : x.discPct > 0));
  const step = reached[reached.length - 1];
  if (!step) return null;
  if (s.type === 'FREE_QTY') {
    // Free per multiple of the highest slab reached: 10+1, 25+3 on 60 units → 2 × 3 = 6 free.
    const units = Math.floor(qty / step.minQty + 1e-9) * step.freeQty;
    return { scheme: s, free: units, discPct: 0, value: units * rate };
  }
  if (s.type === 'DISCOUNT') return { scheme: s, free: 0, discPct: step.discPct, value: (qty * rate * step.discPct) / 100 };
  return null;
}

/** The scheme worth most to the customer for this product, quantity and rate (more specific wins a tie). */
export function bestScheme(schemes: SchemeRule[], p: PricedProduct, qty: number, rate: number): SchemeBenefit | null {
  let best: SchemeBenefit | null = null;
  for (const s of schemes) {
    if (!schemeCovers(s, p)) continue;
    const b = schemeBenefit(s, qty, rate);
    if (!b) continue;
    if (!best || b.value > best.value + 1e-9 || (Math.abs(b.value - best.value) <= 1e-9 && specificity(s) > specificity(best.scheme))) best = b;
  }
  return best;
}

/** "Buy 10 get 1 free" / "10+1, 25+3" / "5% off from 24 units" / "5% from 10, 8% from 50". */
export function schemeText(s: SchemeRule) {
  const q = (v: unknown) => String(num(v));
  if (Array.isArray(s.slabs) && s.slabs.length > 1) {
    const st = schemeSteps(s);
    return s.type === 'FREE_QTY' ? st.map((x) => `${q(x.minQty)}+${q(x.freeQty)}`).join(', ') : st.map((x) => `${q(x.discPct)}% from ${q(x.minQty)}`).join(', ');
  }
  const [one] = schemeSteps(s);
  if (s.type === 'FREE_QTY') return `Buy ${q(one?.minQty)} get ${q(one?.freeQty)} free`;
  return `${q(one?.discPct)}% off${num(one?.minQty) > 0 ? ` from ${q(one?.minQty)} units` : ''}`;
}

export type RateSource = 'SPECIAL' | 'PRICE_LEVEL' | 'STANDARD';

/**
 * The customer's normal rate for a product: their special rate, else their price level's list rate
 * (or the standard rate less the level's %), else the standard rate of the batch/product.
 */
export function normalRate(r: PricingRules, productId: number, standardRate: number): { rate: number; source: RateSource; label: string | null } {
  const special = r.special.find((s) => s.productId === productId);
  if (special && special.rate > 0) return { rate: special.rate, source: 'SPECIAL', label: `Special rate ${special.rate.toFixed(2)}` };
  if (r.level) {
    const listed = r.level.rates.find((x) => x.productId === productId);
    if (listed && listed.rate > 0) return { rate: listed.rate, source: 'PRICE_LEVEL', label: `${r.level.name} price` };
    if (r.level.discPct > 0 && standardRate > 0) return { rate: r2(standardRate * (1 - r.level.discPct / 100)), source: 'PRICE_LEVEL', label: `${r.level.name} (−${r.level.discPct}%)` };
  }
  return { rate: standardRate, source: 'STANDARD', label: null };
}
