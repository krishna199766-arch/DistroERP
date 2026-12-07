import { useApprovalWait } from '../approvals/useApprovalWait';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { PO_STATE } from './PoList';

interface Product { id: number; code: string; name: string; mrp: string; costRate: string }
interface Supplier { id: number; code: string; name: string; city: string | null }
interface Line { k: number; id: number | null; productId: number | null; qty: string; freeQty: string; rate: string; discPct: string; receivedQty: number; pendingQty: number }
interface Saved { id: number; docNo: string; status: string; state: string; closeReason: string | null; purchases: { id: number; docNo: string; docDate: string; supplierInvoiceNo: string }[] }
interface Suggestion { productId: number; name: string; stock: number; onOrder: number; reorderLevel: number; suggestQty: number; rate: number }

let seq = 1;
const blank = (): Line => ({ k: seq++, id: null, productId: null, qty: '', freeQty: '', rate: '', discPct: '', receivedQty: 0, pendingQty: 0 });
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** Purchase order: what we want from a supplier. Received later through "Receive". Keys: F2 save · F4 modify · Esc back. */
export default function PoEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.purchaseOrder');
  const canReceive = !!rightsFor('inventory.purchase')?.canAdd;

  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [stock, setStock] = useState<Record<number, number>>({});
  const [docDate, setDocDate] = useState(() => todayIso());
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [deliveryDate, setDeliveryDate] = useState('');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');
  const [focusReq, setFocusReq] = useState<string | null>(null);

  useEffect(() => {
    api<Product[]>('/purchases/products').then(setProducts).catch((e) => setError(e.message));
    api<Supplier[]>('/purchases/suppliers').then(setSuppliers).catch((e) => setError(e.message));
    api<{ id: number; stock: number }[]>('/sales/products').then((r) => setStock(Object.fromEntries(r.map((p) => [p.id, p.stock])))).catch(() => {});
  }, []);
  useEffect(() => {
    if (!focusReq) return;
    const el = document.getElementById(focusReq) as HTMLInputElement | null;
    el?.focus();
    el?.select?.();
    setFocusReq(null);
  }, [focusReq, lines]);

  const filled = lines.filter((l) => l.productId);
  const state = () => JSON.stringify({ docDate, supplierId, deliveryDate, reference, remarks, l: filled.map((l) => [l.id, l.productId, l.qty, l.freeQty, l.rate, l.discPct]) });

  const load = useCallback(async () => {
    if (isNew) return;
    const o = await api<any>(`/purchase-orders/${id}`);
    setDocDate(isoDay(o.docDate));
    setSupplierId(o.supplierId);
    setDeliveryDate(isoDay(o.deliveryDate));
    setReference(o.reference ?? '');
    setRemarks(o.remarks ?? '');
    setLines(o.lines.map((l: any) => ({
      k: seq++, id: l.id, productId: l.productId, qty: String(Number(l.qty)), freeQty: Number(l.freeQty) ? String(Number(l.freeQty)) : '',
      rate: String(Number(l.rate)), discPct: Number(l.discPct) ? String(Number(l.discPct)) : '', receivedQty: l.receivedQty, pendingQty: l.pendingQty,
    })));
    setSaved({ id: o.id, docNo: o.docNo, status: o.status, state: o.state, closeReason: o.closeReason, purchases: o.purchases });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => {
    if (!editing || !snapshot) setSnapshot(state());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, editing]);
  useEffect(() => {
    if (editing && lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]);
  }, [lines, editing]);

  const readOnly = !editing;
  const dirty = editing && snapshot !== '' && state() !== snapshot;
  const amountOf = (l: Line) => r2(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100));
  const total = r2(filled.reduce((s, l) => s + amountOf(l), 0));
  const canEditPo = saved ? saved.status === 'SAVED' && saved.state !== 'RECEIVED' : true;
  const open = saved && (saved.state === 'OPEN' || saved.state === 'PART_RECEIVED');
  const setField = (k: number, f: 'qty' | 'freeQty' | 'rate' | 'discPct', v: string) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, [f]: v } : l)));

  /** Fill lines with products at/below reorder level (last rate from this supplier). */
  const suggest = async () => {
    setError('');
    try {
      const s = await api<Suggestion[]>(`/purchase-orders/suggest${supplierId ? `?supplierId=${supplierId}` : ''}`);
      if (!s.length) return setNotice('No product is at or below its reorder level. Set reorder levels (and maximum stock) in the product master to use suggestions.');
      const have = new Set(filled.map((l) => l.productId));
      const add = s.filter((x) => !have.has(x.productId)).map((x): Line => ({ ...blank(), productId: x.productId, qty: String(x.suggestQty), rate: x.rate ? String(x.rate) : '' }));
      setLines([...filled, ...add, blank()]);
      setNotice(`${add.length} product${add.length === 1 ? '' : 's'} added from low stock (up to maximum stock, less what is already on order). Check the quantities.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const appr = useApprovalWait((id) => save(id));
  const save = async (approvalArg?: unknown) => {
    const approvalId = typeof approvalArg === 'number' ? approvalArg : null;
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!supplierId) return setError('Select a supplier.');
    if (!filled.length) return setError('Add at least one item.');
    const body = {
      docDate, supplierId, deliveryDate: deliveryDate || null, reference, remarks,
      lines: filled.map((l) => ({ id: l.id, productId: l.productId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })),
      approvalId,
    };
    setBusy(true);
    try {
      const res = saved ? await api<any>(`/purchase-orders/${saved.id}`, { method: 'PUT', json: body }) : await api<any>('/purchase-orders', { method: 'POST', json: body });
      const msg = `Purchase order ${res.docNo} saved · ${res.lines.length} item${res.lines.length === 1 ? '' : 's'}, ₹ ${money(res.amount)} before GST.`;
      appr.clear();
      if (!saved) navigate(`/purchase-orders/${res.id}`, { replace: true, state: { notice: msg } });
      else { await load(); setNotice(msg); }
    } catch (e) {
      if (appr.handle(e)) return;
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const act = async (path: string, body: unknown, msg: string) => {
    setError('');
    try {
      await api(`/purchase-orders/${saved!.id}/${path}`, { method: 'POST', json: body });
      await load();
      setNotice(msg);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const back = () => {
    if (dirty && !window.confirm('Leave without saving this purchase order?')) return;
    navigate('/purchase-orders');
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && canEditPo) { e.preventDefault(); setEditing(true); }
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

  if (!rights?.canView) return <div className="page">You don't have access to purchase orders.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't raise purchase orders.</div>;
  const st = saved ? PO_STATE[saved.state] : null;
  const visible = readOnly ? filled : lines;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← Purchase orders</button>
          <h2>{saved ? `PO ${saved.docNo}` : 'New purchase order'}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>{editing ? (saved ? 'Editing' : 'New') : st?.label}</span>
          {saved?.closeReason && <span className="muted small">Closed: {saved.closeReason}</span>}
          <span className="grow" />
          {editing && <button onClick={suggest} title="Add products at or below their reorder level">Suggest from low stock</button>}
        </div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">PO date <span className="req">*</span></span><input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <div className="field wide2">
            <span className="flabel">Supplier <span className="req">*</span></span>
            <TypeAhead
              items={suppliers} value={supplierId} getId={(s) => s.id} getLabel={(s) => s.name} getSearch={(s) => `${s.code} ${s.city ?? ''}`}
              placeholder="Type supplier name or code" disabled={readOnly || !!saved?.purchases.length} autoFocus={isNew}
              inputProps={{ 'aria-label': 'Supplier' }} onPick={(s) => setSupplierId(s.id)} onEnter={() => setFocusReq('p-0')}
            />
          </div>
          <label className="field"><span className="flabel">Due by</span><input type="date" disabled={readOnly} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></label>
          <label className="field"><span className="flabel">Reference</span><input disabled={readOnly} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Supplier quote / indent no." /></label>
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
              {saved && <><th className="right" style={{ width: 85 }}>Received</th><th className="right" style={{ width: 80 }}>Pending</th></>}
              <th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {visible.map((l, i) => {
              const last = !readOnly && i === lines.length - 1 && !l.productId;
              const cell = (f: 'qty' | 'freeQty' | 'rate' | 'discPct', idp: string, nextId: string) => (
                <input id={`${idp}-${i}`} className="num" inputMode="decimal" aria-label={`${f} row ${i + 1}`} disabled={readOnly || last} value={l[f]}
                  onChange={(e) => setField(l.k, f, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setFocusReq(nextId); } }} />
              );
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    <TypeAhead
                      items={products} value={l.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => x.code}
                      renderItem={(x) => (<><span>{x.name}</span><span className="muted small">{x.code} · stock {qtyFmt(stock[x.id] ?? 0)} · cost {money(x.costRate)}</span></>)}
                      placeholder={last ? 'Add a product…' : ''} disabled={readOnly || l.receivedQty > 0}
                      inputProps={{ id: `p-${i}`, 'aria-label': `Product row ${i + 1}` }}
                      onPick={(x) => {
                        setLines((ls) => ls.map((y) => (y.k === l.k ? { ...y, productId: x.id, rate: y.rate || String(Number(x.costRate) || '') } : y)));
                        setFocusReq(`q-${i}`);
                      }}
                    />
                  </td>
                  <td className="right muted">{l.productId ? qtyFmt(stock[l.productId] ?? 0) : ''}</td>
                  <td>{cell('qty', 'q', `f-${i}`)}</td>
                  <td>{cell('freeQty', 'f', `r-${i}`)}</td>
                  <td>{cell('rate', 'r', `d-${i}`)}</td>
                  <td>{cell('discPct', 'd', `p-${i + 1}`)}</td>
                  <td className="right">{last ? '' : money(amountOf(l))}</td>
                  {saved && <><td className="right muted">{l.receivedQty ? qtyFmt(l.receivedQty) : ''}</td><td className="right"><strong>{l.id && l.pendingQty ? qtyFmt(l.pendingQty) : ''}</strong></td></>}
                  <td>{!readOnly && !last && l.receivedQty <= 0 && <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Items</dt><dd>{filled.length}</dd>
          <dt className="net">PO value (before GST)</dt><dd className="net">₹ {money(total)}</dd>
        </dl>
        {saved && saved.purchases.length > 0 && (
          <div className="muted small">Received in {saved.purchases.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<Link to={`/purchases/${p.id}`}>{p.docNo}</Link> (inv. {p.supplierInvoiceNo}, {dateFmt(p.docDate)})</span>)}</div>
        )}
      </div>

      {appr.banner}

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && <button onClick={() => navigate(`/print/PURCHASE_ORDER/${saved.id}`)}>Print</button>}
        {saved && !editing && rights.canEdit && canEditPo && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && !editing && open && canReceive && <button className="primary" onClick={() => navigate(`/purchases/new?po=${saved.id}`)}>Receive goods</button>}
        {saved && !editing && open && rights.canEdit && (
          <button onClick={() => {
            const reason = window.prompt(`Close ${saved.docNo}? What is still pending will not be received.\n\nReason:`);
            if (reason !== null) act('close', { reason }, `${saved.docNo} closed.`);
          }}>Close PO</button>
        )}
        {saved && !editing && saved.status === 'CLOSED' && rights.canEdit && <button onClick={() => act('reopen', {}, `${saved.docNo} reopened.`)}>Reopen</button>}
        {saved && !editing && saved.status === 'SAVED' && !saved.purchases.length && rights.canDelete && (
          <button className="danger-btn" onClick={() => window.confirm(`Cancel ${saved.docNo}? This cannot be undone.`) && act('cancel', {}, `${saved.docNo} cancelled.`)}>Cancel PO</button>
        )}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate('/purchase-orders/new')}>New PO</button>}
        <span className="grow" />
        {editing && <button className="primary" onClick={() => save()} disabled={busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}
