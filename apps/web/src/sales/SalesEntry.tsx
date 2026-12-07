import { useApprovalWait } from '../approvals/useApprovalWait';
import ShareButton from '../io/ShareButton';
import { KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { calculateBill, isInterState } from '@calc/purchase';
import { bestScheme, normalRate, PricingRules, schemeCovers, schemeText } from '@calc/pricing';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import BatchPopup, { BatchRow } from './BatchPopup';

interface Product {
  id: number; code: string; name: string; hsnCode: string | null; uom: string; mrp: string; saleRate: string; costRate: string;
  allowDiscount: boolean; maxDiscountPct: string; minMarginPct: string; sellMultiples: number; stock: number;
  categoryId: number | null; manufacturerId: number | null;
  taxCode: { id: number; name: string; igst: string; cess: string } | null;
}
interface Customer {
  id: number; code: string; name: string; city: string | null; mobile: string | null; stateCode: string | null; gstin: string | null;
  billType: string; creditLimit: string; creditDays: number; repId: number | null; cashDiscPct: string; allowBilling: boolean;
}
interface CreditInfo {
  outstanding: number; creditLimit: number; creditDays: number; maxDueBills: number; unpaidBills: number; overdueBills: number; overdueAmount: number;
  oldestOverdue: { docNo: string; dueDate: string } | null;
  /** Money received from this customer not yet matched to any bill. */
  onAccount: number;
}
interface LastRate { qty: string; freeQty: string; rate: string; discPct: string; batchNo: string; sale: { docNo: string; docDate: string; customerName: string } }

interface Line {
  key: number; productId: number | null; batchId: number | null; batchNo: string; expiryDate: string | null; mrp: string; costRate: string;
  batchQty: number; qty: string; freeQty: string; rate: string; discPct: string;
  /** Normal rate of the batch/product, used when no special rate applies. */
  baseRate: string;
  /** Filled in by pricing (special rate / scheme) and not yet changed by hand: pricing may update them. */
  auto: { rate: boolean; free: boolean; disc: boolean };
  /** Scheme recorded on a saved bill (shown when viewing). */
  savedScheme?: string | null;
  /** Sales order line this line delivers, and that order's number. */
  orderLineId?: number | null;
  orderNo?: string | null;
  /** Delivery challan line this line invoices (goods already left with the challan), and its number. */
  dcLineId?: number | null;
  dcNo?: string | null;
}
interface Godown { id: number; code: string; name: string; isSaleable: boolean; isActive: boolean; isDefault: boolean }

let keySeq = 1;
const NO_AUTO = { rate: false, free: false, disc: false };
const blank = (): Line => ({ key: keySeq++, productId: null, batchId: null, batchNo: '', expiryDate: null, mrp: '', costRate: '', batchQty: 0, qty: '', freeQty: '', rate: '', discPct: '', baseRate: '', auto: NO_AUTO });
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
// Editable cells per row, in Enter order
const CELLS = ['product', 'qty', 'freeQty', 'rate', 'discPct'] as const;
const CELL_LABEL = ['Product', 'Qty', 'Free qty', 'Rate', 'Discount %'];

/**
 * Sales bill. Keyboard: type product → Enter → pick batch → qty → free → rate → disc → next row.
 * F2 save · F4 modify · F8 remove row · F9 print · Esc back.
 */
export default function SalesEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor('inventory.sale');

  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [docDate, setDocDate] = useState(() => clamp(todayIso(), session!.year));
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [billType, setBillType] = useState('CREDIT');
  const [cashDiscPct, setCashDiscPct] = useState('');
  const [freight, setFreight] = useState('');
  const [other, setOther] = useState('');
  const [remarks, setRemarks] = useState('');
  const [godownId, setGodownId] = useState<number | null>(null);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [saved, setSaved] = useState<{ id: number; docNo: string; status: string; printCount: number } | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [credit, setCredit] = useState<CreditInfo | null>(null);
  const [activeRow, setActiveRow] = useState(0);
  const [history, setHistory] = useState<Record<string, LastRate[]>>({});
  const [popup, setPopup] = useState<{ row: number; product: Product; batches: BatchRow[] } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');
  const gridRef = useRef<HTMLTableElement>(null);
  const customerRef = useRef<HTMLDivElement>(null);
  const picked = useRef<Record<number, Product>>({});

  const showProfit = settings['sales.showProfit'] === 'true';
  const showOutstanding = settings['sales.showOutstanding'] !== 'false';
  const warnDays = n(settings['sales.warnNearExpiryDays'] ?? 90);
  const roundTo = n(settings['sales.roundOff'] ?? 1) || 1;

  useEffect(() => {
    api<Product[]>('/sales/products').then(setProducts).catch((e) => setError(e.message));
    api<Customer[]>('/sales/customers').then(setCustomers).catch((e) => setError(e.message));
    api<{ key: string; value: string }[]>('/settings').then((r) => setSettings(Object.fromEntries(r.map((s) => [s.key, s.value])))).catch(() => {});
    api<Godown[]>('/stock/godowns').then(setGodowns).catch(() => {});
  }, []);
  // Bills are made from saleable godowns; the picker shows only when there is more than one.
  const saleGodowns = godowns.filter((g) => g.isSaleable && (g.isActive || g.id === godownId));
  const defaultGodown = godowns.find((g) => g.isDefault);

  const state = () => JSON.stringify({ docDate, customerId, billType, cashDiscPct, freight, other, remarks, godownId, lines: lines.map(({ key, ...l }) => l) });

  const load = useCallback(async () => {
    if (isNew) return;
    const s = await api<any>(`/sales/${id}`);
    setDocDate(isoDay(s.docDate));
    setCustomerId(s.customerId);
    setBillType(s.billType);
    setCashDiscPct(nz(s.cashDiscPct));
    setFreight(nz(s.freightAmount));
    setOther(nz(s.otherCharges));
    setRemarks(s.remarks ?? '');
    setGodownId(s.godownId ?? null);
    setLines(
      s.lines.map((l: any) => ({
        key: keySeq++, productId: l.productId, batchId: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate, mrp: String(Number(l.mrp)),
        costRate: String(Number(l.costRate)), batchQty: 0, qty: String(Number(l.qty)), freeQty: nz(l.freeQty), rate: String(Number(l.rate)), discPct: nz(l.discPct),
        baseRate: String(Number(l.rate)), auto: NO_AUTO, orderLineId: l.orderLineId ?? null, orderNo: l.orderLine?.order.docNo ?? null,
        dcLineId: l.dcLineId ?? null, dcNo: l.dcLine?.challan.docNo ?? null,
        savedScheme: [l.scheme ? `${schemeText(l.scheme)} · ${l.scheme.name}` : null, l.rateSource === 'SPECIAL' ? 'Special rate' : null].filter(Boolean).join(' · ') || null,
      })),
    );
    setSaved({ id: s.id, docNo: s.docNo, status: s.status, printCount: s.printCount });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  // "Make bill" from a sales order: /sales/new?order=ID fills the customer and what is still pending.
  const fromOrder = isNew ? new URLSearchParams(location.search).get('order') : null;
  useEffect(() => {
    if (!fromOrder) return;
    api<{ docNo: string; customerId: number; lines: any[]; short: string[] }>(`/sales-orders/${fromOrder}/to-bill`)
      .then((t) => {
        setCustomerId(t.customerId);
        setLines([
          ...t.lines.map((l): Line => ({
            key: keySeq++, productId: l.productId, batchId: l.batchId, batchNo: l.batchNo ?? '', expiryDate: l.expiryDate, mrp: l.mrp ?? '', costRate: l.costRate ?? '',
            batchQty: l.batchQty, qty: String(l.qty), freeQty: l.freeQty ? String(l.freeQty) : '', rate: String(l.rate), discPct: l.discPct ? String(l.discPct) : '',
            baseRate: String(l.rate), auto: NO_AUTO, orderLineId: l.orderLineId, orderNo: t.docNo,
          })),
          blank(),
        ]);
        setNotice(`From order ${t.docNo}: ${t.lines.length} line${t.lines.length === 1 ? '' : 's'} filled in at the ordered rates.${t.short.length ? ` Not enough stock: ${t.short.join('; ')}. Pick a batch or remove those lines.` : ''}`);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromOrder]);

  // "Make bill" from delivery challans: /sales/new?dc=ID,ID fills the customer and what is still unbilled.
  const fromDc = isNew ? new URLSearchParams(location.search).get('dc') : null;
  useEffect(() => {
    if (!fromDc) return;
    api<{ customerId: number; godownId: number | null; challans: { id: number; docNo: string }[]; lines: any[] }>(`/delivery-challans/to-bill?ids=${fromDc}`)
      .then((t) => {
        setCustomerId(t.customerId);
        setLines([
          ...t.lines.map((l): Line => ({
            key: keySeq++, productId: l.productId, batchId: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate, mrp: l.mrp, costRate: l.costRate,
            batchQty: 0, qty: String(l.qty), freeQty: l.freeQty ? String(l.freeQty) : '', rate: String(l.rate), discPct: l.discPct ? String(l.discPct) : '',
            baseRate: String(l.rate), auto: NO_AUTO, orderLineId: l.orderLineId ?? null, dcLineId: l.dcLineId, dcNo: l.challanNo,
          })),
        ]);
        setNotice(`From challan${t.challans.length > 1 ? 's' : ''} ${t.challans.map((c) => c.docNo).join(', ')}: ${t.lines.length} line${t.lines.length === 1 ? '' : 's'} at the challan rates. The goods have already left the godown.`);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDc]);
  // Snapshot after load/new so "unsaved changes" only counts real edits
  useEffect(() => {
    if (!editing || !snapshot) setSnapshot(state());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, editing]);

  const customer = customers.find((c) => c.id === customerId);
  const interState = isInterState(session!.company.stateCode, customer?.stateCode);
  const productOf = (pid: number | null) => products.find((p) => p.id === pid);

  // Customer credit position
  useEffect(() => {
    if (!customerId) return setCredit(null);
    api<CreditInfo>(`/sales/customer-info?customerId=${customerId}${saved ? `&exclude=${saved.id}` : ''}`).then(setCredit).catch(() => setCredit(null));
  }, [customerId, saved]);

  // Special rates and schemes for this customer on the bill date.
  const [rules, setRules] = useState<PricingRules>({ special: [], schemes: [], level: null });
  useEffect(() => {
    if (!customerId || !docDate) return setRules({ special: [], schemes: [], level: null });
    api<PricingRules>(`/sales/pricing?customerId=${customerId}&date=${docDate}`).then(setRules).catch(() => setRules({ special: [], schemes: [], level: null }));
  }, [customerId, docDate]);

  /** Apply the special rate and the best scheme to the parts of a line that pricing still controls. */
  const reprice = (l: Line, r: PricingRules = rules): Line => {
    const p = productOf(l.productId) ?? (l.productId ? picked.current[l.key] : undefined);
    if (!p || !l.batchId) return l;
    const special = r.special.find((s) => s.productId === p.id);
    const out = { ...l };
    if (l.auto.rate) out.rate = String(normalRate(r, p.id, n(l.baseRate)).rate);
    const best = bestScheme(r.schemes, p, n(out.qty), n(out.rate));
    if (l.auto.free) out.freeQty = best?.free ? String(best.free) : '';
    if (l.auto.disc) {
      const d = Math.max(special?.discPct ?? 0, best?.discPct ?? 0);
      out.discPct = d ? String(d) : '';
    }
    return out;
  };
  // A different customer or date can change rates and schemes: re-price lines pricing still controls.
  useEffect(() => {
    if (readOnly) return;
    setLines((ls) => ls.map((l) => (l.auto.rate || l.auto.free || l.auto.disc ? reprice(l, rules) : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules]);

  /** What pricing did on a line, for the small note under the product. */
  const pricingNote = (l: Line) => {
    const order = l.orderNo ? `Order ${l.orderNo}` : null;
    const dc = l.dcNo ? `Challan ${l.dcNo}` : null;
    const rest = l.dcLineId ? null : pricingNoteRest(l);
    return [dc, order, rest].filter(Boolean).join(' · ') || null;
  };
  const pricingNoteRest = (l: Line) => {
    if (l.savedScheme !== undefined && !editing) return l.savedScheme;
    const p = productOf(l.productId);
    if (!p || !l.batchId) return null;
    const special = rules.special.find((s) => s.productId === p.id);
    const best = bestScheme(rules.schemes, p, n(l.qty), n(l.rate));
    const parts: string[] = [];
    if (special) parts.push(`Special${special.rate > 0 ? ` rate ${money(special.rate)}` : ''}${special.discPct ? ` −${special.discPct}%` : ''}`);
    else {
      // Price level rate, when that is what the line is charged
      const nr = normalRate(rules, p.id, n(l.baseRate));
      if (nr.source === 'PRICE_LEVEL' && Math.abs(nr.rate - n(l.rate)) < 0.005 && nr.label) parts.push(nr.label);
    }
    if (best) parts.push(`${schemeText(best.scheme)} · ${best.scheme.name}`);
    else {
      // Not reached yet: say what the customer would get.
      const near = rules.schemes.find((s) => schemeCovers(s, p));
      if (near) parts.push(`Offer: ${schemeText(near)} (not reached)`);
    }
    return parts.join(' · ') || null;
  };

  const calc = useMemo(
    () =>
      calculateBill({
        lines: lines.map((l) => {
          const p = productOf(l.productId);
          return { qty: n(l.qty), freeQty: n(l.freeQty), rate: n(l.rate), discPct: n(l.discPct), gstPct: n(p?.taxCode?.igst), cessPct: n(p?.taxCode?.cess) };
        }),
        cashDiscPct: n(cashDiscPct),
        isInterState: interState,
        freightAmount: n(freight),
        otherCharges: n(other),
        roundTo,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, cashDiscPct, freight, other, interState, products, roundTo],
  );
  const filled = lines.filter((l) => l.productId && l.batchId);
  const cost = filled.reduce((s, l) => s + n(l.costRate) * (n(l.qty) + n(l.freeQty)), 0);
  const profit = calc.taxableAmount - cost;
  const readOnly = !editing || saved?.status === 'CANCELLED';
  const dirty = editing && snapshot !== '' && state() !== snapshot;
  const afterBill = (credit?.outstanding ?? 0) + (billType === 'CREDIT' ? calc.netAmount : 0);
  const overLimit = !!credit && credit.creditLimit > 0 && billType === 'CREDIT' && afterBill > credit.creditLimit;

  // Rate history for the active product + customer
  const active = lines[activeRow];
  const histKey = active?.productId && customerId ? `${active.productId}-${customerId}` : '';
  useEffect(() => {
    if (!histKey || histKey in history) return;
    const [pid, cid] = histKey.split('-');
    api<LastRate[]>(`/sales/last-rate?productId=${pid}&customerId=${cid}`).then((r) => setHistory((h) => ({ ...h, [histKey]: r }))).catch(() => {});
  }, [histKey, history]);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // Focus a cell now if it is ready, otherwise right after the next render (new row / just-enabled cell).
  const [focusReq, setFocusReq] = useState<{ row: number; col: number; seq: number } | null>(null);
  const tryFocus = (row: number, col: number) => {
    const el = gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${row}-${col}"]`);
    if (!el || el.disabled) return false;
    el.focus();
    el.select?.();
    return true;
  };
  const focusCell = (row: number, col: number) => {
    if (!tryFocus(row, col)) setFocusReq({ row, col, seq: Date.now() });
  };
  useEffect(() => {
    if (focusReq && tryFocus(focusReq.row, focusReq.col)) setFocusReq(null);
  });

  const openBatches = async (row: number, p: Product) => {
    try {
      const batches = await api<BatchRow[]>(`/sales/batches?productId=${p.id}${godownId ? `&godownId=${godownId}` : ''}`);
      // Editing: the batch already on this line is also available to it
      if (batches.length === 1 && !lines[row].batchId) return pickBatch(row, p, batches[0]);
      setPopup({ row, product: p, batches });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pickBatch = (row: number, p: Product, b: BatchRow) => {
    setPopup(null);
    setLines((ls) => ls.map((l, j) => {
      if (j !== row) return l;
      const same = l.batchId === b.batchId && !!l.rate;
      const baseRate = String(Number(b.saleRate) || Number(p.saleRate) || '');
      // A newly picked batch is priced by the rules; re-picking the same batch keeps what was typed.
      return reprice({
        ...l,
        productId: p.id, batchId: b.batchId, batchNo: b.batchNo, expiryDate: b.expiryDate, mrp: b.mrp, costRate: b.costRate, batchQty: b.qty,
        baseRate, rate: same ? l.rate : baseRate, auto: same ? l.auto : { rate: true, free: true, disc: true },
      });
    }));
    // The qty cell is enabled by this update; focus it once it has rendered.
    setFocusReq({ row, col: 1, seq: Date.now() });
  };

  const next = (row: number, col: number) => {
    if (col < CELLS.length - 1) return focusCell(row, col + 1);
    if (row === lines.length - 1) {
      if (!lines[row].batchId) return;
      setLines((ls) => [...ls, blank()]);
    }
    focusCell(row + 1, 0);
  };
  const cellKey = (row: number, col: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      next(row, col);
    }
  };
  const removeRow = (i: number) => {
    setLines((ls) => (ls.length === 1 ? [blank()] : ls.filter((_, j) => j !== i)));
    setActiveRow((r) => Math.max(0, Math.min(r, lines.length - 2)));
  };

  const appr = useApprovalWait((id) => save(true, id));
  const save = async (acceptCreditWarning = false, approvalId: number | null = null) => {
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!customerId) return setError('Select a customer.');
    if (!filled.length) return setError('Add at least one item.');
    const body = {
      docDate, customerId, billType, cashDiscPct, freightAmount: freight, otherCharges: other, remarks, acceptCreditWarning, godownId,
      lines: filled.map((l) => ({ productId: l.productId, batchId: l.batchId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct, orderLineId: l.orderLineId ?? null, dcLineId: l.dcLineId ?? null })),
      approvalId,
    };
    setBusy(true);
    try {
      const res = saved ? await api<any>(`/sales/${saved.id}`, { method: 'PUT', json: body }) : await api<any>('/sales', { method: 'POST', json: body });
      const msg = `Invoice ${res.docNo} saved · ₹ ${money(res.netAmount)}${res.billType === 'CASH' ? ' (cash)' : ''}. Press F9 to print.`;
      setHistory({});
      appr.clear();
      if (!saved) navigate(`/sales/${res.id}`, { replace: true, state: { notice: msg } });
      else {
        await load();
        setNotice(msg);
      }
    } catch (e) {
      if (appr.handle(e)) return;
      if (e instanceof ApiError && e.code === 'CREDIT_WARNING') {
        setBusy(false);
        if (window.confirm(`Credit warning\n\n${e.message}\n\nSave this credit bill anyway?`)) return save(true);
        return;
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Settle this invoice from the customer's advance (oldest money first). */
  const applyAdvance = async () => {
    if (!saved || !customerId) return;
    setError('');
    setNotice('');
    try {
      const r = await api<{ total: number; applied: { voucherNo: string }[] }>('/advances/apply', {
        method: 'POST', json: { kind: 'CUSTOMER', partyId: customerId, billType: 'SALE', billId: saved.id },
      });
      setNotice(r.total ? `₹ ${money(r.total)} of advance applied to ${saved.docNo} (${[...new Set(r.applied.map((a) => a.voucherNo))].join(', ')}).` : `${saved.docNo} has nothing left to pay.`);
      setSaved({ ...saved }); // refresh the customer's balance box
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const cancelBill = async () => {
    if (!saved || saved.status === 'CANCELLED') return;
    if (!window.confirm(`Cancel invoice ${saved.docNo}? Its stock comes back and it no longer counts in sales. This cannot be undone.`)) return;
    try {
      await api(`/sales/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`Invoice ${saved.docNo} cancelled; stock returned.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const print = () => saved && navigate(`/sales/${saved.id}/print`);
  const back = () => {
    if (dirty && !window.confirm('Leave without saving this bill?')) return;
    navigate('/sales');
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (popup) return;
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && saved.status !== 'CANCELLED') { e.preventDefault(); setEditing(true); }
      else if (e.key === 'F8' && !readOnly) { e.preventDefault(); removeRow(activeRow); }
      else if (e.key === 'F9' && saved && saved.status !== 'CANCELLED') { e.preventDefault(); print(); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  if (!rights?.canView) return <div className="page">You don't have access to sales bills.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't create sales bills.</div>;

  const activeProduct = productOf(active?.productId ?? null);
  const hist = histKey ? history[histKey] : undefined;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← Sales</button>
          <h2>{saved ? `Invoice ${saved.docNo}` : 'New sales bill'}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>
            {saved?.status === 'CANCELLED' ? 'Cancelled' : editing ? (saved ? 'Editing' : 'New') : saved?.printCount ? `Printed ×${saved.printCount}` : 'View'}
          </span>
        </div>
        <div className="sale-head">
          <label className="field">
            <span className="flabel">Bill date <span className="req">*</span></span>
            <input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} />
          </label>
          <div className="field wide2" ref={customerRef}>
            <span className="flabel">Customer <span className="req">*</span></span>
            <TypeAhead
              items={customers}
              value={customerId}
              getId={(c) => c.id}
              getLabel={(c) => c.name}
              getSearch={(c) => `${c.code} ${c.mobile ?? ''} ${c.city ?? ''}`}
              renderItem={(c) => (
                <>
                  <span>{c.name}{!c.allowBilling && <span className="bad-text"> · billing stopped</span>}</span>
                  <span className="muted small">{c.code}{c.city ? ` · ${c.city}` : ''}{c.mobile ? ` · ${c.mobile}` : ''}{c.gstin ? ` · ${c.gstin}` : ''}</span>
                </>
              )}
              placeholder="Type name, code or mobile"
              disabled={readOnly}
              autoFocus={isNew}
              inputProps={{ 'aria-label': 'Customer' }}
              onPick={(c) => {
                setCustomerId(c.id);
                setBillType(c.billType || 'CREDIT');
                if (!cashDiscPct && n(c.cashDiscPct)) setCashDiscPct(String(n(c.cashDiscPct)));
              }}
              onEnter={() => focusCell(0, 0)}
            />
            {customer && (
              <small className="muted">
                {customer.gstin ? `GSTIN ${customer.gstin}` : 'Unregistered'} · state {customer.stateCode ?? '—'} ·{' '}
                <strong>{interState ? 'Inter-state: IGST' : 'CGST + SGST'}</strong>
              </small>
            )}
          </div>
          <label className="field">
            <span className="flabel">Bill type</span>
            <select disabled={readOnly} value={billType} onChange={(e) => setBillType(e.target.value)}>
              <option value="CREDIT">Credit</option>
              <option value="CASH">Cash</option>
            </select>
          </label>
          {saleGodowns.length > 1 && (
            <label className="field">
              <span className="flabel">Godown</span>
              <select
                disabled={readOnly || lines.some((l) => l.batchId && !l.dcLineId)}
                title={lines.some((l) => l.batchId && !l.dcLineId) ? 'Remove the items to change the godown' : undefined}
                value={godownId ?? defaultGodown?.id ?? ''}
                onChange={(e) => setGodownId(Number(e.target.value) === defaultGodown?.id ? null : Number(e.target.value))}
              >
                {saleGodowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          {showOutstanding && credit && (
            <div className={`credit-box ${overLimit || credit.overdueBills ? 'alert' : ''}`} role="status">
              <div><span className="muted">{saved ? 'Balance before this bill' : 'Balance'}</span> <strong>₹ {money(credit.outstanding)}</strong></div>
              <div><span className="muted">Limit</span> {credit.creditLimit ? `₹ ${money(credit.creditLimit)}` : 'none'} · {credit.creditDays} days</div>
              <div>
                <span className="muted">Unpaid</span> {credit.unpaidBills}
                {credit.overdueBills > 0 && <span className="bad-text"> · {credit.overdueBills} overdue (₹ {money(credit.overdueAmount)})</span>}
              </div>
              {overLimit && <div className="bad-text">After this bill: ₹ {money(afterBill)}, over the limit</div>}
            </div>
          )}
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry" ref={gridRef}>
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th>
              <th style={{ minWidth: 240 }}>Product</th>
              <th>Batch</th>
              <th>Expiry</th>
              <th className="right">Qty</th>
              <th className="right">Free</th>
              <th className="right">Rate</th>
              <th className="right">Disc %</th>
              <th className="right">MRP</th>
              <th className="right">GST %</th>
              <th className="right">Taxable</th>
              <th className="right">Tax</th>
              <th className="right">Total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const p = productOf(l.productId);
              const c = calc.lines[i];
              const days = l.expiryDate ? Math.round((Date.parse(l.expiryDate) - Date.parse(docDate)) / 86400000) : null;
              const overStock = !readOnly && l.batchId && l.batchQty > 0 && n(l.qty) + n(l.freeQty) > l.batchQty;
              const inp = (col: number, field: keyof Line) => (
                <input
                  data-cell={`${i}-${col}`}
                  aria-label={`${CELL_LABEL[col]}, row ${i + 1}`}
                  disabled={readOnly || !l.batchId}
                  className="num"
                  inputMode="decimal"
                  value={l[field] as string}
                  onFocus={() => setActiveRow(i)}
                  onChange={(e) => {
                    const v = e.target.value;
                    // Typing in free/rate/discount takes it out of pricing's hands; qty re-prices the line.
                    setLines((ls) => ls.map((x, j) => {
                      if (j !== i) return x;
                      if (field === 'qty') return reprice({ ...x, qty: v });
                      const auto = { ...x.auto, ...(field === 'freeQty' ? { free: false } : field === 'discPct' ? { disc: false } : field === 'rate' ? { rate: false } : {}) };
                      return reprice({ ...x, [field]: v, auto });
                    }));
                  }}
                  onKeyDown={cellKey(i, col)}
                />
              );
              return (
                <tr key={l.key} className={i === activeRow ? 'active-row' : ''}>
                  <td className="muted">{i + 1}</td>
                  <td onFocus={() => setActiveRow(i)}>
                    <TypeAhead
                      items={products}
                      value={l.productId}
                      getId={(x) => x.id}
                      getLabel={(x) => x.name}
                      getSearch={(x) => x.code}
                      renderItem={(x) => (
                        <>
                          <span>{x.name}</span>
                          <span className={`small ${x.stock > 0 ? 'muted' : 'bad-text'}`}>
                            {x.code} · stock {qtyFmt(x.stock)} · MRP {money(x.mrp)} · {x.taxCode?.name ?? 'no GST'}
                          </span>
                        </>
                      )}
                      placeholder="Type product name or code"
                      disabled={readOnly || !!l.dcLineId}
                      inputProps={{ 'data-cell': `${i}-0`, 'aria-label': `Product, row ${i + 1}` }}
                      onPick={(x) => {
                        picked.current[l.key] = x;
                        if (x.id !== l.productId) setLine(i, { ...blank(), key: l.key, productId: x.id });
                      }}
                      onEnter={() => {
                        // onPick has just run (same keystroke); state may not be updated yet, so use the ref.
                        const prod = picked.current[l.key] ?? productOf(l.productId);
                        if (prod) openBatches(i, prod);
                      }}
                    />
                    {(() => {
                      const note = pricingNote(l);
                      return note ? <div className={`price-note ${note.includes('not reached') ? 'muted' : ''}`}>🏷 {note}</div> : null;
                    })()}
                  </td>
                  <td>
                    <button className="batch-btn" disabled={readOnly || !p || !!l.dcLineId} onClick={() => p && openBatches(i, p)} aria-label={`Batch, row ${i + 1}`}>
                      {l.batchNo || (p ? 'choose…' : '')}
                    </button>
                  </td>
                  <td className={days != null && days <= warnDays ? 'bad-text' : 'muted'}>{l.expiryDate ? dateFmt(l.expiryDate) : ''}</td>
                  <td className={overStock ? 'warn-cell' : ''} title={overStock ? `Only ${l.batchQty} in this batch` : undefined}>{inp(1, 'qty')}</td>
                  <td>{inp(2, 'freeQty')}</td>
                  <td>{inp(3, 'rate')}</td>
                  <td>{inp(4, 'discPct')}</td>
                  <td className="right muted">{l.mrp ? money(l.mrp) : ''}</td>
                  <td className="right muted">{p?.taxCode ? n(p.taxCode.igst) : ''}</td>
                  <td className="right">{l.batchId ? money(c.taxableAmount) : ''}</td>
                  <td className="right">{l.batchId ? money(c.cgstAmount + c.sgstAmount + c.igstAmount + c.cessAmount) : ''}</td>
                  <td className="right"><strong>{l.batchId ? money(c.lineTotal) : ''}</strong></td>
                  <td>{!readOnly && <button className="link danger" title="Remove row (F8)" aria-label={`Remove row ${i + 1}`} onClick={() => removeRow(i)}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!readOnly && <button className="link" onClick={() => { setLines((ls) => [...ls, blank()]); focusCell(lines.length, 0); }}>+ Add row</button>}
      </div>

      {activeProduct && (
        <div className="compare">
          <strong>{activeProduct.name}</strong>
          <span className="muted">
            Stock {qtyFmt(activeProduct.stock)} · HSN {activeProduct.hsnCode ?? '—'} · {activeProduct.taxCode?.name}
            {n(activeProduct.maxDiscountPct) > 0 && ` · max disc ${n(activeProduct.maxDiscountPct)}%`}
            {!activeProduct.allowDiscount && ' · no discount allowed'}
            {showProfit && active?.costRate && ` · cost ${money(active.costRate)}`}
          </span>
          {customer && (
            <span className="muted small">
              {hist === undefined
                ? 'Loading rate history…'
                : hist.length
                  ? `Last to ${customer.name}: ` + hist.slice(0, 3).map((h) => `${money(h.rate)}${n(h.discPct) ? ` −${n(h.discPct)}%` : ''} on ${dateFmt(h.sale.docDate)} (${h.sale.docNo})`).join(' · ')
                  : `First sale of this product to ${customer.name}`}
            </span>
          )}
        </div>
      )}

      <div className="txn-foot">
        <div className="foot-col">
          <label className="field"><span className="flabel">Cash discount %</span><input className="num" disabled={readOnly} value={cashDiscPct} onChange={(e) => setCashDiscPct(e.target.value)} /></label>
          <label className="field"><span className="flabel">Freight</span><input className="num" disabled={readOnly} value={freight} onChange={(e) => setFreight(e.target.value)} /></label>
          <label className="field"><span className="flabel">Other charges</span><input className="num" disabled={readOnly} value={other} onChange={(e) => setOther(e.target.value)} /></label>
          <label className="field"><span className="flabel">Remarks</span><input disabled={readOnly} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        </div>
        <table className="gst-summary">
          <thead><tr><th>GST %</th><th>Taxable</th><th>{interState ? 'IGST' : 'CGST + SGST'}</th><th>Cess</th></tr></thead>
          <tbody>
            {calc.taxSummary.filter((t) => t.taxable).map((t) => (
              <tr key={t.gstPct}><td>{t.gstPct}%</td><td>{money(t.taxable)}</td><td>{money(t.tax)}</td><td>{money(t.cess)}</td></tr>
            ))}
            {!calc.taxSummary.some((t) => t.taxable) && <tr><td colSpan={4} className="muted">Tax summary appears as you add items</td></tr>}
          </tbody>
        </table>
        <dl className="totals">
          <dt>Gross ({filled.length} items)</dt><dd>{money(calc.grossAmount)}</dd>
          <dt>Item discount</dt><dd>− {money(calc.itemDiscAmount)}</dd>
          <dt>Cash discount</dt><dd>− {money(calc.cashDiscAmount)}</dd>
          <dt>Taxable</dt><dd>{money(calc.taxableAmount)}</dd>
          {interState ? (<><dt>IGST</dt><dd>{money(calc.igstAmount)}</dd></>) : (<><dt>CGST</dt><dd>{money(calc.cgstAmount)}</dd><dt>SGST</dt><dd>{money(calc.sgstAmount)}</dd></>)}
          {calc.cessAmount > 0 && (<><dt>Cess</dt><dd>{money(calc.cessAmount)}</dd></>)}
          {calc.freightAmount + calc.otherCharges > 0 && (<><dt>Freight + other</dt><dd>{money(calc.freightAmount + calc.otherCharges)}</dd></>)}
          <dt>Round off</dt><dd>{money(calc.roundOff)}</dd>
          <dt className="net">Bill amount</dt><dd className="net">₹ {money(calc.netAmount)}</dd>
          {showProfit && filled.length > 0 && (
            <>
              <dt>Profit</dt>
              <dd className={profit < 0 ? 'bad-text' : 'ok-text'}>{money(profit)} ({calc.taxableAmount ? ((profit / calc.taxableAmount) * 100).toFixed(1) : '0'}%)</dd>
            </>
          )}
        </dl>
      </div>

      {appr.banner}

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && saved.status !== 'CANCELLED' && rights.canEdit && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && !editing && saved.status !== 'CANCELLED' && billType === 'CREDIT' && (credit?.onAccount ?? 0) > 0.004 && rightsFor('accounts.advances')?.canEdit && (
          <button onClick={applyAdvance} title="Mark this invoice paid from money the customer gave on account">Apply ₹ {money(credit!.onAccount)} advance</button>
        )}
        {saved && saved.status !== 'CANCELLED' && rights.canPrint && <button onClick={print}><kbd>F9</kbd> Print</button>}
        {saved && !editing && saved.status !== 'CANCELLED' && <ShareButton type="SALE" id={saved.id} />}
        {saved && !editing && saved.status !== 'CANCELLED' && rightsFor('reports.einvoice')?.canView && <button onClick={() => navigate(`/einvoice?sale=${saved.id}`)}>E-invoice / e-way bill</button>}
        {saved && saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancelBill}>Cancel invoice</button>}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate('/sales/new')}>New bill</button>}
        <span className="grow" />
        {!readOnly && <span className="muted small">Enter = next · F8 = remove row</span>}
        <button className="primary" onClick={() => save()} disabled={readOnly || busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>
      </div>

      {popup && (
        <BatchPopup
          productName={popup.product.name}
          batches={popup.batches}
          billDate={docDate}
          warnDays={warnDays}
          onPick={(b) => pickBatch(popup.row, popup.product, b)}
          onClose={() => {
            setPopup(null);
            focusCell(popup.row, 0);
          }}
        />
      )}
    </div>
  );
}

function nz(v: unknown) {
  const x = Number(v);
  return x ? String(x) : '';
}

function clamp(day: string, year: { startDate: string; endDate: string }) {
  const s = isoDay(year.startDate);
  const e = isoDay(year.endDate);
  return day < s ? s : day > e ? e : day;
}
