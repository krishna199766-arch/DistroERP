import { KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { calculatePurchase, isInterState } from '@calc/purchase';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import ProductPicker, { PickProduct } from './ProductPicker';

interface Supplier { id: number; code: string; name: string; city: string | null; stateCode: string | null; gstin: string | null; billType: string; creditDays: number }

interface Line {
  key: number;
  productId: number | null;
  batchNo: string;
  expiryDate: string;
  mfgDate: string;
  qty: string;
  freeQty: string;
  rate: string;
  discPct: string;
  mrp: string;
  saleRate: string;
  /** Purchase order line this receipt delivers, and the PO number. */
  poLineId?: number | null;
  poNo?: string | null;
}

interface Header {
  docDate: string;
  supplierId: number | null;
  supplierInvoiceNo: string;
  supplierInvoiceDate: string;
  invoiceAmount: string;
  billType: string;
  cashDiscPct: string;
  freightAmount: string;
  otherCharges: string;
  remarks: string;
  /** Godown the goods are received into (empty = main godown). */
  godownId: number | null;
}

interface LastPurchase {
  qty: string; freeQty: string; rate: string; discPct: string; mrp: string; saleRate: string; costRate: string; batchNo: string;
  purchase: { docNo: string; docDate: string; supplier: { name: string } };
}

let keySeq = 1;
const blankLine = (): Line => ({ key: keySeq++, productId: null, batchNo: '', expiryDate: '', mfgDate: '', qty: '', freeQty: '', rate: '', discPct: '', mrp: '', saleRate: '' });
const n = (s: string) => (s === '' ? 0 : Number(s));
const COLS = ['product', 'batchNo', 'expiryDate', 'qty', 'freeQty', 'rate', 'discPct', 'mrp', 'saleRate'] as const;
const COL_LABEL = ['Product', 'Batch', 'Expiry', 'Qty', 'Free qty', 'Purchase rate', 'Discount %', 'MRP', 'Sale rate'];

/**
 * Purchase entry. Keyboard: Enter moves to the next cell (a new row appears after the last one),
 * F2 save, F4 modify a saved purchase, F8 delete the current row, Esc back to the register.
 */
export default function PurchaseEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor('inventory.purchase');

  const [products, setProducts] = useState<PickProduct[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [header, setHeader] = useState<Header>(() => ({
    docDate: clampToYear(todayIso(), session!.year), supplierId: null, supplierInvoiceNo: '', supplierInvoiceDate: clampToYear(todayIso(), session!.year),
    invoiceAmount: '', billType: 'CREDIT', cashDiscPct: '', freightAmount: '', otherCharges: '', remarks: '', godownId: null,
  }));
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [godowns, setGodowns] = useState<{ id: number; name: string; isActive: boolean; isDefault: boolean }[]>([]);
  const [saved, setSaved] = useState<{ id: number; docNo: string; status: string } | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [activeRow, setActiveRow] = useState(0);
  const [last, setLast] = useState<Record<number, LastPurchase | null>>({});
  const [error, setError] = useState('');
  const location = useLocation();
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');
  const gridRef = useRef<HTMLTableElement>(null);

  // Masters
  useEffect(() => {
    api<PickProduct[]>('/purchases/products').then(setProducts).catch((e) => setError(e.message));
    api<Supplier[]>('/purchases/suppliers').then(setSuppliers).catch((e) => setError(e.message));
    api<{ id: number; name: string; isActive: boolean; isDefault: boolean }[]>('/stock/godowns').then(setGodowns).catch(() => {});
  }, []);

  // Supplier invoice file (Tools → Import / export): fill the new purchase with its lines.
  useEffect(() => {
    const imp = (location.state as { import?: any } | null)?.import;
    if (!isNew || !imp) return;
    setHeader((h) => ({
      ...h,
      supplierId: imp.supplier?.id ?? h.supplierId,
      supplierInvoiceNo: imp.invoiceNo || h.supplierInvoiceNo,
      supplierInvoiceDate: imp.invoiceDate || h.supplierInvoiceDate,
    }));
    setLines([
      ...imp.lines.map((l: any): Line => ({
        key: keySeq++, productId: l.productId, batchNo: l.batchNo, expiryDate: l.expiryDate, mfgDate: '', qty: l.qty, freeQty: l.freeQty,
        rate: l.rate, discPct: l.discPct, mrp: l.mrp, saleRate: l.saleRate,
      })),
      blankLine(),
    ]);
    const skipped = imp.summary?.errors ?? 0;
    setNotice(`Filled from the supplier's invoice file: ${imp.lines.length} line(s)${skipped ? `, ${skipped} row(s) left out (see the import check)` : ''}.${imp.supplierNote ? ` ${imp.supplierNote}` : ''} Enter the invoice amount, check and save.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load a saved purchase
  const load = useCallback(async () => {
    if (isNew) return;
    const p = await api<any>(`/purchases/${id}`);
    const h: Header = {
      docDate: isoDay(p.docDate), supplierId: p.supplierId, supplierInvoiceNo: p.supplierInvoiceNo, supplierInvoiceDate: isoDay(p.supplierInvoiceDate),
      invoiceAmount: String(Number(p.invoiceAmount)), billType: p.billType, cashDiscPct: zeroBlank(p.cashDiscPct),
      freightAmount: zeroBlank(p.freightAmount), otherCharges: zeroBlank(p.otherCharges), remarks: p.remarks ?? '', godownId: p.godownId ?? null,
    };
    const ls: Line[] = p.lines.map((l: any) => ({
      key: keySeq++, productId: l.productId, batchNo: l.batchNo, expiryDate: isoDay(l.expiryDate), mfgDate: isoDay(l.mfgDate),
      qty: String(Number(l.qty)), freeQty: zeroBlank(l.freeQty), rate: String(Number(l.rate)), discPct: zeroBlank(l.discPct),
      mrp: String(Number(l.mrp)), saleRate: String(Number(l.saleRate)),
      poLineId: l.poLineId ?? null, poNo: l.poLine?.order.docNo ?? null,
    }));
    setHeader(h);
    setLines(ls);
    setSaved({ id: p.id, docNo: p.docNo, status: p.status });
    setEditing(false);
    setSnapshot(JSON.stringify({ h, ls: ls.map(({ key, ...r }) => r) }));
  }, [id, isNew]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  useEffect(() => {
    if (isNew) setSnapshot(JSON.stringify({ h: header, ls: lines.map(({ key, ...r }) => r) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Receive" from a purchase order: /purchases/new?po=ID fills the supplier and what is still to come.
  const fromPo = isNew ? new URLSearchParams(location.search).get('po') : null;
  useEffect(() => {
    if (!fromPo) return;
    api<{ docNo: string; supplierId: number; lines: any[] }>(`/purchase-orders/${fromPo}/to-receive`)
      .then((t) => {
        setHeader((h) => ({ ...h, supplierId: t.supplierId, remarks: h.remarks || `Against ${t.docNo}` }));
        setLines([
          ...t.lines.map((l): Line => ({
            key: keySeq++, productId: l.productId, batchNo: '', expiryDate: '', mfgDate: '', qty: String(l.qty), freeQty: l.freeQty ? String(l.freeQty) : '',
            rate: String(l.rate), discPct: l.discPct ? String(l.discPct) : '', mrp: l.mrp ? String(l.mrp) : '', saleRate: l.saleRate ? String(l.saleRate) : '',
            poLineId: l.poLineId, poNo: t.docNo,
          })),
          blankLine(),
        ]);
        setNotice(`From ${t.docNo}: ${t.lines.length} item${t.lines.length === 1 ? '' : 's'} still to receive, at the ordered rates. Enter the supplier's invoice, batch numbers and expiry dates; change quantities to what actually arrived.`);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromPo]);

  const supplier = suppliers.find((s) => s.id === header.supplierId);
  const interState = isInterState(session!.company.stateCode, supplier?.stateCode);
  const filled = lines.filter((l) => l.productId);
  const productOf = (pid: number | null) => products.find((p) => p.id === pid);

  const calc = useMemo(
    () =>
      calculatePurchase({
        lines: lines.map((l) => {
          const p = productOf(l.productId);
          return { qty: n(l.qty), freeQty: n(l.freeQty), rate: n(l.rate), discPct: n(l.discPct), gstPct: p?.taxCode ? Number(p.taxCode.igst) : 0, cessPct: p?.taxCode ? Number(p.taxCode.cess) : 0 };
        }),
        cashDiscPct: n(header.cashDiscPct),
        isInterState: interState,
        freightAmount: n(header.freightAmount),
        otherCharges: n(header.otherCharges),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, header, interState, products],
  );
  const difference = Math.round((n(header.invoiceAmount) - calc.netAmount) * 100) / 100;
  const dirty = editing && JSON.stringify({ h: header, ls: lines.map(({ key, ...r }) => r) }) !== snapshot;
  const readOnly = !editing || saved?.status === 'CANCELLED';

  // "This vs last purchase" for the active row
  const activeProductId = lines[activeRow]?.productId;
  useEffect(() => {
    if (!activeProductId || activeProductId in last) return;
    api<LastPurchase | null>(`/purchases/last?productId=${activeProductId}${saved ? `&exclude=${saved.id}` : ''}`)
      .then((r) => setLast((m) => ({ ...m, [activeProductId]: r })))
      .catch(() => {});
  }, [activeProductId, last, saved]);

  const setH = (k: keyof Header, v: unknown) => setHeader((h) => ({ ...h, [k]: v }));
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pickProduct = (i: number, p: PickProduct) => {
    const prev = last[p.id];
    const expiry = p.shelfLifeDays ? isoDay(new Date(Date.parse(header.docDate) + p.shelfLifeDays * 86400000)) : '';
    setLine(i, {
      productId: p.id,
      mrp: lines[i].mrp || String(Number(prev?.mrp ?? p.mrp) || ''),
      saleRate: lines[i].saleRate || String(Number(prev?.saleRate ?? p.saleRate) || ''),
      rate: lines[i].rate || String(Number(prev?.rate ?? p.costRate) || ''),
      expiryDate: lines[i].expiryDate || expiry,
      // A different product is no longer the ordered one.
      ...(lines[i].productId && lines[i].productId !== p.id ? { poLineId: null, poNo: null } : {}),
    });
  };

  // Enter → next cell; past the last cell of the last row → new row
  const focusCell = (row: number, col: number) => {
    const go = () => {
      const el = gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${row}-${col}"]`);
      el?.focus();
      if (el && el.type !== 'date') el.select();
      return !!el;
    };
    // Focus synchronously when the cell exists (no keystroke is lost); a brand-new row needs one render first.
    if (!go()) setTimeout(go, 0);
  };
  const next = (row: number, col: number) => {
    if (col < COLS.length - 1) return focusCell(row, col + 1);
    if (row === lines.length - 1) {
      if (!lines[row].productId) return;
      setLines((ls) => [...ls, blankLine()]);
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
    setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((_, j) => j !== i)));
    setActiveRow((r) => Math.max(0, Math.min(r, lines.length - 2)));
  };

  const save = async () => {
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!header.supplierId) return setError('Select a supplier.');
    if (!filled.length) return setError('Add at least one item.');
    setBusy(true);
    try {
      const body = {
        ...header,
        lines: filled.map(({ key, ...l }) => l),
      };
      const res = saved
        ? await api<any>(`/purchases/${saved.id}`, { method: 'PUT', json: body })
        : await api<any>('/purchases', { method: 'POST', json: body });
      const msg = `Purchase ${res.docNo} saved · ${money(res.netAmount)} · stock updated for ${res.lines.length} item${res.lines.length === 1 ? '' : 's'}.`;
      if (!saved) navigate(`/purchases/${res.id}`, { replace: true, state: { notice: msg } });
      else {
        await load();
        setNotice(msg);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelPurchase = async () => {
    if (!saved || saved.status === 'CANCELLED') return;
    if (!window.confirm(`Cancel purchase ${saved.docNo}? Its stock will be removed. This cannot be undone.`)) return;
    try {
      await api(`/purchases/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`Purchase ${saved.docNo} cancelled and its stock removed.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const back = () => {
    if (dirty && !window.confirm('Leave without saving this purchase?')) return;
    navigate('/purchases');
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && saved.status !== 'CANCELLED') { e.preventDefault(); setEditing(true); }
      else if (e.key === 'F8' && !readOnly) { e.preventDefault(); removeRow(activeRow); }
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

  if (!rights?.canView) return <div className="page">You don't have access to purchases.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't enter purchases.</div>;

  const active = lines[activeRow];
  const activeProduct = productOf(active?.productId ?? null);
  const activeCalc = calc.lines[activeRow];
  const lastBuy = active?.productId ? last[active.productId] : undefined;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← Purchases</button>
          <h2>{saved ? `Purchase ${saved.docNo}` : 'New purchase'}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>
            {saved?.status === 'CANCELLED' ? 'Cancelled' : editing ? (saved ? 'Editing' : 'New') : 'View'}
          </span>
        </div>
        <div className="txn-fields">
          <Field label="Purchase date" req><input type="date" disabled={readOnly} value={header.docDate} onChange={(e) => setH('docDate', e.target.value)} /></Field>
          <Field label="Supplier" req wide>
            <select disabled={readOnly} value={header.supplierId ?? ''} autoFocus={isNew} onChange={(e) => {
              const s = suppliers.find((x) => x.id === Number(e.target.value));
              setHeader((h) => ({ ...h, supplierId: s?.id ?? null, billType: s?.billType ?? h.billType }));
            }}>
              <option value="">Select supplier…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.city ? ` · ${s.city}` : ''}</option>)}
            </select>
            {supplier && (
              <small className="muted">
                {supplier.gstin ? `GSTIN ${supplier.gstin}` : 'Unregistered'} · state {supplier.stateCode ?? '—'} ·{' '}
                <strong>{interState ? 'Inter-state: IGST' : 'Same state: CGST + SGST'}</strong>
              </small>
            )}
          </Field>
          <Field label="Supplier invoice no." req><input disabled={readOnly} value={header.supplierInvoiceNo} onChange={(e) => setH('supplierInvoiceNo', e.target.value)} /></Field>
          <Field label="Invoice date" req><input type="date" disabled={readOnly} value={header.supplierInvoiceDate} onChange={(e) => setH('supplierInvoiceDate', e.target.value)} /></Field>
          <Field label="Invoice amount" req hint="Total printed on the supplier's bill"><input className="num" inputMode="decimal" disabled={readOnly} value={header.invoiceAmount} onChange={(e) => setH('invoiceAmount', e.target.value)} /></Field>
          <Field label="Bill type">
            <select disabled={readOnly} value={header.billType} onChange={(e) => setH('billType', e.target.value)}>
              <option value="CREDIT">Credit</option>
              <option value="CASH">Cash</option>
            </select>
          </Field>
          {godowns.filter((g) => g.isActive).length > 1 && (
            <Field label="Receive into">
              <select disabled={readOnly} value={header.godownId ?? godowns.find((g) => g.isDefault)?.id ?? ''} onChange={(e) => setHeader((h) => ({ ...h, godownId: godowns.find((g) => g.id === Number(e.target.value))?.isDefault ? null : Number(e.target.value) }))}>
                {godowns.filter((g) => g.isActive || g.id === header.godownId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
          )}
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry" ref={gridRef}>
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th>
              <th style={{ minWidth: 220 }}>Product</th>
              <th>Batch</th>
              <th>Expiry</th>
              <th className="right">Qty</th>
              <th className="right">Free</th>
              <th className="right">P. rate</th>
              <th className="right">Disc %</th>
              <th className="right">MRP</th>
              <th className="right">S. rate</th>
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
              const inp = (col: number, field: keyof Line, opts: { num?: boolean; type?: string } = {}) => (
                <input
                  data-cell={`${i}-${col}`}
                  aria-label={`${COL_LABEL[col]}, row ${i + 1}`}
                  disabled={readOnly}
                  type={opts.type ?? 'text'}
                  className={opts.num ? 'num' : ''}
                  inputMode={opts.num ? 'decimal' : undefined}
                  value={l[field] as string}
                  onFocus={() => setActiveRow(i)}
                  onChange={(e) => setLine(i, { [field]: opts.type === 'date' ? e.target.value : e.target.value } as Partial<Line>)}
                  onKeyDown={cellKey(i, col)}
                />
              );
              const expiringSoon = l.expiryDate && Date.parse(l.expiryDate) - Date.parse(header.docDate) < 90 * 86400000;
              return (
                <tr key={l.key} className={i === activeRow ? 'active-row' : ''}>
                  <td className="muted">{i + 1}</td>
                  <td onFocus={() => setActiveRow(i)}>
                    <ProductPicker products={products} value={l.productId} disabled={readOnly} onPick={(pp) => pickProduct(i, pp)} onEnter={() => next(i, 0)} inputProps={{ 'data-cell': `${i}-0`, 'aria-label': `Product, row ${i + 1}` }} />
                    {l.poNo && <div className="price-note">📋 Against {l.poNo}</div>}
                  </td>
                  <td>{inp(1, 'batchNo')}</td>
                  <td className={expiringSoon ? 'warn-cell' : ''} title={expiringSoon ? 'Expires within 90 days' : undefined}>{inp(2, 'expiryDate', { type: 'date' })}</td>
                  <td>{inp(3, 'qty', { num: true })}</td>
                  <td>{inp(4, 'freeQty', { num: true })}</td>
                  <td>{inp(5, 'rate', { num: true })}</td>
                  <td>{inp(6, 'discPct', { num: true })}</td>
                  <td>{inp(7, 'mrp', { num: true })}</td>
                  <td>{inp(8, 'saleRate', { num: true })}</td>
                  <td className="right muted">{p?.taxCode ? Number(p.taxCode.igst) : ''}</td>
                  <td className="right">{l.productId ? money(c.taxableAmount) : ''}</td>
                  <td className="right">{l.productId ? money(c.cgstAmount + c.sgstAmount + c.igstAmount + c.cessAmount) : ''}</td>
                  <td className="right"><strong>{l.productId ? money(c.lineTotal) : ''}</strong></td>
                  <td>{!readOnly && <button className="link danger" title="Remove row (F8)" onClick={() => removeRow(i)}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!readOnly && (
          <button className="link" onClick={() => { setLines((ls) => [...ls, blankLine()]); focusCell(lines.length, 0); }}>+ Add row</button>
        )}
      </div>

      {activeProduct && activeCalc && (
        <div className="compare">
          <strong>{activeProduct.name}</strong>
          <span className="muted">HSN {activeProduct.hsnCode ?? '—'} · {activeProduct.taxCode?.name}</span>
          <table>
            <thead>
              <tr><th /><th>Qty</th><th>Free</th><th>Rate</th><th>Disc %</th><th>Cost/unit</th><th>MRP</th><th>S. rate</th><th>Margin on S. rate</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>This purchase</td>
                <td>{qtyFmt(active.qty)}</td><td>{qtyFmt(active.freeQty)}</td><td>{money(active.rate)}</td><td>{n(active.discPct)}</td>
                <td>{money(activeCalc.costRate)}</td><td>{money(active.mrp)}</td><td>{money(active.saleRate)}</td>
                <td>{marginPct(n(active.saleRate), activeCalc.costRate)}</td>
              </tr>
              <tr className="muted">
                <td>Last purchase</td>
                {lastBuy ? (
                  <>
                    <td>{qtyFmt(lastBuy.qty)}</td><td>{qtyFmt(lastBuy.freeQty)}</td>
                    <td className={rateDiffClass(n(active.rate), Number(lastBuy.rate))}>{money(lastBuy.rate)}</td>
                    <td>{Number(lastBuy.discPct)}</td><td>{money(lastBuy.costRate)}</td><td>{money(lastBuy.mrp)}</td><td>{money(lastBuy.saleRate)}</td>
                    <td>{marginPct(Number(lastBuy.saleRate), Number(lastBuy.costRate))}</td>
                  </>
                ) : (
                  <td colSpan={8}>{lastBuy === null ? 'First purchase of this product' : 'Loading…'}</td>
                )}
              </tr>
            </tbody>
          </table>
          {lastBuy && <span className="muted small">Last: {lastBuy.purchase.docNo} on {dateFmt(lastBuy.purchase.docDate)} from {lastBuy.purchase.supplier.name}, batch {lastBuy.batchNo}</span>}
          {lastBuy && n(active.rate) > Number(lastBuy.rate) && <span className="warn-text">Rate is higher than last time by {money(n(active.rate) - Number(lastBuy.rate))}.</span>}
        </div>
      )}

      <div className="txn-foot">
        <div className="foot-col">
          <Field label="Cash discount %"><input className="num" disabled={readOnly} value={header.cashDiscPct} onChange={(e) => setH('cashDiscPct', e.target.value)} /></Field>
          <Field label="Freight"><input className="num" disabled={readOnly} value={header.freightAmount} onChange={(e) => setH('freightAmount', e.target.value)} /></Field>
          <Field label="Other charges"><input className="num" disabled={readOnly} value={header.otherCharges} onChange={(e) => setH('otherCharges', e.target.value)} /></Field>
          <Field label="Remarks"><input disabled={readOnly} value={header.remarks} onChange={(e) => setH('remarks', e.target.value)} /></Field>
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
          <dt>Freight + other</dt><dd>{money(calc.freightAmount + calc.otherCharges)}</dd>
          <dt>Round off</dt><dd>{money(calc.roundOff)}</dd>
          <dt className="net">Net payable</dt><dd className="net">₹ {money(calc.netAmount)}</dd>
          <dt>Difference vs invoice</dt>
          <dd className={header.invoiceAmount === '' ? 'muted' : difference === 0 ? 'ok-text' : 'bad-text'}>
            {header.invoiceAmount === '' ? 'enter invoice amount' : difference === 0 ? '0.00 ✓ matches' : money(difference)}
          </dd>
        </dl>
      </div>

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && <button onClick={() => navigate(`/print/PURCHASE/${saved.id}`)}>Print</button>}
        {saved && !editing && saved.status !== 'CANCELLED' && rights.canEdit && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancelPurchase}>Cancel purchase</button>}
        <span className="grow" />
        {!readOnly && <span className="muted small">Enter = next cell · F8 = remove row</span>}
        <button className="primary" onClick={save} disabled={readOnly || busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

/** Label wraps the control, so screen readers announce it and clicking the label focuses the field. */
function Field({ label, req, wide, hint, children }: { label: string; req?: boolean; wide?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className={`field ${wide ? 'wide2' : ''}`}>
      <span className="flabel">{label}{req && <span className="req"> *</span>}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

function zeroBlank(v: unknown) {
  const x = Number(v);
  return x ? String(x) : '';
}

function marginPct(sale: number, cost: number) {
  if (!sale || !cost) return '—';
  return `${(((sale - cost) / sale) * 100).toFixed(1)}%`;
}

function rateDiffClass(now: number, before: number) {
  if (!now || !before || now === before) return '';
  return now > before ? 'bad-text' : 'ok-text';
}

function clampToYear(day: string, year: { startDate: string; endDate: string }) {
  const s = isoDay(year.startDate);
  const e = isoDay(year.endDate);
  return day < s ? s : day > e ? e : day;
}
