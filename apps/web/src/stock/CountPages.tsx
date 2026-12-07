import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso, isoDay } from '../format';
import TypeAhead from '../components/TypeAhead';
import { BatchRow } from '../sales/BatchPopup';
import { Godown } from './TransferPages';

const MENU = 'inventory.stockCount';
const n = (s: string | number | null | undefined) => (s === '' || s == null ? 0 : Number(s));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
type Kind = 'COUNT' | 'ADJUSTMENT' | 'WRITE_OFF';
export const KIND: Record<Kind, { label: string; one: string; help: string }> = {
  COUNT: { label: 'Stock counts', one: 'stock count', help: 'Count what is on the shelves; the difference from book stock is posted as shortage or excess.' },
  ADJUSTMENT: { label: 'Adjustments', one: 'adjustment', help: 'Add (+) or remove (−) stock for a known reason, e.g. found in the back room, breakage, sample.' },
  WRITE_OFF: { label: 'Write-offs', one: 'write-off', help: 'Destroy expired or damaged goods, normally from the expiry & damage godown.' },
};
const STATUS: Record<string, string> = { DRAFT: 'Draft', POSTED: 'Posted', CANCELLED: 'Cancelled' };

interface Row { id: number; docNo: string; docDate: string; kind: Kind; status: string; reason: string | null; godown: string; items: number; counted: number; excess: number; shortage: number }

/** Stock counts, adjustments and write-offs. F3 new count. */
export function CountList() {
  const navigate = useNavigate();
  const rights = useAuth().rightsFor(MENU);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [kind, setKind] = useState<Kind | ''>('');
  const [error, setError] = useState('');
  useEffect(() => {
    api<Row[]>(`/stock-counts${kind ? `?kind=${kind}` : ''}`).then(setRows).catch((e) => setError(e.message));
  }, [kind]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate('/stock-counts/new?kind=COUNT'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);
  if (!rights?.canView) return <div className="page">You don't have access to stock counts.</div>;
  return (
    <div className="page">
      <div className="form-head">
        <h2>Stock count &amp; adjustment</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={kind === ''} className={kind === '' ? 'on' : ''} onClick={() => setKind('')}>All</button>
          {(Object.keys(KIND) as Kind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{KIND[k].label}</button>)}
        </div>
        <span className="grow" />
        {rights.canAdd && <>
          <button onClick={() => navigate('/stock-counts/new?kind=WRITE_OFF')}>New write-off</button>
          <button onClick={() => navigate('/stock-counts/new?kind=ADJUSTMENT')}>New adjustment</button>
          <button className="primary" onClick={() => navigate('/stock-counts/new?kind=COUNT')}><kbd>F3</kbd> New stock count</button>
        </>}
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead><tr><th>Date</th><th>No.</th><th>Kind</th><th>Godown</th><th>Reason</th><th className="right">Items</th><th className="right">Excess</th><th className="right">Shortage</th><th>Status</th></tr></thead>
        <tbody>
          {(rows ?? []).map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/stock-counts/${r.id}`)}>
              <td className="nowrap">{dateFmt(r.docDate)}</td><td className="nowrap">{r.docNo}</td><td>{KIND[r.kind]?.one ?? r.kind}</td><td>{r.godown}</td><td className="muted">{r.reason ?? ''}</td>
              <td className="right">{r.kind === 'COUNT' ? `${r.counted}/${r.items}` : r.items}</td>
              <td className="right ok-text">{r.excess ? money(r.excess) : ''}</td><td className="right bad-text">{r.shortage ? money(r.shortage) : ''}</td>
              <td className={r.status === 'DRAFT' ? 'warn-text' : r.status === 'CANCELLED' ? 'muted' : ''}>{STATUS[r.status] ?? r.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows && !error && <div className="empty">Loading…</div>}
      {rows && !rows.length && <div className="empty">Nothing yet.{rights.canAdd && <button className="link" onClick={() => navigate('/stock-counts/new?kind=COUNT')}>New stock count (F3)</button>}</div>}
    </div>
  );
}

interface CLine {
  k: number; productId: number | null; productName: string; batchId: number | null; batchNo: string; expiryDate: string | null; batches: BatchRow[];
  systemQty: number; countedQty: string; diffQty: string; qty: string; costRate: number; note: string; fixed: boolean;
}
let seq = 1;
const blank = (): CLine => ({ k: seq++, productId: null, productName: '', batchId: null, batchNo: '', expiryDate: null, batches: [], systemQty: 0, countedQty: '', diffQty: '', qty: '', costRate: 0, note: '', fixed: false });

/**
 * One count / adjustment / write-off. Saved as a draft first (nothing moves); "Post" books the differences at cost.
 * Count: load the count sheet for a godown, type what was found. F2 save · Esc back.
 */
export function CountEntry() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const rights = useAuth().rightsFor(MENU);
  const [kind, setKind] = useState<Kind>(() => (new URLSearchParams(location.search).get('kind') as Kind) || 'COUNT');
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [products, setProducts] = useState<{ id: number; code: string; name: string }[]>([]);
  const [lookups, setLookups] = useState<{ categories: { id: number; name: string }[]; manufacturers: { id: number; name: string }[] } | null>(null);
  const [docDate, setDocDate] = useState(todayIso());
  const [godownId, setGodownId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [manufacturerId, setManufacturerId] = useState('');
  const [lines, setLines] = useState<CLine[]>([]);
  const [saved, setSaved] = useState<{ id: number; docNo: string; status: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const editable = !saved || saved.status === 'DRAFT';

  useEffect(() => {
    api<Godown[]>('/stock/godowns').then((g) => {
      setGodowns(g);
      if (isNew) setGodownId(kind === 'WRITE_OFF' ? g.find((x) => x.kind === 'DAMAGE' && x.isActive)?.id ?? null : g.find((x) => x.isDefault)?.id ?? null);
    }).catch((e) => setError(e.message));
    api<{ id: number; code: string; name: string }[]>('/sales/products').then(setProducts).catch(() => {});
    api<any>('/reports/lookups').then(setLookups).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    if (isNew) return;
    const c = await api<any>(`/stock-counts/${id}`);
    setKind(c.kind);
    setDocDate(isoDay(c.docDate));
    setGodownId(c.godownId);
    setReason(c.reason ?? '');
    setRemarks(c.remarks ?? '');
    setLines(c.lines.map((l: any): CLine => ({
      k: seq++, productId: l.productId, productName: l.product.name, batchId: l.batchId, batchNo: l.batch.batchNo, expiryDate: l.batch.expiryDate, batches: [],
      systemQty: n(l.systemQty), countedQty: l.countedQty == null ? '' : String(n(l.countedQty)), diffQty: String(n(l.diffQty)), qty: String(-n(l.diffQty)),
      costRate: n(l.costRate), note: l.note ?? '', fixed: true,
    })));
    setSaved({ id: c.id, docNo: c.docNo, status: c.status });
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  useEffect(() => {
    if (editable && kind !== 'COUNT' && (!lines.length || lines[lines.length - 1]?.productId)) setLines((ls) => [...ls, blank()]);
  }, [lines, editable, kind]);

  const loadSheet = async () => {
    setError('');
    try {
      const qs = new URLSearchParams({ date: docDate, ...(godownId ? { godownId: String(godownId) } : {}), ...(categoryId ? { categoryId } : {}), ...(manufacturerId ? { manufacturerId } : {}) });
      const s = await api<{ lines: any[] }>(`/stock-counts/sheet?${qs}`);
      setLines(s.lines.map((l): CLine => ({
        k: seq++, productId: l.productId, productName: l.productName, batchId: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate, batches: [],
        systemQty: l.systemQty, countedQty: '', diffQty: '', qty: '', costRate: l.costRate, note: '', fixed: true,
      })));
      setNotice(`${s.lines.length} batches in stock. Type what you find; leave a line blank if it was not counted.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const setLine = (k: number, patch: Partial<CLine>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const pick = async (l: CLine, p: { id: number; name: string }) => {
    setLine(l.k, { productId: p.id, productName: p.name, batchId: null, batches: [] });
    try {
      const bs = await api<BatchRow[]>(`/stock/batches?productId=${p.id}${godownId ? `&godownId=${godownId}` : ''}${kind === 'WRITE_OFF' ? '&inStock=1' : ''}`);
      const b = bs.find((x) => x.qty > 0) ?? bs[0];
      setLine(l.k, { batches: bs, batchId: b?.batchId ?? null, batchNo: b?.batchNo ?? '', systemQty: b?.qty ?? 0, costRate: n(b?.costRate) });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const diffOf = (l: CLine) => (kind === 'COUNT' ? (l.countedQty === '' ? 0 : r3(n(l.countedQty) - l.systemQty)) : kind === 'WRITE_OFF' ? -n(l.qty) : n(l.diffQty));
  const used = lines.filter((l) => l.productId && l.batchId);
  const excess = used.reduce((s, l) => s + Math.max(0, diffOf(l)) * l.costRate, 0);
  const shortage = used.reduce((s, l) => s + Math.max(0, -diffOf(l)) * l.costRate, 0);
  const counted = used.filter((l) => l.countedQty !== '').length;

  const body = () => ({
    kind, docDate, godownId, reason, remarks,
    lines: used.map((l) => ({ productId: l.productId, batchId: l.batchId, countedQty: kind === 'COUNT' ? (l.countedQty === '' ? null : l.countedQty) : undefined, diffQty: kind === 'ADJUSTMENT' ? l.diffQty : undefined, qty: kind === 'WRITE_OFF' ? l.qty : undefined, note: l.note })),
  });
  const saveDraft = async (thenPost = false) => {
    if (!editable || busy) return;
    setError('');
    setNotice('');
    if (!used.length) return setError(kind === 'COUNT' ? 'Load the count sheet first.' : 'Add at least one item.');
    setBusy(true);
    try {
      let res = saved ? await api<any>(`/stock-counts/${saved.id}`, { method: 'PUT', json: body() }) : await api<any>('/stock-counts', { method: 'POST', json: body() });
      if (thenPost) res = await api<any>(`/stock-counts/${res.id}/post`, { method: 'POST' });
      const msg = thenPost ? `${res.docNo} posted to stock.` : `${res.docNo} saved as a draft; nothing in stock has changed yet.`;
      if (!saved) navigate(`/stock-counts/${res.id}`, { replace: true, state: { notice: msg } });
      else { await load(); setNotice(msg); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const post = () => {
    const what = kind === 'COUNT' ? `${counted} counted line(s): shortage ₹ ${money(shortage)}, excess ₹ ${money(excess)}` : `₹ ${money(shortage)} out, ₹ ${money(excess)} in`;
    if (!window.confirm(`Post ${saved?.docNo ?? `this ${KIND[kind].one}`} to stock?\n\n${what} (at cost).\n\nBook stock is taken again at posting.`)) return;
    saveDraft(true);
  };
  const cancel = async () => {
    if (!saved || !window.confirm(saved.status === 'POSTED' ? `Cancel ${saved.docNo}? Its stock changes are undone.` : `Cancel draft ${saved.docNo}?`)) return;
    try {
      await api(`/stock-counts/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`${saved.docNo} cancelled.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); saveDraft(); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); navigate('/stock-counts'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to stock counts.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't make stock counts.</div>;
  const k = KIND[kind];

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={() => navigate('/stock-counts')}>← Stock count &amp; adjustment</button>
          <h2>{saved ? `${k.one[0].toUpperCase()}${k.one.slice(1)} ${saved.docNo}` : `New ${k.one}`}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editable ? 'mode-edit' : ''}`}>{saved ? STATUS[saved.status] : 'New'}</span>
        </div>
        <p className="muted small">{k.help}</p>
        <div className="voucher-head">
          <label className="field"><span className="flabel">Date <span className="req">*</span></span><input type="date" disabled={!editable} value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
          <label className="field">
            <span className="flabel">Godown</span>
            <select disabled={!editable || used.length > 0} value={godownId ?? ''} onChange={(e) => setGodownId(Number(e.target.value))}>
              {godowns.filter((g) => g.isActive || g.id === godownId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label className="field"><span className="flabel">Reason{kind !== 'COUNT' && <span className="req"> *</span>}</span><input disabled={!editable} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'WRITE_OFF' ? 'e.g. destroyed, expired' : kind === 'ADJUSTMENT' ? 'e.g. breakage, found' : 'e.g. monthly count'} /></label>
          <label className="field"><span className="flabel">Remarks</span><input disabled={!editable} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
          {kind === 'COUNT' && editable && (<>
            <label className="field">
              <span className="flabel">Category</span>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">All</option>{lookups?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </label>
            <label className="field">
              <span className="flabel">Manufacturer</span>
              <select value={manufacturerId} onChange={(e) => setManufacturerId(e.target.value)}><option value="">All</option>{lookups?.manufacturers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </label>
            <div className="field"><span className="flabel">&nbsp;</span><button onClick={() => (!used.length || window.confirm('Replace the lines with a fresh count sheet?')) && loadSheet()}>Load count sheet</button></div>
          </>)}
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry">
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th><th>Product</th><th style={{ width: 220 }}>Batch</th><th className="right">Book stock</th>
              {kind === 'COUNT' && <th className="right" style={{ width: 110 }}>Counted</th>}
              {kind === 'ADJUSTMENT' && <th className="right" style={{ width: 110 }}>+ / − qty</th>}
              {kind === 'WRITE_OFF' && <th className="right" style={{ width: 110 }}>Write off</th>}
              <th className="right">Difference</th><th className="right">Value</th><th>Note</th><th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const last = editable && kind !== 'COUNT' && i === lines.length - 1 && !l.productId;
              const d = diffOf(l);
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    {l.fixed || !editable ? l.productName : (
                      <TypeAhead items={products} value={l.productId} getId={(x) => x.id} getLabel={(x) => x.name} getSearch={(x) => x.code} placeholder={last ? 'Add a product…' : ''} inputProps={{ 'aria-label': `Product row ${i + 1}` }} onPick={(x) => pick(l, x)} />
                    )}
                  </td>
                  <td>
                    {l.batches.length && editable ? (
                      <select aria-label={`Batch row ${i + 1}`} value={l.batchId ?? ''} onChange={(e) => {
                        const b = l.batches.find((x) => x.batchId === Number(e.target.value));
                        setLine(l.k, { batchId: b?.batchId ?? null, batchNo: b?.batchNo ?? '', systemQty: b?.qty ?? 0, costRate: n(b?.costRate) });
                      }}>
                        {l.batches.map((x) => <option key={x.batchId} value={x.batchId}>{x.batchNo} · {qtyFmt(x.qty)}{x.expiryDate ? ` · exp ${dateFmt(x.expiryDate)}` : ''}</option>)}
                      </select>
                    ) : <span>{l.batchNo}{l.expiryDate ? <span className="muted small"> · exp {dateFmt(l.expiryDate)}</span> : ''}</span>}
                  </td>
                  <td className="right muted">{l.productId ? qtyFmt(l.systemQty) : ''}</td>
                  {kind === 'COUNT' && <td><input className="num" inputMode="decimal" aria-label={`Counted, ${l.productName} ${l.batchNo}`} disabled={!editable} value={l.countedQty} onChange={(e) => setLine(l.k, { countedQty: e.target.value })} /></td>}
                  {kind === 'ADJUSTMENT' && <td><input className="num" inputMode="decimal" aria-label={`Quantity row ${i + 1}`} disabled={!editable || last} value={l.diffQty} placeholder="+2 / −1" onChange={(e) => setLine(l.k, { diffQty: e.target.value })} /></td>}
                  {kind === 'WRITE_OFF' && <td><input className="num" inputMode="decimal" aria-label={`Write off row ${i + 1}`} disabled={!editable || last} value={l.qty} onChange={(e) => setLine(l.k, { qty: e.target.value })} /></td>}
                  <td className={`right ${d < 0 ? 'bad-text' : d > 0 ? 'ok-text' : 'muted'}`}>{l.productId && (kind !== 'COUNT' || l.countedQty !== '') ? `${d > 0 ? '+' : ''}${qtyFmt(d)}` : ''}</td>
                  <td className="right">{d ? money(d * l.costRate) : ''}</td>
                  <td><input aria-label={`Note row ${i + 1}`} disabled={!editable || last} value={l.note} onChange={(e) => setLine(l.k, { note: e.target.value })} /></td>
                  <td>{editable && !last && <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => setLines((ls) => ls.filter((y) => y.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {kind === 'COUNT' && !lines.length && <div className="empty">Choose the godown and press “Load count sheet”.</div>}
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          {kind === 'COUNT' && <><dt>Counted</dt><dd>{counted} of {used.length}</dd></>}
          <dt>Excess (in)</dt><dd className="ok-text">₹ {money(excess)}</dd>
          <dt>Shortage / out</dt><dd className="bad-text">₹ {money(shortage)}</dd>
          <dt className="net">Net at cost</dt><dd className="net">₹ {money(excess - shortage)}</dd>
        </dl>
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <button onClick={() => navigate('/stock-counts')}><kbd>Esc</kbd> Back</button>
        {saved && saved.status !== 'CANCELLED' && rights.canPrint && <button onClick={() => navigate(`/print/STOCK_COUNT/${saved.id}`)}>{saved.status === 'DRAFT' && kind === 'COUNT' ? 'Print count sheet' : 'Print'}</button>}
        {saved && saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancel}>{saved.status === 'POSTED' ? 'Cancel (undo stock change)' : 'Cancel draft'}</button>}
        <span className="grow" />
        {editable && <button onClick={() => saveDraft()} disabled={busy}><kbd>F2</kbd> Save draft</button>}
        {editable && rights.canEdit && <button className="primary" onClick={post} disabled={busy}>Post to stock</button>}
      </div>
    </div>
  );
}
