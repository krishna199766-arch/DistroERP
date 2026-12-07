/**
 * Purchase bill calculation. Pure functions with no imports, so the web app uses the very same
 * code for its live totals (via a Vite alias) and the API uses it as the authoritative result.
 *
 * Order of calculation per line:
 *   gross      = qty × rate                    (free qty is not charged)
 *   item disc  = gross × disc%
 *   cash disc  = (gross − item disc) × bill cash-disc%
 *   taxable    = gross − item disc − cash disc
 *   GST        = taxable × gst%   → CGST + SGST (same state) or IGST (other state)
 *   cess       = taxable × cess%
 *   line total = taxable + GST + cess
 * Bill:  net = Σ line totals + freight + other charges, rounded to the nearest rupee.
 * Landed cost per unit (for margins/stock value) = (taxable + share of freight & other) ÷ (qty + free),
 * excluding GST because a registered buyer takes it as input credit.
 */

export interface CalcLineInput {
  qty: number;
  freeQty: number;
  rate: number;
  discPct: number;
  gstPct: number;
  cessPct: number;
}

export interface CalcInput {
  lines: CalcLineInput[];
  cashDiscPct: number;
  isInterState: boolean;
  freightAmount: number;
  otherCharges: number;
  /** Round the bill to this amount (1 = nearest rupee, 0.01 = no rounding). Default 1. */
  roundTo?: number;
}

export interface CalcLine {
  grossAmount: number;
  discAmount: number;
  cashDiscAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  lineTotal: number;
  costRate: number;
}

export interface CalcResult {
  lines: CalcLine[];
  grossAmount: number;
  itemDiscAmount: number;
  cashDiscAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  freightAmount: number;
  otherCharges: number;
  roundOff: number;
  netAmount: number;
  /** Tax summary per GST rate, for the footer and GST registers. */
  taxSummary: { gstPct: number; taxable: number; tax: number; cess: number }[];
}

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const num = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
};

export function calculatePurchase(input: CalcInput): CalcResult {
  const cashPct = num(input.cashDiscPct);
  const freight = r2(num(input.freightAmount));
  const other = r2(num(input.otherCharges));

  const lines: CalcLine[] = input.lines.map((l) => {
    const qty = num(l.qty);
    const gross = r2(qty * num(l.rate));
    const disc = r2((gross * num(l.discPct)) / 100);
    const cashDisc = r2(((gross - disc) * cashPct) / 100);
    const taxable = r2(gross - disc - cashDisc);
    const gst = num(l.gstPct);
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    if (input.isInterState) igst = r2((taxable * gst) / 100);
    else {
      cgst = r2((taxable * gst) / 200);
      sgst = r2((taxable * gst) / 200);
    }
    const cess = r2((taxable * num(l.cessPct)) / 100);
    return {
      grossAmount: gross,
      discAmount: disc,
      cashDiscAmount: cashDisc,
      taxableAmount: taxable,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
      cessAmount: cess,
      lineTotal: r2(taxable + cgst + sgst + igst + cess),
      costRate: 0, // filled below once the freight share is known
    };
  });

  const sum = (k: keyof CalcLine) => r2(lines.reduce((s, l) => s + l[k], 0));
  const taxable = sum('taxableAmount');

  // Spread freight and other charges over lines by taxable value for landed cost.
  const extra = freight + other;
  lines.forEach((l, i) => {
    const units = num(input.lines[i].qty) + num(input.lines[i].freeQty);
    const share = taxable > 0 ? (extra * l.taxableAmount) / taxable : 0;
    l.costRate = units > 0 ? r4((l.taxableAmount + share) / units) : 0;
  });

  const beforeRound = r2(sum('lineTotal') + freight + other);
  const step = num(input.roundTo) > 0 ? num(input.roundTo) : 1;
  const net = r2(Math.round(r2(beforeRound / step)) * step);

  const byRate = new Map<number, { gstPct: number; taxable: number; tax: number; cess: number }>();
  lines.forEach((l, i) => {
    const pct = num(input.lines[i].gstPct);
    const t = byRate.get(pct) ?? { gstPct: pct, taxable: 0, tax: 0, cess: 0 };
    t.taxable = r2(t.taxable + l.taxableAmount);
    t.tax = r2(t.tax + l.cgstAmount + l.sgstAmount + l.igstAmount);
    t.cess = r2(t.cess + l.cessAmount);
    byRate.set(pct, t);
  });

  return {
    lines,
    grossAmount: sum('grossAmount'),
    itemDiscAmount: sum('discAmount'),
    cashDiscAmount: sum('cashDiscAmount'),
    taxableAmount: taxable,
    cgstAmount: sum('cgstAmount'),
    sgstAmount: sum('sgstAmount'),
    igstAmount: sum('igstAmount'),
    cessAmount: sum('cessAmount'),
    freightAmount: freight,
    otherCharges: other,
    roundOff: r2(net - beforeRound),
    netAmount: net,
    taxSummary: [...byRate.values()].sort((a, b) => a.gstPct - b.gstPct),
  };
}

/** Sales bills use exactly the same arithmetic (landed cost is simply unused). */
export const calculateBill = calculatePurchase;

/** Indian-system amount in words, e.g. 1,23,456.50 → "One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees and Fifty Paise Only". */
export function amountInWords(amount: number, major = 'Rupees', minor = 'Paise'): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`);
  const three = (n: number) => `${n >= 100 ? ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : ''}${n % 100 ? two(n % 100) : ''}`;
  const words = (n: number): string => {
    if (n === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;
    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (rest) parts.push(three(rest));
    return parts.join(' ');
  };
  const total = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  return `${words(rupees)} ${major}${paise ? ` and ${two(paise)} ${minor}` : ''} Only`;
}

/** Same state → CGST+SGST; different state → IGST. Unknown state is treated as same state. */
export function isInterState(companyState?: string | null, partyState?: string | null): boolean {
  return !!companyState && !!partyState && companyState !== partyState;
}
