import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { normalRate, PricingRules } from '@calc/pricing';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { BatchRow } from './BatchPopup';
import { CHALLAN_STATE } from './ChallanList';

interface Product { id: number; code: string; name: string; saleRate: string; mrp: string; stock: number }
interface Customer { id: number; code: string; name: string; city: string | null; mobile: string | null; allowBilling: boolean }
interface Godown { id: number; code: string; name: string; isSaleable: boolean; isActive: boolean; isDefault: boolean }
interface Line {
  k: number; productId: number | null; batchId: number | null; batches: BatchRow[]; batchNo: string; expiryDate: string | null;
  qty: string; freeQty: string; rate: string; discPct: string; orderLineId: number | null;
  billedQty: number; pendingQty: number;
}
interface Saved {
  id: number; docNo: string; status: string; state: string; order: { id: number; docNo: string } | null;
  bills: { id: number; docNo: string; docDate: string; netAmount: string }[];
}

let seq = 1;
const blank = (): Line => ({ k: seq++, productId: null, batchId: null, batches: [], batchNo: '', expiryDate: null, qty: '', freeQty: '', rate: '', discPct: '', orderLineId: null, billedQty: 0, pendingQty: 0 });
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * Delivery challan: goods leave the godown now, the tax invoice follows ("Make bill").
 * From a sales order (/delivery-challans/new?order=ID) the pending items are filled in batch by batch.
 * Keys: F2 save · F4 modify · Esc back.
 */
export default function ChallanEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.deliveryChallan');
  const canBill = !!rightsFor('inventory.sale')?.canAdd;

  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [docDate, setDocDate] = useState(todayIso());
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [godownId, setGodownId] = useState<number | null>(null);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [vehicleNo, setVehicleNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [rules, setRules] = useState<PricingRules>({ special: [], schemes: [], level: null });
  const [saved, setSaved] = useState<Saved | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Product[]>('/sales/products').then(setProducts).catch((e) => setError(e.message));
    api<Customer[]>('/sales/customers').then(setCustomers).catch((e) => setError(e.message));
    api<Godown[]>('/stock/godowns').then((g) => { setGodowns(g); setGodownId((cur) => cur ?? g.find((x) => x.isDefault)?.id ?? null); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!customerId) return setRules({ special: [], schemes: [], level: null });
    api<PricingRules>(`/sales/pricing?customerId=${customerId}&date=${docDate}`).then(setRules).catch(() => setRules({ special: [], schemes: [], level: null }));
  }, [customerId, docDate]);

  const batchesFor = useCallback(
    (productId: number, gid: number | null) => api<BatchRow[]>(`/sales/batches?productId=${productId}${gid ? `&godownId=${gid}` : ''}`),
    [],
  );

  const load = useCallback(async () => {
    if (isNew) return;
    const c = await api<any>(`/delivery-challans/${id}`);
    setDocDate(isoDay(c.docDate));
    setCustomerId(c.customerId);
    setGodownId(c.godownId);
    setOrderId(c.orderId);
    setVehicleNo(c.vehicleNo ?? '');
    setRemarks(c.remarks ?? '');
    setLines(c.lines.map((l: any): Line => ({
      k: seq++, productId: l.productId, batchId: l.batchId, batches: [], batchNo: l.batch.batchNo, expiryDate: l.batch.expiryDate,
      qty: String(Number(l.qty)), freeQty: Number(l.freeQty) ? String(Number(l.freeQty)) : '', rate: String(Number(l.rate)), discPct: Number(l.discPct) ? String(Number(l.discPct)) : '',
      orderLineId: l.orderLineId, billedQty: l.billedQty, pendingQty: l.pendingQty,
    })));
    setSaved({ id: c.id, docNo: c.docNo, status: c.status, state: c.state, order: c.order, bills: c.bills });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  // From a sales order: pending lines, batch by batch from the godown (earliest expiry first).
  const fromOrder = isNew ? new URLSearchParams(location.search).get('order') : null;
  useEffect(() => {
    if (!fromOrder || !godownId) return;
    api<{ orderId: number; docNo: string; customerId: number; lines: any[]; short: string[] }>(`/delivery-challans/from-order/${fromOrder}?godownId=${godownId}`)
      .then((t) => {
        setCustomerId(t.customerId);
        setOrderId(t.orderId);
        setLines([
          ...t.lines.filter((l) => l.batchId).map((l): Line => ({
            k: seq++, productId: l.productId, batchId: l.batchId, batches: [{ batchId: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate, mrp: l.mrp, saleRate: '', purchaseRate: '', costRate: l.costRate, qty: l.batchQty }],
            batchNo: l.batchNo, expiryDate: l.expiryDate, qty: String(l.qty), freeQty: l.freeQty ? String(l.freeQty) : '', rate: String(l.rate), discPct: l.discPct ? String(l.discPct) : '',
            orderLineId: l.orderLineId, billedQty: 0, pendingQty: 0,
          })),
          blank(),
        ]);
        setNotice(`From order ${t.docNo}: ${t.lines.filter((l) => l.batchId).length} line(s) at the ordered rates.${t.short.length ? ` Not enough stock: ${t.short.join('; ')}.` : ''}`);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromOrder, godownId]);

  useEffect(() => {
    if (editing && lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]);
  }, [lines, editing]);

  const readOnly = !editing;
  const filled = lines.filter((l) => l.productId);
  const amountOf = (l: Line) => r2(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100));
  const total = r2(filled.reduce((s, l) => s + amountOf(l), 0));
  const setLine = (k: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const saleGodowns = godowns.filter((g) => g.isSaleable && (g.isActive || g.id === godownId));
  const open = saved && (saved.state === 'UNBILLED' || saved.state === 'PART_BILLED');

  const pickProduct = async (l: Line, p: Product) => {
    const rate = normalRate(rules, p.id, n(p.saleRate)).rate;
    const special = rules.special.find((s) => s.productId === p.id);
    setLine(l.k, { productId: p.id, batchId: null, batches: [], batchNo: '', expiryDate: null, rate: String(rate || ''), discPct: special?.discPct ? String(special.discPct) : '', orderLineId: null });
    try {
      const bs = (await batchesFor(p.id, godownId)).filter((b) => b.qty > 0);
      const first = bs.find((b) => !b.expiryDate || b.expiryDate.slice(0, 10) > docDate);
      setLine(l.k, { batches: bs, batchId: first?.batchId ?? null, batchNo: first?.batchNo ?? '', expiryDate: first?.expiryDate ?? null });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async () => {
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!customerId) return setError('Select a customer.');
    if (!filled.length) return setError('Add at least one item.');
    const body = {
      docDate, customerId, godownId, orderId, vehicleNo, remarks,
      lines: filled.map((l) => ({ productId: l.productId, batchId: l.batchId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct, orderLineId: l.orderLineId })),
    };
    setBusy(true);
    try {
      const res = saved ? await api<any>(`/delivery-challans/${saved.id}`, { method: 'PUT', json: body }) : await api<any>('/delivery-challans', { method: 'POST', json: body });
      const msg = `Challan ${res.docNo} saved · ${res.lines.length} item${res.lines.length === 1 ? '' : 's'} out of stock.`;
      if (!saved) navigate(`/delivery-challans/${res.id}`, { replace: true, state: { notice: msg } });
      else { await load(); setNotice(msg); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!saved || !window.confirm(`Cancel challan ${saved.docNo}? Its goods come back into the godown. This cannot be undone.`)) return;
    setError('');
    try {
      await api(`/delivery-challans/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`Challan ${saved.docNo} cancelled; stock returned.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const back = () => navigate('/delivery-challans');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && saved.state === 'UNBILLED') { e.preventDefault(); setEditing(true); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to delivery challans.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't make delivery challans.</div>;
  const st = saved ? CHALLAN_STATE[saved.state] : null;
  const visible = readOnly ? filled : lines;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← Delivery challans</button>
          <h2>{saved ? `Challan ${saved.docNo}` : 'New delivery challan'}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>{editing ? (saved ? 'Editing' : 'New') : st?.label}</span>
          {saved?.order && <span className="muted small">for <Link to={`/sales-orders/${saved.order.id}`}>{saved.order.docNo}</Link></span>}
        </div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">Challan date <span className="req">*</span></span><input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <div className="field wide2">
            <span className="flabel">Customer <span className="req">*</span></span>
            <TypeAhead
              items={customers}
              value={customerId}
              getId={(c) => c.id}
              getLabel={(c) => c.name}
              getSearch={(c) => `${c.code} ${c.mobile ?? ''} ${c.city ?? ''}`}
              renderItem={(c) => (<><span>{c.name}{!c.allowBilling && <span className="bad-text"> · billing stopped</span>}</span><span className="muted small">{c.code}{c.city ? ` · ${c.city}` : ''}</span></>)}
              placeholder="Type name, code or mobile"
              disabled={readOnly || !!orderId}
              autoFocus={isNew && !fromOrder}
              inputProps={{ 'aria-label': 'Customer' }}
              onPick={(c) => setCustomerId(c.id)}
            />
          </div>
          {saleGodowns.length > 1 && (
            <label className="field">
              <span className="flabel">From godown</span>
              <select disabled={readOnly || filled.length > 0} title={filled.length ? 'Remove the items to change the godown' : undefined} value={godownId ?? ''} onChange={(e) => setGodownId(Number(e.target.value))}>
                {saleGodowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          <label className="field"><span className="flabel">Vehicle no.</span><input disabled={readOnly} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} placeholder="TN01AB1234" /></label>
          <label className="field wide2"><span className="flabel">Remarks</span><input disabled={readOnly} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry">
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th><th>Product</th><th style={{ width: 200 }}>Batch</th>
              <th className="right" style={{ width: 90 }}>Qty</th><th className="right" style={{ width: 80 }}>Free</th>
              <th className="right" style={{ width: 100 }}>Rate</th><th className="right" style={{ width: 80 }}>Disc %</th><th className="right" style={{ width: 110 }}>Value</th>
              {saved && <><th className="right" style={{ width: 80 }}>Billed</th><th className="right" style={{ width: 80 }}>To bill</th></>}
              <th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {visible.map((l, i) => {
              const last = !readOnly && i === lines.length - 1 && !l.productId;
              const b = l.batches.find((x) => x.batchId === l.batchId);
              const over = !readOnly && b && n(l.qty) + n(l.freeQty) > b.qty;
              const cell = (field: 'qty' | 'freeQty' | 'rate' | 'discPct') => (
                <input className="num" inputMode="decimal" aria-label={`${field} row ${i + 1}`} disabled={readOnly || last || (field === 'rate' && !!l.orderLineId)} value={l[field]} onChange={(e) => setLine(l.k, { [field]: e.target.value })} />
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
                      disabled={readOnly || !!l.orderLineId}
                      inputProps={{ 'aria-label': `Product row ${i + 1}` }}
                      onPick={(x) => pickProduct(l, x)}
                    />
                    {l.orderLineId && <div className="price-note">🏷 Order {saved?.order?.docNo ?? ''}</div>}
                  </td>
                  <td>
                    {readOnly || !l.batches.length ? (
                      <span>{l.batchNo}{l.expiryDate ? <span className="muted small"> · exp {dateFmt(l.expiryDate)}</span> : ''}</span>
                    ) : (
                      <select aria-label={`Batch row ${i + 1}`} value={l.batchId ?? ''} className={over ? 'warn-cell' : ''} onChange={(e) => {
                        const nb = l.batches.find((x) => x.batchId === Number(e.target.value));
                        setLine(l.k, { batchId: nb?.batchId ?? null, batchNo: nb?.batchNo ?? '', expiryDate: nb?.expiryDate ?? null });
                      }}>
                        <option value="">Choose…</option>
                        {l.batches.map((x) => <option key={x.batchId} value={x.batchId}>{x.batchNo} · {qtyFmt(x.qty)} in stock{x.expiryDate ? ` · exp ${dateFmt(x.expiryDate)}` : ''}</option>)}
                      </select>
                    )}
                    {!readOnly && l.productId && !l.batches.length && !l.batchId && <span className="bad-text small">No stock in this godown</span>}
                  </td>
                  <td className={over ? 'warn-cell' : ''} title={over ? `Only ${b!.qty} in this batch` : undefined}>{cell('qty')}</td>
                  <td>{cell('freeQty')}</td>
                  <td>{cell('rate')}</td>
                  <td>{cell('discPct')}</td>
                  <td className="right">{last ? '' : money(amountOf(l))}</td>
                  {saved && <><td className="right muted">{l.billedQty ? qtyFmt(l.billedQty) : ''}</td><td className="right"><strong>{l.pendingQty ? qtyFmt(l.pendingQty) : ''}</strong></td></>}
                  <td>{!readOnly && !last && <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Items</dt><dd>{filled.length}</dd>
          <dt className="net">Value before GST</dt><dd className="net">₹ {money(total)}</dd>
        </dl>
        {saved && saved.bills.length > 0 && (
          <div className="muted small">Billed in {saved.bills.map((b, i) => <span key={b.id}>{i ? ', ' : ''}<Link to={`/sales/${b.id}`}>{b.docNo}</Link> ({dateFmt(b.docDate)})</span>)}</div>
        )}
        <p className="muted small">GST is charged on the invoice made from this challan.</p>
      </div>

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && saved.status !== 'CANCELLED' && <button onClick={() => navigate(`/print/DELIVERY_CHALLAN/${saved.id}`)}>Print</button>}
        {saved && !editing && rights.canEdit && saved.state === 'UNBILLED' && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && !editing && open && canBill && <button className="primary" onClick={() => navigate(`/sales/new?dc=${saved.id}`)}>Make bill</button>}
        {saved && !editing && saved.state === 'UNBILLED' && rights.canDelete && <button className="danger-btn" onClick={cancel}>Cancel challan</button>}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate('/delivery-challans/new')}>New challan</button>}
        <span className="grow" />
        {editing && <button className="primary" onClick={save} disabled={busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}
