import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { BatchRow } from '../sales/BatchPopup';

interface Product { id: number; code: string; name: string; uom?: string }
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));

// ───────────── BOM ─────────────

export function BomList() {
  const navigate = useNavigate();
  const rights = useAuth().rightsFor('master.bom');
  const [rows, setRows] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => api<any[]>(`/production/boms?q=${encodeURIComponent(q)}`).then(setRows).catch(() => setRows([])), 200);
    return () => clearTimeout(t);
  }, [q]);
  if (!rights?.canView) return <div className="page">You don't have access to BOMs.</div>;
  return (
    <div className="page">
      <div className="form-head">
        <h2>BOM (recipes)</h2>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate('/production/boms/new')}>New BOM</button>}
      </div>
      <div className="filters"><input className="search" placeholder="Search code, name or product" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
      <table className="grid">
        <thead><tr><th>Code</th><th>Name</th><th>Makes</th><th className="right">Output / run</th><th className="right">Materials</th><th className="right">Labour + overhead</th><th>QC</th><th>Status</th></tr></thead>
        <tbody>
          {(rows ?? []).map((b) => (
            <tr key={b.id} className={b.isActive ? '' : 'inactive'} onClick={() => navigate(`/production/boms/${b.id}`)}>
              <td>{b.code}</td><td>{b.name}</td><td>{b.product.name}</td><td className="right">{qtyFmt(b.outputQty)} {b.product.uom}</td><td className="right">{b.items}</td>
              <td className="right">{money(n(b.labourCost) + n(b.overheadCost))}</td><td>{b.qcRequired ? 'Yes' : 'No'}</td><td>{b.isActive ? 'Active' : 'Inactive'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows && !rows.length && <div className="empty">No BOMs yet. A BOM says what one production run of a finished product uses.</div>}
    </div>
  );
}

interface BLine { k: number; productId: number | null; qty: string; scrapPct: string }
let seq = 1;
const blank = (): BLine => ({ k: seq++, productId: null, qty: '', scrapPct: '' });

export function BomEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const { rightsFor } = useAuth();
  const rights = rightsFor('master.bom');
  const canPlan = !!rightsFor('inventory.production')?.canAdd;
  const [products, setProducts] = useState<Product[]>([]);
  const [head, setHead] = useState({ code: '', name: '', productId: null as number | null, outputQty: '1', labourCost: '', overheadCost: '', qcRequired: true, isActive: true, remarks: '' });
  const [lines, setLines] = useState<BLine[]>([blank()]);
  const [std, setStd] = useState<{ material: number; total: number; perUnit: number } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { api<Product[]>('/masters/products/lookup').then((r: any) => setProducts(r.map((x: any) => ({ id: x.id, code: x.code ?? '', name: x.label ?? x.name })))).catch(() => {}); }, []);
  const load = useCallback(async () => {
    if (isNew) return;
    const b = await api<any>(`/production/boms/${id}`);
    setHead({ code: b.code, name: b.name, productId: b.productId, outputQty: String(Number(b.outputQty)), labourCost: Number(b.labourCost) ? String(Number(b.labourCost)) : '', overheadCost: Number(b.overheadCost) ? String(Number(b.overheadCost)) : '', qcRequired: b.qcRequired, isActive: b.isActive, remarks: b.remarks ?? '' });
    setLines([...b.lines.map((l: any) => ({ k: seq++, productId: l.productId, qty: String(Number(l.qty)), scrapPct: Number(l.scrapPct) ? String(Number(l.scrapPct)) : '' })), blank()]);
    setStd(b.standard);
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => { if (lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]); }, [lines]);

  const save = async () => {
    setError(''); setNotice('');
    const body = { ...head, lines: lines.filter((l) => l.productId).map((l) => ({ productId: l.productId, qty: l.qty, scrapPct: l.scrapPct })) };
    try {
      const b = isNew ? await api<any>('/production/boms', { method: 'POST', json: body }) : await api<any>(`/production/boms/${id}`, { method: 'PUT', json: body });
      if (isNew) navigate(`/production/boms/${b.id}`, { replace: true });
      else { await load(); setNotice(`BOM ${b.code} saved · standard cost ₹ ${money(b.standard.perUnit)} per unit.`); }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!rights?.canView) return <div className="page">You don't have access to BOMs.</div>;
  const canSave = isNew ? rights.canAdd : rights.canEdit;
  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head"><button className="link" onClick={() => navigate('/production/boms')}>← BOMs</button><h2>{isNew ? 'New BOM' : `BOM ${head.code}`}</h2></div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">Code</span><input value={head.code} onChange={(e) => setHead({ ...head, code: e.target.value.toUpperCase() })} placeholder="auto" /></label>
          <label className="field wide2"><span className="flabel">Name <span className="req">*</span></span><input value={head.name} onChange={(e) => setHead({ ...head, name: e.target.value })} autoFocus={isNew} /></label>
          <div className="field wide2"><span className="flabel">Finished product <span className="req">*</span></span>
            <TypeAhead items={products} value={head.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => x.code} placeholder="Product made" inputProps={{ 'aria-label': 'Finished product' }} onPick={(x) => setHead({ ...head, productId: x.id, name: head.name || x.name })} />
          </div>
          <label className="field"><span className="flabel">Output per run</span><input className="num" value={head.outputQty} onChange={(e) => setHead({ ...head, outputQty: e.target.value })} /></label>
          <label className="field"><span className="flabel">Labour / run (₹)</span><input className="num" value={head.labourCost} onChange={(e) => setHead({ ...head, labourCost: e.target.value })} /></label>
          <label className="field"><span className="flabel">Overhead / run (₹)</span><input className="num" value={head.overheadCost} onChange={(e) => setHead({ ...head, overheadCost: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={head.qcRequired} onChange={(e) => setHead({ ...head, qcRequired: e.target.checked })} /> QC check on finished goods</label>
          <label className="check"><input type="checkbox" checked={head.isActive} onChange={(e) => setHead({ ...head, isActive: e.target.checked })} /> Active</label>
        </div>
      </div>
      <div className="txn-grid">
        <table className="grid entry">
          <thead><tr><th>#</th><th>Material</th><th className="right" style={{ width: 120 }}>Qty per run</th><th className="right" style={{ width: 100 }}>Scrap %</th><th style={{ width: 32 }} /></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const last = i === lines.length - 1 && !l.productId;
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td><TypeAhead items={products} value={l.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => x.code} placeholder={last ? 'Add a material…' : ''} inputProps={{ 'aria-label': `Material ${i + 1}` }} onPick={(x) => setLines((ls) => ls.map((y) => (y.k === l.k ? { ...y, productId: x.id } : y)))} /></td>
                  <td><input className="num" aria-label={`Qty ${i + 1}`} disabled={last} value={l.qty} onChange={(e) => setLines((ls) => ls.map((y) => (y.k === l.k ? { ...y, qty: e.target.value } : y)))} /></td>
                  <td><input className="num" aria-label={`Scrap ${i + 1}`} disabled={last} value={l.scrapPct} onChange={(e) => setLines((ls) => ls.map((y) => (y.k === l.k ? { ...y, scrapPct: e.target.value } : y)))} /></td>
                  <td>{!last && <button className="link" aria-label={`Remove ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {std && <p className="small">Standard cost at today's stock cost: materials ₹ {money(std.material)} + labour &amp; overhead = ₹ {money(std.total)} per run, <strong>₹ {money(std.perUnit)} per unit</strong>.</p>}
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <button onClick={() => navigate('/production/boms')}>Back</button>
        {!isNew && canPlan && <button onClick={() => navigate(`/production/new?bom=${id}`)}>Plan production</button>}
        <span className="grow" />
        {canSave && <button className="primary" onClick={save}>Save BOM</button>}
      </div>
    </div>
  );
}

// ───────────── production runs ─────────────

const STATUS: Record<string, { label: string; cls: string }> = { PLANNED: { label: 'Planned', cls: 'warn-text' }, COMPLETED: { label: 'Completed', cls: '' }, CANCELLED: { label: 'Cancelled', cls: 'muted' } };
const QC: Record<string, string> = { PENDING: '', PASSED: 'QC passed', PARTIAL: 'Part rejected', FAILED: 'QC failed' };

export function ProductionList() {
  const navigate = useNavigate();
  const rights = useAuth().rightsFor('inventory.production');
  const [rows, setRows] = useState<any[] | null>(null);
  const [status, setStatus] = useState('');
  useEffect(() => { api<any[]>(`/production${status ? `?status=${status}` : ''}`).then(setRows).catch(() => setRows([])); }, [status]);
  if (!rights?.canView) return <div className="page">You don't have access to production.</div>;
  return (
    <div className="page">
      <div className="form-head">
        <h2>Production</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          {[['', 'All'], ['PLANNED', 'Planned'], ['COMPLETED', 'Completed']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={status === k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}
        </div>
        <span className="grow" />
        <Link to="/production/boms">BOMs</Link>
        {rights.canAdd && <button className="primary" onClick={() => navigate('/production/new')}>Plan production</button>}
      </div>
      <table className="grid">
        <thead><tr><th>Date</th><th>No.</th><th>Product</th><th>Batch</th><th className="right">Planned</th><th className="right">Made</th><th className="right">Rejected</th><th className="right">Cost / unit</th><th>QC</th><th>Status</th></tr></thead>
        <tbody>
          {(rows ?? []).map((p) => (
            <tr key={p.id} className={p.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/production/${p.id}`)}>
              <td className="nowrap">{dateFmt(p.docDate)}</td><td className="nowrap">{p.docNo}</td><td>{p.productName}</td><td>{p.batchNo ?? ''}</td>
              <td className="right">{qtyFmt(p.plannedQty)}</td><td className="right">{n(p.producedQty) ? qtyFmt(p.producedQty) : ''}</td><td className="right">{n(p.rejectedQty) ? qtyFmt(p.rejectedQty) : ''}</td>
              <td className="right">{n(p.unitCost) ? money(p.unitCost) : ''}</td><td>{QC[p.qcStatus]}</td><td className={STATUS[p.status]?.cls}>{STATUS[p.status]?.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows && !rows.length && <div className="empty">No production yet.</div>}
    </div>
  );
}

interface Use { k: number; productId: number; name: string; batchId: number | null; batches: BatchRow[]; qty: string; need: number }

export function ProductionEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const rights = useAuth().rightsFor('inventory.production');
  const [boms, setBoms] = useState<any[]>([]);
  const [plan, setPlan] = useState({ docDate: todayIso(), bomId: Number(new URLSearchParams(location.search).get('bom')) || null as number | null, plannedQty: '', remarks: '' });
  const [req, setReq] = useState<any>(null);
  const [p, setP] = useState<any>(null);
  const [done, setDone] = useState({ producedQty: '', rejectedQty: '', batchNo: '', expiryDate: '', mrp: '', saleRate: '', qcNote: '', labourCost: '', overheadCost: '' });
  const [uses, setUses] = useState<Use[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api<any[]>('/production/boms').then((b) => setBoms(b.filter((x) => x.isActive))).catch(() => {}); }, []);
  const load = useCallback(async () => {
    if (isNew) return;
    const r = await api<any>(`/production/${id}`);
    setP(r);
    if (r.status === 'PLANNED') {
      const q = await api<any>(`/production/boms/${r.bomId}/requirement?qty=${n(r.plannedQty)}${r.godownId ? `&godownId=${r.godownId}` : ''}`);
      // Suggested consumption: the standard need, earliest expiry first.
      const list: Use[] = [];
      for (const m of q.lines) {
        let left = m.need;
        for (const b of m.batches as BatchRow[]) {
          if (left <= 0) break;
          const take = Math.min(left, b.qty);
          list.push({ k: seq++, productId: m.productId, name: m.name, batchId: b.batchId, batches: m.batches, qty: String(Math.round(take * 1000) / 1000), need: m.need });
          left -= take;
        }
        if (left > 0.0005 || !m.batches.length) list.push({ k: seq++, productId: m.productId, name: m.name, batchId: null, batches: m.batches, qty: left > 0 ? String(Math.round(left * 1000) / 1000) : '', need: m.need });
      }
      setUses(list);
      setDone((d) => ({ ...d, producedQty: d.producedQty || String(n(r.plannedQty)), batchNo: d.batchNo || `${r.docNo.split('/').pop()}`, labourCost: d.labourCost || String(n(r.labourCost)), overheadCost: d.overheadCost || String(n(r.overheadCost)) }));
    }
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => {
    if (!isNew || !plan.bomId || !(n(plan.plannedQty) > 0)) return setReq(null);
    const t = setTimeout(() => api<any>(`/production/boms/${plan.bomId}/requirement?qty=${n(plan.plannedQty)}`).then(setReq).catch(() => setReq(null)), 250);
    return () => clearTimeout(t);
  }, [isNew, plan.bomId, plan.plannedQty]);

  const run = async (fn: () => Promise<any>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  if (!rights?.canView) return <div className="page">You don't have access to production.</div>;

  if (isNew) {
    return (
      <div className="txn">
        <div className="txn-head">
          <div className="form-head"><button className="link" onClick={() => navigate('/production')}>← Production</button><h2>Plan production</h2></div>
          <div className="voucher-head">
            <label className="field"><span className="flabel">Date</span><input type="date" value={plan.docDate} onChange={(e) => setPlan({ ...plan, docDate: e.target.value })} /></label>
            <label className="field wide2"><span className="flabel">BOM <span className="req">*</span></span>
              <select value={plan.bomId ?? ''} onChange={(e) => setPlan({ ...plan, bomId: Number(e.target.value) || null })}><option value="">Choose…</option>{boms.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name} → {b.product.name}</option>)}</select>
            </label>
            <label className="field"><span className="flabel">Quantity to make <span className="req">*</span></span><input className="num" value={plan.plannedQty} onChange={(e) => setPlan({ ...plan, plannedQty: e.target.value })} autoFocus /></label>
            <label className="field wide2"><span className="flabel">Remarks</span><input value={plan.remarks} onChange={(e) => setPlan({ ...plan, remarks: e.target.value })} /></label>
          </div>
        </div>
        {req && (
          <div className="txn-grid">
            <table className="grid">
              <thead><tr><th>Material</th><th className="right">Needed</th><th className="right">In stock</th><th className="right">Short</th></tr></thead>
              <tbody>{req.lines.map((l: any) => <tr key={l.productId}><td>{l.name}</td><td className="right">{qtyFmt(l.need)} {l.uom}</td><td className="right">{qtyFmt(l.stock)}</td><td className={`right ${l.short ? 'bad-text' : 'muted'}`}>{l.short ? qtyFmt(l.short) : '—'}</td></tr>)}</tbody>
            </table>
            <p className="small">Standard cost: ₹ {money(req.standard.perUnit)} per unit, ₹ {money(req.standard.total)} for the run.</p>
          </div>
        )}
        {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
        <div className="toolbar"><button onClick={() => navigate('/production')}>Back</button><span className="grow" />
          <button className="primary" disabled={busy || !rights.canAdd} onClick={() => run(async () => { const r = await api<any>('/production', { method: 'POST', json: plan }); navigate(`/production/${r.id}`, { replace: true, state: { notice: `${r.docNo} planned. Complete it when the goods are made.` } }); })}>Plan</button>
        </div>
      </div>
    );
  }
  if (!p) return <div className="page">{error || 'Loading…'}</div>;
  const planned = p.status === 'PLANNED';
  const setUse = (k: number, patch: Partial<Use>) => setUses((u) => u.map((x) => (x.k === k ? { ...x, ...patch } : x)));

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={() => navigate('/production')}>← Production</button>
          <h2>{p.docNo} · {p.product.name}</h2>
          <span className={`mode ${p.status === 'CANCELLED' ? 'mode-cancel' : ''}`}>{STATUS[p.status]?.label}{p.status === 'COMPLETED' ? ` · ${QC[p.qcStatus]}` : ''}</span>
        </div>
        <p className="small">{dateFmt(p.docDate)} · BOM {p.bom?.code} · planned {qtyFmt(p.plannedQty)} {p.product.uom}{p.remarks ? ` · ${p.remarks}` : ''}</p>
        {planned && (
          <div className="voucher-head">
            <label className="field"><span className="flabel">Made, passed QC <span className="req">*</span></span><input className="num" value={done.producedQty} onChange={(e) => setDone({ ...done, producedQty: e.target.value })} /></label>
            <label className="field"><span className="flabel">Rejected in QC</span><input className="num" value={done.rejectedQty} onChange={(e) => setDone({ ...done, rejectedQty: e.target.value })} /></label>
            <label className="field wide2"><span className="flabel">QC note{n(done.rejectedQty) > 0 ? ' *' : ''}</span><input value={done.qcNote} onChange={(e) => setDone({ ...done, qcNote: e.target.value })} placeholder="e.g. leaking packs, under weight" /></label>
            <label className="field"><span className="flabel">Batch no. <span className="req">*</span></span><input value={done.batchNo} onChange={(e) => setDone({ ...done, batchNo: e.target.value.toUpperCase() })} /></label>
            <label className="field"><span className="flabel">Expiry</span><input type="date" value={done.expiryDate} onChange={(e) => setDone({ ...done, expiryDate: e.target.value })} /></label>
            <label className="field"><span className="flabel">MRP</span><input className="num" value={done.mrp} onChange={(e) => setDone({ ...done, mrp: e.target.value })} /></label>
            <label className="field"><span className="flabel">Sale rate</span><input className="num" value={done.saleRate} onChange={(e) => setDone({ ...done, saleRate: e.target.value })} /></label>
            <label className="field"><span className="flabel">Labour (₹)</span><input className="num" value={done.labourCost} onChange={(e) => setDone({ ...done, labourCost: e.target.value })} /></label>
            <label className="field"><span className="flabel">Overhead (₹)</span><input className="num" value={done.overheadCost} onChange={(e) => setDone({ ...done, overheadCost: e.target.value })} /></label>
          </div>
        )}
      </div>
      <div className="txn-grid">
        {planned ? (
          <table className="grid entry">
            <thead><tr><th>Material</th><th className="right">Standard</th><th style={{ width: 260 }}>Batch</th><th className="right" style={{ width: 110 }}>Used</th></tr></thead>
            <tbody>
              {uses.map((u) => (
                <tr key={u.k}>
                  <td>{u.name}</td><td className="right muted">{qtyFmt(u.need)}</td>
                  <td>
                    <select aria-label={`Batch of ${u.name}`} value={u.batchId ?? ''} onChange={(e) => setUse(u.k, { batchId: Number(e.target.value) || null })}>
                      <option value="">{u.batches.length ? 'Choose…' : 'No stock'}</option>
                      {u.batches.map((b) => <option key={b.batchId} value={b.batchId}>{b.batchNo} · {qtyFmt(b.qty)} in stock{b.expiryDate ? ` · exp ${dateFmt(b.expiryDate)}` : ''}</option>)}
                    </select>
                  </td>
                  <td><input className="num" aria-label={`Used of ${u.name}`} value={u.qty} onChange={(e) => setUse(u.k, { qty: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="grid">
            <thead><tr><th>Material</th><th className="right">Standard</th><th className="right">Used</th><th className="right">Over / under</th><th className="right">Variance %</th><th className="right">Value used</th><th className="right">Variance value</th></tr></thead>
            <tbody>
              {p.variance.map((v: any) => (
                <tr key={v.productId}>
                  <td>{v.name}</td><td className="right">{qtyFmt(v.standardQty)}</td><td className="right">{qtyFmt(v.actualQty)}</td>
                  <td className={`right ${v.diffQty > 0 ? 'bad-text' : v.diffQty < 0 ? 'ok-text' : 'muted'}`}>{v.diffQty ? `${v.diffQty > 0 ? '+' : ''}${qtyFmt(v.diffQty)}` : '—'}</td>
                  <td className="right">{v.diffPct ? `${v.diffPct}%` : ''}</td><td className="right">{money(v.value)}</td><td className="right">{v.diffValue ? money(v.diffValue) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {p.status === 'COMPLETED' && (
        <div className="voucher-foot">
          <dl className="totals">
            <dt>Made (passed)</dt><dd>{qtyFmt(p.producedQty)} · batch {p.batchNo}</dd>
            {n(p.rejectedQty) > 0 && <><dt>Rejected (to damage godown)</dt><dd>{qtyFmt(p.rejectedQty)}</dd></>}
            <dt>Materials</dt><dd>₹ {money(p.materialCost)}</dd>
            <dt>Labour + overhead</dt><dd>₹ {money(n(p.labourCost) + n(p.overheadCost))}</dd>
            <dt className="net">Cost per unit</dt><dd className="net">₹ {money(p.unitCost)}</dd>
          </dl>
          {p.qcNote && <p className="small">QC: {p.qcNote}</p>}
        </div>
      )}
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <button onClick={() => navigate('/production')}>Back</button>
        {p.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" disabled={busy} onClick={() => window.confirm(`Cancel ${p.docNo}?${p.status === 'COMPLETED' ? ' Materials come back and the finished goods go out of stock.' : ''}`) && run(async () => { await api(`/production/${p.id}/cancel`, { method: 'POST' }); await load(); setNotice(`${p.docNo} cancelled.`); })}>Cancel</button>}
        <span className="grow" />
        {planned && rights.canEdit && (
          <button className="primary" disabled={busy} onClick={() => run(async () => {
            await api(`/production/${p.id}/complete`, { method: 'POST', json: { ...done, lines: uses.filter((u) => u.batchId && n(u.qty) > 0).map((u) => ({ productId: u.productId, batchId: u.batchId, actualQty: u.qty })) } });
            await load();
            setNotice(`${p.docNo} completed: finished goods in stock, materials used.`);
          })}>Complete &amp; QC</button>
        )}
      </div>
    </div>
  );
}
