import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { bestScheme, normalRate, PricingRules, schemeText } from '@calc/pricing';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { ORDER_KIND, ORDER_STATE, OrderKind } from './OrderList';

interface Product { id: number; code: string; name: string; saleRate: string; mrp: string; stock: number; categoryId: number | null; manufacturerId: number | null; sellMultiples: number }
interface Customer { id: number; code: string; name: string; city: string | null; mobile: string | null }
type Rules = PricingRules;
interface Line {
  k: number; id: number | null; productId: number | null; qty: string; freeQty: string; rate: string; discPct: string;
  baseRate: string; auto: { rate: boolean; free: boolean; disc: boolean };
  billedQty: number; pendingQty: number;
}
interface Saved {
  id: number; docNo: string; status: string; state: string; closeReason: string | null; bills: { id: number; docNo: string; docDate: string; netAmount: string }[]; challans: { id: number; docNo: string; docDate: string }[];
  converted: { id: number; docNo: string } | null; source: { id: number; docNo: string } | null;
  /** Web order from the customer portal (module 34): when it was confirmed, and why it was turned down. */
  channel?: string; acceptedAt?: string | null; cancelReason?: string | null;
}

let seq = 1;
const OFF = { rate: false, free: false, disc: false };
const blank = (): Line => ({ k: seq++, id: null, productId: null, qty: '', freeQty: '', rate: '', discPct: '', baseRate: '', auto: OFF, billedQty: 0, pendingQty: 0 });
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * Sales order: what the customer wants, priced with their special rates and schemes like a bill, but with no
 * batches or stock movement. Billed later from "Make bill". Keys: F2 save · F4 modify · Esc back.
 */
export default function OrderEntry({ kind = 'ORDER' }: { kind?: OrderKind }) {
  const cfg = ORDER_KIND[kind];
  const quote = kind === 'QUOTE';
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor(cfg.menu);
  const canConvert = !!rightsFor('inventory.salesOrder')?.canAdd;
  const canBill = !!rightsFor('inventory.sale')?.canAdd;

  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [docDate, setDocDate] = useState(() => clamp(todayIso(), session!.year));
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [deliveryDate, setDeliveryDate] = useState('');
  // Quotations: valid for 15 days unless changed
  const [validUntil, setValidUntil] = useState(() => new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [rules, setRules] = useState<Rules>({ special: [], schemes: [], level: null });
  const [saved, setSaved] = useState<Saved | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');
  const [focusReq, setFocusReq] = useState<string | null>(null);

  useEffect(() => {
    api<Product[]>('/sales/products').then(setProducts).catch((e) => setError(e.message));
    api<Customer[]>('/sales/customers').then(setCustomers).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!customerId) return setRules({ special: [], schemes: [], level: null });
    api<Rules>(`/sales/pricing?customerId=${customerId}&date=${docDate}`).then(setRules).catch(() => setRules({ special: [], schemes: [], level: null }));
  }, [customerId, docDate]);
  useEffect(() => {
    if (!focusReq) return;
    const el = document.getElementById(focusReq) as HTMLInputElement | null;
    el?.focus();
    el?.select?.();
    setFocusReq(null);
  }, [focusReq, lines]);

  const filled = lines.filter((l) => l.productId);
  const state = () => JSON.stringify({ docDate, customerId, deliveryDate, validUntil, reference, remarks, l: filled.map((l) => [l.id, l.productId, l.qty, l.freeQty, l.rate, l.discPct]) });

  const load = useCallback(async () => {
    if (isNew) return;
    const o = await api<any>(`/sales-orders/${id}`);
    setDocDate(isoDay(o.docDate));
    setCustomerId(o.customerId);
    setDeliveryDate(isoDay(o.deliveryDate));
    setValidUntil(isoDay(o.validUntil));
    setReference(o.reference ?? '');
    setRemarks(o.remarks ?? '');
    setLines(o.lines.map((l: any) => ({
      k: seq++, id: l.id, productId: l.productId, qty: String(Number(l.qty)), freeQty: Number(l.freeQty) ? String(Number(l.freeQty)) : '',
      rate: String(Number(l.rate)), discPct: Number(l.discPct) ? String(Number(l.discPct)) : '', baseRate: String(Number(l.rate)), auto: OFF,
      billedQty: l.billedQty, pendingQty: l.pendingQty,
    })));
    setSaved({ id: o.id, docNo: o.docNo, status: o.status, state: o.state, closeReason: o.closeReason, bills: o.bills, challans: o.challans ?? [], converted: o.converted, source: o.source, channel: o.channel, acceptedAt: o.acceptedAt, cancelReason: o.cancelReason });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => {
    if (!editing || !snapshot) setSnapshot(state());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, editing]);
  // Always one empty line at the end while editing.
  useEffect(() => {
    if (editing && lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]);
  }, [lines, editing]);

  const productOf = (pid: number | null) => products.find((p) => p.id === pid);
  /** Special rate and the best scheme, for the parts pricing still controls (same rules as the bill). */
  const reprice = (l: Line, r: Rules = rules): Line => {
    const p = productOf(l.productId);
    if (!p) return l;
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
  useEffect(() => {
    if (editing) setLines((ls) => ls.map((l) => (l.auto.rate || l.auto.free || l.auto.disc ? reprice(l, rules) : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules]);

  const readOnly = !editing;
  const dirty = editing && snapshot !== '' && state() !== snapshot;
  const amountOf = (l: Line) => r2(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100));
  const total = r2(filled.reduce((s, l) => s + amountOf(l), 0));
  const canEditOrder = saved ? saved.status === 'SAVED' && saved.state !== 'BILLED' && saved.state !== 'CONVERTED' : true;
  const open = !quote && saved && (saved.state === 'OPEN' || saved.state === 'PART_BILLED');

  const setField = (k: number, field: 'qty' | 'freeQty' | 'rate' | 'discPct', v: string) =>
    setLines((ls) => ls.map((l) => {
      if (l.k !== k) return l;
      if (field === 'qty') return reprice({ ...l, qty: v });
      const auto = { ...l.auto, ...(field === 'freeQty' ? { free: false } : field === 'discPct' ? { disc: false } : { rate: false }) };
      return reprice({ ...l, [field]: v, auto });
    }));

  const save = async () => {
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!customerId) return setError('Select a customer.');
    if (!filled.length) return setError('Add at least one item.');
    const body = {
      kind, docDate, customerId, deliveryDate: deliveryDate || null, validUntil: quote ? validUntil || null : null, reference, remarks,
      lines: filled.map((l) => ({ id: l.id, productId: l.productId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })),
    };
    setBusy(true);
    try {
      const res = saved ? await api<any>(`/sales-orders/${saved.id}`, { method: 'PUT', json: body }) : await api<any>('/sales-orders', { method: 'POST', json: body });
      const msg = `${cfg.One} ${res.docNo} saved · ${res.lines.length} item${res.lines.length === 1 ? '' : 's'}, ₹ ${money(res.amount)} before GST.`;
      if (!saved) navigate(`${cfg.path}/${res.id}`, { replace: true, state: { notice: msg } });
      else { await load(); setNotice(msg); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const act = async (path: string, body: unknown, msg: string) => {
    setError('');
    try {
      await api(`/sales-orders/${saved!.id}/${path}`, { method: 'POST', json: body });
      await load();
      setNotice(msg);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const closeOrder = () => {
    const reason = window.prompt(`Close ${saved!.docNo}? What is still pending will not be supplied.\n\nReason (e.g. customer cancelled the rest, item discontinued):`);
    if (reason === null) return;
    act('close', { reason }, `${saved!.docNo} closed.`);
  };
  const cancelOrder = () => {
    if (!window.confirm(`Cancel ${cfg.one} ${saved!.docNo}? This cannot be undone.`)) return;
    act('cancel', {}, `${saved!.docNo} cancelled.`);
  };
  /** Customer accepted the quotation: make a sales order from it and open that. */
  const convert = async () => {
    if (!window.confirm(`Make a sales order from ${saved!.docNo} with the same items and prices?`)) return;
    setError('');
    try {
      const o = await api<{ id: number; docNo: string }>(`/sales-orders/${saved!.id}/convert`, { method: 'POST', json: {} });
      navigate(`/sales-orders/${o.id}`, { state: { notice: `Order ${o.docNo} made from quotation ${saved!.docNo}.` } });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const back = () => {
    if (dirty && !window.confirm(`Leave without saving this ${cfg.one}?`)) return;
    navigate(cfg.path);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && canEditOrder) { e.preventDefault(); setEditing(true); }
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

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't make {cfg.title.toLowerCase()}.</div>;
  const st = saved ? ORDER_STATE[saved.state] : null;
  const visible = readOnly ? filled : lines;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← {cfg.title}</button>
          <h2>{saved ? `${cfg.One} ${saved.docNo}` : `New ${quote ? 'quotation' : 'sales order'}`}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>{editing ? (saved ? 'Editing' : 'New') : st?.label}</span>
          {saved?.closeReason && <span className="muted small">Closed: {saved.closeReason}</span>}
          {saved?.converted && <span className="muted small">→ <Link to={`/sales-orders/${saved.converted.id}`}>{saved.converted.docNo}</Link></span>}
          {saved?.channel === 'PORTAL' && <span className="mode" title="Placed by the customer at /shop">Web order{saved.acceptedAt ? ' · confirmed' : ' · not confirmed'}</span>}
          {saved?.cancelReason && <span className="bad-text small">{saved.cancelReason}</span>}
          {saved?.source && <span className="muted small">from <Link to={`/quotations/${saved.source.id}`}>{saved.source.docNo}</Link></span>}
        </div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">{cfg.One} date <span className="req">*</span></span><input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <div className="field wide2">
            <span className="flabel">Customer <span className="req">*</span></span>
            <TypeAhead
              items={customers}
              value={customerId}
              getId={(c) => c.id}
              getLabel={(c) => c.name}
              getSearch={(c) => `${c.code} ${c.mobile ?? ''} ${c.city ?? ''}`}
              renderItem={(c) => (<><span>{c.name}</span><span className="muted small">{c.code}{c.city ? ` · ${c.city}` : ''}</span></>)}
              placeholder="Type name, code or mobile"
              disabled={readOnly || !!saved?.bills.length}
              autoFocus={isNew}
              inputProps={{ 'aria-label': 'Customer' }}
              onPick={(c) => setCustomerId(c.id)}
              onEnter={() => setFocusReq('p-0')}
            />
          </div>
          {quote ? (
            <label className="field"><span className="flabel">Valid until <span className="req">*</span></span><input type="date" disabled={readOnly} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></label>
          ) : (
            <label className="field"><span className="flabel">Deliver by</span><input type="date" disabled={readOnly} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></label>
          )}
          <label className="field"><span className="flabel">{quote ? 'Enquiry / reference' : "Customer's PO / ref."}</span><input disabled={readOnly} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          <label className="field wide2"><span className="flabel">Remarks</span><input disabled={readOnly} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry">
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th><th>Product</th><th className="right" style={{ width: 80 }}>Stock</th>
              <th className="right" style={{ width: 90 }}>Qty</th><th className="right" style={{ width: 80 }}>Free</th>
              <th className="right" style={{ width: 100 }}>Rate</th><th className="right" style={{ width: 80 }}>Disc %</th><th className="right" style={{ width: 110 }}>Amount</th>
              {saved && !quote && <><th className="right" style={{ width: 80 }}>Billed</th><th className="right" style={{ width: 80 }}>Pending</th></>}
              <th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {visible.map((l, i) => {
              const p = productOf(l.productId);
              const last = !readOnly && i === lines.length - 1 && !l.productId;
              const best = p && !last ? bestScheme(rules.schemes, p, n(l.qty), n(l.rate)) : null;
              const special = p ? rules.special.find((s) => s.productId === p.id) : undefined;
              const nr = p ? normalRate(rules, p.id, n(l.baseRate)) : null;
              const levelNote = !special && nr?.source === 'PRICE_LEVEL' && Math.abs(nr.rate - n(l.rate)) < 0.005 ? nr.label : null;
              const note = [special ? `Special${special.rate > 0 ? ` rate ${money(special.rate)}` : ''}` : levelNote, best ? `${schemeText(best.scheme)} · ${best.scheme.name}` : null].filter(Boolean).join(' · ');
              const cell = (field: 'qty' | 'freeQty' | 'rate' | 'discPct', idp: string, nextId: string) => (
                <input
                  id={`${idp}-${i}`} className="num" inputMode="decimal" aria-label={`${field} row ${i + 1}`} disabled={readOnly || last}
                  value={l[field]} onChange={(e) => setField(l.k, field, e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setFocusReq(nextId); } }}
                />
              );
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    <TypeAhead
                      items={products}
                      value={l.productId}
                      getId={(x) => x.id}
                      getLabel={(x) => x.name}
                      getSearch={(x) => x.code}
                      renderItem={(x) => (<><span>{x.name}</span><span className={`small ${x.stock > 0 ? 'muted' : 'bad-text'}`}>{x.code} · stock {qtyFmt(x.stock)} · MRP {money(x.mrp)}</span></>)}
                      placeholder={last ? 'Add a product…' : ''}
                      disabled={readOnly || l.billedQty > 0}
                      inputProps={{ id: `p-${i}`, 'aria-label': `Product row ${i + 1}` }}
                      onPick={(x) => {
                        setLines((ls) => ls.map((y) => (y.k === l.k ? reprice({ ...y, productId: x.id, baseRate: String(Number(x.saleRate) || ''), rate: String(Number(x.saleRate) || ''), auto: { rate: true, free: true, disc: true } }) : y)));
                        setFocusReq(`q-${i}`);
                      }}
                    />
                    {note && <div className="price-note">🏷 {note}</div>}
                  </td>
                  <td className={`right ${p && p.stock < n(l.qty) ? 'bad-text' : 'muted'}`}>{p ? qtyFmt(p.stock) : ''}</td>
                  <td>{cell('qty', 'q', `f-${i}`)}</td>
                  <td>{cell('freeQty', 'f', `r-${i}`)}</td>
                  <td>{cell('rate', 'r', `d-${i}`)}</td>
                  <td>{cell('discPct', 'd', `p-${i + 1}`)}</td>
                  <td className="right">{last ? '' : money(amountOf(l))}</td>
                  {saved && !quote && <><td className="right muted">{l.billedQty ? qtyFmt(l.billedQty) : ''}</td><td className="right"><strong>{l.id && l.pendingQty ? qtyFmt(l.pendingQty) : ''}</strong></td></>}
                  <td>{!readOnly && !last && l.billedQty <= 0 && <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Items</dt><dd>{filled.length}</dd>
          <dt className="net">{cfg.One} value (before GST)</dt><dd className="net">₹ {money(total)}</dd>
        </dl>
        {saved && saved.challans.length > 0 && (
          <div className="muted small">
            Delivered on challan {saved.challans.map((c, i) => <span key={c.id}>{i ? ', ' : ''}<Link to={`/delivery-challans/${c.id}`}>{c.docNo}</Link> ({dateFmt(c.docDate)})</span>)}
          </div>
        )}
        {saved && saved.bills.length > 0 && (
          <div className="muted small">
            Billed in {saved.bills.map((b, i) => <span key={b.id}>{i ? ', ' : ''}<Link to={`/sales/${b.id}`}>{b.docNo}</Link> ({dateFmt(b.docDate)})</span>)}
          </div>
        )}
      </div>

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && <button onClick={() => navigate(`/print/${quote ? 'QUOTATION' : 'SALES_ORDER'}/${saved.id}`)}>Print</button>}
        {saved && !editing && rights.canEdit && canEditOrder && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && !editing && open && canBill && <button className="primary" onClick={() => navigate(`/sales/new?order=${saved.id}`)}>Make bill</button>}
        {saved && !editing && open && rightsFor('inventory.deliveryChallan')?.canAdd && <button onClick={() => navigate(`/delivery-challans/new?order=${saved.id}`)}>Make challan</button>}
        {saved && !editing && open && rights.canEdit && <button onClick={closeOrder}>Close order</button>}
        {saved && !editing && saved.status === 'CLOSED' && rights.canEdit && <button onClick={() => act('reopen', {}, `${saved.docNo} reopened.`)}>Reopen</button>}
        {saved && !editing && saved.status === 'SAVED' && !saved.bills.length && !saved.challans.length && !saved.converted && rights.canDelete && <button className="danger-btn" onClick={cancelOrder}>Cancel {cfg.one}</button>}
        {saved && !editing && quote && saved.state === 'OPEN' && canConvert && <button className="primary" onClick={convert}>Convert to order</button>}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate(`${cfg.path}/new`)}>New {cfg.one}</button>}
        <span className="grow" />
        {editing && <button className="primary" onClick={save} disabled={busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}

function clamp(d: string, year: { startDate: string; endDate: string }) {
  const s = isoDay(year.startDate);
  const e = isoDay(year.endDate);
  return d < s ? s : d > e ? e : d;
}
