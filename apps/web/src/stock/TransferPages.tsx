import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { BatchRow } from '../sales/BatchPopup';

export interface Godown { id: number; code: string; name: string; kind: string; isSaleable: boolean; isActive: boolean; isDefault: boolean }
interface Product { id: number; code: string; name: string }
const MENU = 'inventory.stockTransfer';
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));

interface Row { id: number; docNo: string; docDate: string; status: string; reason: string | null; fromGodown: string; toGodown: string; items: number; qty: number; value: number }

/** Godown transfers register. F3 new. */
export function TransferList() {
  const navigate = useNavigate();
  const rights = useAuth().rightsFor(MENU);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const t = setTimeout(() => api<Row[]>(`/stock-transfers?${new URLSearchParams({ q })}`).then(setRows).catch((e) => setError(e.message)), 200);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate('/stock-transfers/new'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);
  if (!rights?.canView) return <div className="page">You don't have access to godown transfers.</div>;
  return (
    <div className="page">
      <div className="form-head">
        <h2>Godown transfers</h2>
        <span className="grow" />
        {rights.canAdd && <button onClick={() => navigate('/stock-transfers/new?expired=1')} title="Move expired and near-expiry saleable stock into the damage godown">Move expired stock</button>}
        {rights.canAdd && <button className="primary" onClick={() => navigate('/stock-transfers/new')}><kbd>F3</kbd> New transfer</button>}
      </div>
      <div className="filters"><input className="search" placeholder="Search transfer no. or reason" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead><tr><th>Date</th><th>Transfer</th><th>From</th><th>To</th><th>Reason</th><th className="right">Items</th><th className="right">Qty</th><th className="right">Value at cost</th><th>Status</th></tr></thead>
        <tbody>
          {(rows ?? []).map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/stock-transfers/${r.id}`)}>
              <td className="nowrap">{dateFmt(r.docDate)}</td><td className="nowrap">{r.docNo}</td><td>{r.fromGodown}</td><td>{r.toGodown}</td>
              <td className="muted">{r.reason ?? ''}</td><td className="right">{r.items}</td><td className="right">{qtyFmt(r.qty)}</td><td className="right">{money(r.value)}</td>
              <td className={r.status === 'CANCELLED' ? 'muted' : ''}>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows && !error && <div className="empty">Loading…</div>}
      {rows && !rows.length && <div className="empty">{q ? 'No transfers match.' : 'No godown transfers yet.'}{rights.canAdd && !q && <button className="link" onClick={() => navigate('/stock-transfers/new')}>New transfer (F3)</button>}</div>}
    </div>
  );
}

interface TLine { k: number; productId: number | null; batchId: number | null; batches: BatchRow[]; batchNo: string; expiryDate: string | null; qty: string; costRate: number }
let seq = 1;
const blank = (): TLine => ({ k: seq++, productId: null, batchId: null, batches: [], batchNo: '', expiryDate: null, qty: '', costRate: 0 });

/**
 * Godown transfer: stock moves from one godown to another at cost. "Move expired stock" (?expired=1) fills in
 * every expired / near-expiry saleable batch for the damage godown. F2 save · Esc back.
 */
export function TransferEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const rights = useAuth().rightsFor(MENU);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [docDate, setDocDate] = useState(todayIso());
  const [fromId, setFromId] = useState<number | null>(null);
  const [toId, setToId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<TLine[]>([blank()]);
  const [saved, setSaved] = useState<any>(null);
  const [days, setDays] = useState('0');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const expired = isNew && new URLSearchParams(location.search).get('expired') === '1';

  useEffect(() => {
    api<Godown[]>('/stock/godowns').then((g) => {
      setGodowns(g);
      if (isNew) {
        setFromId(g.find((x) => x.isDefault)?.id ?? null);
        setToId(expired ? g.find((x) => x.kind === 'DAMAGE' && x.isActive)?.id ?? null : g.find((x) => !x.isDefault && x.isActive)?.id ?? null);
      }
    }).catch((e) => setError(e.message));
    api<Product[]>('/sales/products').then(setProducts).catch(() => {});
    if (expired) setReason('Expired / near expiry');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (isNew) return;
    api<any>(`/stock-transfers/${id}`).then(setSaved).catch((e) => setError(e.message));
  }, [id, isNew]);

  const loadExpired = async () => {
    setError('');
    try {
      const rows = await api<any[]>(`/stock-transfers/expiry-candidates?days=${n(days)}${fromId ? `&godownId=${fromId}` : ''}`);
      setLines([
        ...rows.map((r): TLine => ({ k: seq++, productId: r.productId, batchId: r.batchId, batches: [], batchNo: r.batchNo, expiryDate: r.expiryDate, qty: String(r.qty), costRate: r.costRate })),
        blank(),
      ]);
      setNotice(rows.length ? `${rows.length} batch${rows.length === 1 ? '' : 'es'} ${n(days) ? `expired or expiring within ${days} days` : 'already expired'} in this godown, ₹ ${money(rows.reduce((s, r) => s + r.value, 0))} at cost.` : 'Nothing expired in this godown.');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (expired && fromId) loadExpired();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired, fromId]);
  useEffect(() => {
    if (!saved && lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blank()]);
  }, [lines, saved]);

  const setLine = (k: number, patch: Partial<TLine>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const pick = async (l: TLine, p: Product) => {
    setLine(l.k, { productId: p.id, batchId: null, batches: [], batchNo: '' });
    try {
      const bs = (await api<BatchRow[]>(`/stock/batches?productId=${p.id}&inStock=1${fromId ? `&godownId=${fromId}` : ''}`)).filter((b) => b.qty > 0);
      setLine(l.k, { batches: bs, batchId: bs[0]?.batchId ?? null, batchNo: bs[0]?.batchNo ?? '', expiryDate: bs[0]?.expiryDate ?? null, costRate: n(bs[0]?.costRate) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const filled = lines.filter((l) => l.productId && l.batchId);
  const value = filled.reduce((s, l) => s + n(l.qty) * l.costRate, 0);

  const save = async () => {
    if (saved || busy) return;
    setError('');
    if (!filled.length) return setError('Add at least one item to move.');
    setBusy(true);
    try {
      const res = await api<any>('/stock-transfers', { method: 'POST', json: { docDate, fromGodownId: fromId, toGodownId: toId, reason, remarks, lines: filled.map((l) => ({ productId: l.productId, batchId: l.batchId, qty: l.qty })) } });
      navigate(`/stock-transfers/${res.id}`, { replace: true, state: { notice: `Transfer ${res.docNo} saved: ${res.lines.length} item(s) moved from ${res.fromGodown.name} to ${res.toGodown.name}.` } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!window.confirm(`Cancel transfer ${saved.docNo}? The goods go back to ${saved.fromGodown.name}.`)) return;
    try {
      setSaved(await api<any>(`/stock-transfers/${saved.id}/cancel`, { method: 'POST' }));
      setNotice(`Transfer ${saved.docNo} cancelled.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); navigate('/stock-transfers'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to godown transfers.</div>;
  const active = godowns.filter((g) => g.isActive);

  if (saved) {
    return (
      <div className="txn">
        <div className="form-head">
          <button className="link" onClick={() => navigate('/stock-transfers')}>← Godown transfers</button>
          <h2>Transfer {saved.docNo}</h2>
          <span className={`mode ${saved.status === 'CANCELLED' ? 'mode-cancel' : ''}`}>{saved.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</span>
        </div>
        <p>{dateFmt(saved.docDate)} · <strong>{saved.fromGodown.name}</strong> → <strong>{saved.toGodown.name}</strong>{saved.reason ? ` · ${saved.reason}` : ''}{saved.remarks ? ` · ${saved.remarks}` : ''}</p>
        <table className="grid">
          <thead><tr><th>#</th><th>Product</th><th>Batch</th><th>Expiry</th><th className="right">Qty</th><th className="right">Cost</th><th className="right">Value</th></tr></thead>
          <tbody>
            {saved.lines.map((l: any) => (
              <tr key={l.id}><td>{l.lineNo}</td><td>{l.product.name}</td><td>{l.batch.batchNo}</td><td>{dateFmt(l.batch.expiryDate)}</td><td className="right">{qtyFmt(l.qty)}</td><td className="right">{money(l.batch.costRate)}</td><td className="right">{money(n(l.qty) * n(l.batch.costRate))}</td></tr>
            ))}
          </tbody>
        </table>
        {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
        {notice && !error && <div className="notice" role="status">{notice}</div>}
        <div className="toolbar">
          <button onClick={() => navigate('/stock-transfers')}><kbd>Esc</kbd> Back</button>
          {saved.status !== 'CANCELLED' && rights.canPrint && <button onClick={() => navigate(`/print/TRANSFER/${saved.id}`)}>Print</button>}
          {saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancel}>Cancel transfer</button>}
          {rights.canAdd && <button onClick={() => navigate('/stock-transfers/new')}>New transfer</button>}
        </div>
      </div>
    );
  }
  if (!rights.canAdd) return <div className="page">You can't make godown transfers.</div>;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={() => navigate('/stock-transfers')}>← Godown transfers</button>
          <h2>{expired ? 'Move expired stock' : 'New godown transfer'}</h2>
          <span className="mode mode-edit">New</span>
        </div>
        <div className="voucher-head">
          <label className="field"><span className="flabel">Date <span className="req">*</span></span><input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <label className="field">
            <span className="flabel">From godown <span className="req">*</span></span>
            <select value={fromId ?? ''} disabled={filled.length > 0 && !expired} onChange={(e) => setFromId(Number(e.target.value))}>
              {active.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="flabel">To godown <span className="req">*</span></span>
            <select value={toId ?? ''} onChange={(e) => setToId(Number(e.target.value))}>
              <option value="">Choose…</option>
              {active.filter((g) => g.id !== fromId).map((g) => <option key={g.id} value={g.id}>{g.name}{g.kind === 'DAMAGE' && !/damage/i.test(g.name) ? ' (expiry & damage)' : ''}</option>)}
            </select>
          </label>
          <label className="field"><span className="flabel">Reason</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. branch requirement, expired" /></label>
          <label className="field"><span className="flabel">Remarks</span><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
          {expired && (
            <label className="field">
              <span className="flabel">Expired or expiring within</span>
              <span className="row">
                <select value={days} onChange={(e) => setDays(e.target.value)}>
                  <option value="0">Already expired</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option>
                </select>
                <button onClick={loadExpired}>Load</button>
              </span>
            </label>
          )}
        </div>
      </div>
      <div className="txn-grid">
        <table className="grid entry">
          <thead><tr><th style={{ width: 32 }}>#</th><th>Product</th><th style={{ width: 260 }}>Batch</th><th className="right" style={{ width: 110 }}>Qty</th><th className="right">Value at cost</th><th style={{ width: 32 }} /></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const last = i === lines.length - 1 && !l.productId;
              const b = l.batches.find((x) => x.batchId === l.batchId);
              const over = b && n(l.qty) > b.qty;
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    <TypeAhead items={products} value={l.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => x.code} placeholder={last ? 'Add a product…' : ''} inputProps={{ 'aria-label': `Product row ${i + 1}` }} onPick={(x) => pick(l, x)} />
                  </td>
                  <td>
                    {l.batches.length ? (
                      <select aria-label={`Batch row ${i + 1}`} value={l.batchId ?? ''} onChange={(e) => {
                        const nb = l.batches.find((x) => x.batchId === Number(e.target.value));
                        setLine(l.k, { batchId: nb?.batchId ?? null, batchNo: nb?.batchNo ?? '', expiryDate: nb?.expiryDate ?? null, costRate: n(nb?.costRate) });
                      }}>
                        {l.batches.map((x) => <option key={x.batchId} value={x.batchId}>{x.batchNo} · {qtyFmt(x.qty)} here{x.expiryDate ? ` · exp ${dateFmt(x.expiryDate)}` : ''}</option>)}
                      </select>
                    ) : l.batchNo ? <span>{l.batchNo}{l.expiryDate ? <span className="muted small"> · exp {dateFmt(l.expiryDate)}</span> : ''}</span> : l.productId ? <span className="bad-text small">No stock in this godown</span> : null}
                  </td>
                  <td className={over ? 'warn-cell' : ''}><input className="num" inputMode="decimal" aria-label={`Qty row ${i + 1}`} disabled={last} value={l.qty} onChange={(e) => setLine(l.k, { qty: e.target.value })} /></td>
                  <td className="right">{last ? '' : money(n(l.qty) * l.costRate)}</td>
                  <td>{!last && <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="voucher-foot"><dl className="totals"><dt>Items</dt><dd>{filled.length}</dd><dt className="net">Value at cost</dt><dd className="net">₹ {money(value)}</dd></dl></div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <button onClick={() => navigate('/stock-transfers')}><kbd>Esc</kbd> Back</button>
        <span className="grow" />
        <button className="primary" onClick={save} disabled={busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save transfer'}</button>
      </div>
    </div>
  );
}
