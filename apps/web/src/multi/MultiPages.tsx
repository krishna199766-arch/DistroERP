import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { BatchRow } from '../sales/BatchPopup';

interface Company { id: number; name: string; current: boolean; gstin: string | null }
interface Product { id: number; companyId: number; company: string; code: string; name: string; mrp: number; saleRate: number; gstPct: number; stock: number }
interface Line { k: number; productId: number | null; companyId: number | null; batchId: number | null; batches: BatchRow[]; qty: string; freeQty: string; rate: string; discPct: string }
let seq = 1;
const blank = (): Line => ({ k: seq++, productId: null, companyId: null, batchId: null, batches: [], qty: '', freeQty: '', rate: '', discPct: '' });
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Multi-company bill: one counter, items from every company in the billing group; saving makes one tax invoice
 * per company (each with its own number and GST). The customer is found in each company by link, GSTIN, mobile or
 * name, or copied over when allowed.
 */
export function MultiBillPage() {
  const rights = useAuth().rightsFor('inventory.multiBilling');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<{ id: number; code: string; name: string; city: string | null }[]>([]);
  const [docDate, setDocDate] = useState(todayIso());
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [billType, setBillType] = useState('CREDIT');
  const [copy, setCopy] = useState(false);
  const [map, setMap] = useState<{ companyId: number; company: string; party: { name: string; code: string } | null; how: string }[]>([]);
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [result, setResult] = useState<{ invoices: { companyId: number; company: string; id: number; docNo: string; net: number }[]; total: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ companies: Company[]; products: Product[] }>('/multi/products').then((r) => { setCompanies(r.companies); setProducts(r.products); }).catch((e) => setError(e.message));
    api<any[]>('/sales/customers').then(setCustomers).catch(() => {});
  }, []);
  useEffect(() => {
    if (!customerId) return setMap([]);
    api<typeof map>(`/multi/customers/${customerId}/map`).then(setMap).catch(() => setMap([]));
  }, [customerId, result]);
  useEffect(() => { if (lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]); }, [lines]);

  const setLine = (k: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const pick = async (l: Line, p: Product) => {
    setLine(l.k, { productId: p.id, companyId: p.companyId, rate: String(p.saleRate || ''), batchId: null, batches: [] });
    const bs = (await api<BatchRow[]>(`/multi/batches?productId=${p.id}`)).filter((b) => b.qty > 0 && (!b.expiryDate || b.expiryDate.slice(0, 10) > docDate));
    setLine(l.k, { batches: bs, batchId: bs[0]?.batchId ?? null, rate: String(Number(bs[0]?.saleRate) || p.saleRate || '') });
  };
  const filled = lines.filter((l) => l.productId && l.batchId);
  const byCompany = useMemo(() => {
    const m = new Map<number, { taxable: number; tax: number; lines: number }>();
    for (const l of filled) {
      const p = products.find((x) => x.id === l.productId)!;
      const taxable = r2(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100));
      const v = m.get(l.companyId!) ?? { taxable: 0, tax: 0, lines: 0 };
      v.taxable = r2(v.taxable + taxable); v.tax = r2(v.tax + taxable * p.gstPct / 100); v.lines++;
      m.set(l.companyId!, v);
    }
    return m;
  }, [filled, products]);

  const save = async (acceptCreditWarning = false) => {
    setError(''); setResult(null);
    if (!customerId) return setError('Select a customer.');
    if (!filled.length) return setError('Add at least one item.');
    setBusy(true);
    try {
      const r = await api<any>('/multi/bill', { method: 'POST', json: { docDate, customerId, billType, acceptCreditWarning, createMissingCustomers: copy, lines: filled.map((l) => ({ companyId: l.companyId, productId: l.productId, batchId: l.batchId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })) } });
      setResult(r);
      setLines([blank()]);
      api<{ companies: Company[]; products: Product[] }>('/multi/products').then((x) => setProducts(x.products)).catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CREDIT_WARNING' && window.confirm(`Credit warning\n\n${e.message}\n\nSave anyway?`)) { setBusy(false); return save(true); }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!rights?.canView) return <div className="page">You don't have access to multi-company billing.</div>;
  if (companies.length && companies.length < 2) return <div className="page"><h2>Multi-company bill</h2><p>This company has no sister companies yet. Set one up in Master → Company profile → Sister companies, or give both the same billing group.</p></div>;
  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head"><h2>Multi-company bill</h2><span className="muted small">{companies.map((c) => c.name).join(' + ')}</span></div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">Bill date</span><input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <div className="field wide2"><span className="flabel">Customer <span className="req">*</span></span>
            <TypeAhead items={customers} value={customerId} getId={(c) => c.id} getLabel={(c) => c.name} getSearch={(c) => `${c.code} ${c.city ?? ''}`} placeholder="Type name or code" autoFocus inputProps={{ 'aria-label': 'Customer' }} onPick={(c) => setCustomerId(c.id)} />
          </div>
          <label className="field"><span className="flabel">Bill type</span><select value={billType} onChange={(e) => setBillType(e.target.value)}><option value="CREDIT">Credit</option><option value="CASH">Cash</option></select></label>
          <label className="check"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Add the customer to the other companies if missing</label>
        </div>
        {map.length > 0 && (
          <p className="small">{map.map((m) => <span key={m.companyId} className={m.party ? '' : 'warn-text'}>{m.company}: {m.party ? `${m.party.name} (${m.party.code}${m.how !== 'this company' ? `, found by ${m.how}` : ''})` : 'not a customer there'}{' · '}</span>)}</p>
        )}
      </div>
      <div className="txn-grid">
        <table className="grid entry">
          <thead><tr><th>#</th><th>Product</th><th>Company</th><th style={{ width: 230 }}>Batch</th><th className="right" style={{ width: 80 }}>Qty</th><th className="right" style={{ width: 70 }}>Free</th><th className="right" style={{ width: 90 }}>Rate</th><th className="right" style={{ width: 70 }}>Disc %</th><th className="right">Taxable</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const last = i === lines.length - 1 && !l.productId;
              const p = products.find((x) => x.id === l.productId);
              const cell = (f: 'qty' | 'freeQty' | 'rate' | 'discPct') => <input className="num" aria-label={`${f} ${i + 1}`} disabled={last} value={l[f]} onChange={(e) => setLine(l.k, { [f]: e.target.value })} />;
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td><TypeAhead items={products} value={l.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => `${x.code} ${x.company}`} renderItem={(x) => (<><span>{x.name}</span><span className="muted small">{x.company} · stock {qtyFmt(x.stock)} · GST {x.gstPct}%</span></>)} placeholder={last ? 'Add a product…' : ''} inputProps={{ 'aria-label': `Product ${i + 1}` }} onPick={(x) => pick(l, x)} /></td>
                  <td className="muted small">{p?.company ?? ''}</td>
                  <td>{l.batches.length ? <select aria-label={`Batch ${i + 1}`} value={l.batchId ?? ''} onChange={(e) => setLine(l.k, { batchId: Number(e.target.value) })}>{l.batches.map((b) => <option key={b.batchId} value={b.batchId}>{b.batchNo} · {qtyFmt(b.qty)}</option>)}</select> : l.productId ? <span className="bad-text small">No stock</span> : null}</td>
                  <td>{cell('qty')}</td><td>{cell('freeQty')}</td><td>{cell('rate')}</td><td>{cell('discPct')}</td>
                  <td className="right">{last ? '' : money(r2(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100)))}</td>
                  <td>{!last && <button className="link" aria-label={`Remove ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="voucher-foot">
        <table className="grid compact" style={{ maxWidth: 520 }}>
          <thead><tr><th>Invoice for</th><th className="right">Items</th><th className="right">Taxable</th><th className="right">GST (approx.)</th></tr></thead>
          <tbody>{[...byCompany.entries()].map(([cid, v]) => <tr key={cid}><td>{companies.find((c) => c.id === cid)?.name}</td><td className="right">{v.lines}</td><td className="right">{money(v.taxable)}</td><td className="right">{money(v.tax)}</td></tr>)}</tbody>
        </table>
        <p className="muted small">Each company's invoice is worked out (GST, rounding, credit limit) by that company's own rules when saved.</p>
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {result && (
        <div className="notice" role="status">
          Saved {result.invoices.length} invoice(s), ₹ {money(result.total)}: {result.invoices.map((iv) => <span key={iv.id}> {iv.company} <Link to={`/print/SALE/${iv.id}`}>{iv.docNo}</Link> ₹ {money(iv.net)};</span>)}
          <div className="small muted">Invoices of another company open after switching to it (status bar).</div>
        </div>
      )}
      <div className="toolbar"><span className="grow" /><button className="primary" disabled={busy || !rights.canAdd} onClick={() => save()}>Save {byCompany.size > 1 ? `${byCompany.size} invoices` : 'invoice'}</button></div>
    </div>
  );
}

/** GST of every company in the billing group, side by side, for a period. */
export function GroupGstPage() {
  const { session } = useAuth();
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(isoDay(session!.year.endDate));
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/multi/gst-summary?${new URLSearchParams({ from, to })}`).then(setData).catch((e) => setError(e.message)); }, [from, to]);
  return (
    <div className="page">
      <div className="form-head"><h2>GST summary — all companies</h2>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <span className="grow" /><button onClick={() => window.print()}>Print</button>
      </div>
      {error && <div className="error">{error}</div>}
      {data && (
        <table className="grid">
          <thead><tr><th>Company</th><th>GSTIN</th><th className="right">Bills</th><th className="right">Sales</th><th className="right">Outward taxable</th><th className="right">Output GST</th><th className="right">Inward taxable</th><th className="right">Input GST (ITC)</th><th className="right">Net payable</th></tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.companyId}><td>{r.company}</td><td className="muted">{r.gstin ?? ''}</td><td className="right">{r.bills}</td><td className="right">{money(r.sales)}</td><td className="right">{money(r.outTaxable)}</td><td className="right">{money(r.outTax)}</td><td className="right">{money(r.inTaxable)}</td><td className="right">{money(r.inTax)}</td><td className={`right ${r.net < 0 ? 'ok-text' : ''}`}>{money(r.net)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={2}>All companies</td><td className="right">{data.total.bills}</td><td className="right">{money(data.total.sales)}</td><td className="right">{money(data.total.outTaxable)}</td><td className="right">{money(data.total.outTax)}</td><td className="right">{money(data.total.inTaxable)}</td><td className="right">{money(data.total.inTax)}</td><td className="right"><strong>{money(data.total.net)}</strong></td></tr></tfoot>
        </table>
      )}
      <p className="muted small">Each company files its own returns under its own GSTIN; this is a combined view. A negative net is input credit carried forward. Detailed GSTR-1 / 3B per company: switch to it and open Reports → GST.</p>
    </div>
  );
}
