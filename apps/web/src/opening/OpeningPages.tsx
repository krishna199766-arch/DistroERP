import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money } from '../format';
import TypeAhead from '../components/TypeAhead';

const n = (s: string | number | undefined | null) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** Warn before leaving a page with unsaved edits (browser close / reload). */
function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
}

// ---------------- Opening stock ----------------

interface Product { id: number; code: string; name: string; uom: string; mrp: string; costRate: string; ptr: string }
interface StockLine { k: number; productId: number | null; batchNo: string; expiryDate: string; mrp: string; costRate: string; qty: string }
interface StockDoc { asOn: string; booksStart: string; total: number; lines: { productId: number; batchNo: string; expiryDate: string | null; mrp: number; costRate: number; qty: number }[] }

let seq = 1;
const blankLine = (): StockLine => ({ k: seq++, productId: null, batchNo: '', expiryDate: '', mrp: '', costRate: '', qty: '' });

/** Stock in hand when the books start, batch by batch, valued at cost. Keys: Enter moves on · F2 save. */
export function OpeningStockPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.openingStock');
  const [products, setProducts] = useState<Product[]>([]);
  const [doc, setDoc] = useState<StockDoc | null>(null);
  const [lines, setLines] = useState<StockLine[]>([blankLine()]);
  const [snapshot, setSnapshot] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [focusReq, setFocusReq] = useState<string | null>(null);
  const canEdit = !!rights?.canEdit;

  const fill = (d: StockDoc) => {
    setDoc(d);
    const ls = d.lines.map((l) => ({ k: seq++, productId: l.productId, batchNo: l.batchNo, expiryDate: isoDay(l.expiryDate), mrp: String(l.mrp), costRate: String(l.costRate), qty: String(l.qty) }));
    setLines([...ls, blankLine()]);
    setSnapshot(JSON.stringify(ls.map(({ k: _k, ...x }) => x)));
  };
  useEffect(() => {
    api<Product[]>('/opening/products').then(setProducts).catch((e) => setError(e.message));
    api<StockDoc>('/opening/stock').then(fill).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!focusReq) return;
    const el = document.getElementById(focusReq) as HTMLInputElement | null;
    el?.focus();
    el?.select?.();
    setFocusReq(null);
  }, [focusReq, lines]);
  // Always one empty line at the end to type into.
  useEffect(() => {
    if (lines[lines.length - 1]?.productId) setLines((ls) => [...ls, blankLine()]);
  }, [lines]);

  const filled = lines.filter((l) => l.productId);
  const state = JSON.stringify(filled.map(({ k: _k, ...x }) => x));
  const dirty = snapshot !== '' && state !== snapshot;
  useUnsavedGuard(dirty);
  const total = r2(filled.reduce((s, l) => s + r2(n(l.qty) * n(l.costRate)), 0));
  const setLine = (k: number, patch: Partial<StockLine>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));

  const save = async () => {
    if (!canEdit || busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const d = await api<StockDoc>('/opening/stock', {
        method: 'PUT',
        json: { lines: filled.map((l) => ({ productId: l.productId, batchNo: l.batchNo, expiryDate: l.expiryDate || null, mrp: l.mrp, costRate: l.costRate, qty: l.qty })) },
      });
      fill(d);
      setNotice(`Opening stock saved: ${d.lines.length} line${d.lines.length === 1 ? '' : 's'}, ₹ ${money(d.total)} at cost.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2') { e.preventDefault(); save(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to opening stock.</div>;
  const enterTo = (id: string) => (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); setFocusReq(id); } };

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <h2>Opening stock</h2>
          {doc && <span className="muted">held on {dateFmt(doc.asOn)}, the day before the books start ({dateFmt(doc.booksStart)})</span>}
          <span className="grow" />
          <Link to="/opening-balances">Opening balances →</Link>
        </div>
        <p className="muted small" style={{ margin: '4px 0 0' }}>
          Enter the stock you had when you started using DistroERP, one line per batch. It is valued at cost and shows in billing, the trading account and the balance sheet.
        </p>
      </div>
      <div className="txn-grid">
        <table className="grid entry">
          <thead>
            <tr>
              <th style={{ width: 32 }}>#</th><th style={{ minWidth: 180 }}>Product</th><th style={{ width: 100 }}>Batch</th><th style={{ width: 130 }}>Expiry</th>
              <th className="right" style={{ width: 75 }}>MRP</th><th className="right" style={{ width: 85 }}>Cost rate</th><th className="right" style={{ width: 70 }}>Qty</th>
              <th className="right" style={{ width: 95 }}>Value</th><th style={{ width: 32 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const last = i === lines.length - 1 && !l.productId;
              const ro = !canEdit || last;
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    <TypeAhead
                      items={products}
                      value={l.productId}
                      getId={(p) => p.id}
                      getLabel={(p) => p.name}
                      getSearch={(p) => p.code}
                      renderItem={(p) => (<><span>{p.name}</span><span className="muted small">{p.code} · MRP {money(p.mrp)}</span></>)}
                      placeholder={last ? 'Add a product…' : ''}
                      disabled={!canEdit}
                      inputProps={{ id: `p-${i}`, 'aria-label': `Line ${i + 1} product` }}
                      onPick={(p) => {
                        setLine(l.k, {
                          productId: p.id,
                          mrp: l.mrp || String(Number(p.mrp)),
                          costRate: l.costRate || String(Number(p.costRate) || Number(p.ptr) || ''),
                        });
                        setFocusReq(`b-${i}`);
                      }}
                    />
                  </td>
                  <td><input id={`b-${i}`} aria-label={`Line ${i + 1} batch`} disabled={ro} value={l.batchNo} placeholder={last ? '' : 'OPENING'} onChange={(e) => setLine(l.k, { batchNo: e.target.value.toUpperCase() })} onKeyDown={enterTo(`x-${i}`)} /></td>
                  <td><input id={`x-${i}`} type="date" aria-label={`Line ${i + 1} expiry`} disabled={ro} value={l.expiryDate} onChange={(e) => setLine(l.k, { expiryDate: e.target.value })} onKeyDown={enterTo(`m-${i}`)} /></td>
                  <td><input id={`m-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} MRP`} disabled={ro} value={l.mrp} onChange={(e) => setLine(l.k, { mrp: e.target.value })} onKeyDown={enterTo(`c-${i}`)} /></td>
                  <td><input id={`c-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} cost rate`} disabled={ro} value={l.costRate} onChange={(e) => setLine(l.k, { costRate: e.target.value })} onKeyDown={enterTo(`q-${i}`)} /></td>
                  <td><input id={`q-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} quantity`} disabled={ro} value={l.qty} onChange={(e) => setLine(l.k, { qty: e.target.value })} onKeyDown={enterTo(`p-${i + 1}`)} /></td>
                  <td className="right">{last ? '' : money(r2(n(l.qty) * n(l.costRate)))}</td>
                  <td>{canEdit && !last && <button className="link" aria-label={`Remove line ${i + 1}`} title="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.k !== l.k))}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr><td colSpan={6}>{filled.length} line{filled.length === 1 ? '' : 's'}</td><td /><td className="right"><strong>{money(total)}</strong></td><td /></tr>
          </tfoot>
        </table>
        {!doc && !error && <div className="empty">Loading…</div>}
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <span className="muted small">Product → batch → expiry → MRP → cost → qty with Enter. Leave batch blank for "OPENING".</span>
        <span className="grow" />
        {dirty && <span className="muted small">Unsaved changes</span>}
        {canEdit && <button className="primary" onClick={save} disabled={busy || !dirty}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}

// ---------------- Opening balances ----------------

interface BalLedger { id: number; code: string; name: string; type: string; group: string; root: string; nature: string; sequence: number; amount: number; drCr: 'DR' | 'CR' }
interface BalDoc { booksStart: string; ledgers: BalLedger[]; openingStock: number; totalDebit: number; totalCredit: number; difference: number; changed?: number }
type Edit = { dr: string; cr: string };

const toEdit = (l: BalLedger): Edit => ({ dr: l.drCr === 'DR' && l.amount ? String(l.amount) : '', cr: l.drCr === 'CR' && l.amount ? String(l.amount) : '' });

/** Every balance-sheet ledger's opening Dr/Cr on one page, with the running difference. F2 saves. */
export function OpeningBalancesPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('accounts.openingBalances');
  const canEdit = !!rights?.canEdit;
  const [doc, setDoc] = useState<BalDoc | null>(null);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [q, setQ] = useState('');
  const [onlyNonZero, setOnlyNonZero] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const fill = (d: BalDoc) => {
    setDoc(d);
    setEdits(Object.fromEntries(d.ledgers.map((l) => [l.id, toEdit(l)])));
  };
  useEffect(() => { api<BalDoc>('/opening/balances').then(fill).catch((e) => setError(e.message)); }, []);

  const changed = useMemo(
    () => (doc ? doc.ledgers.filter((l) => { const e = edits[l.id]; const o = toEdit(l); return e && (n(e.dr) !== n(o.dr) || n(e.cr) !== n(o.cr)); }) : []),
    [doc, edits],
  );
  useUnsavedGuard(changed.length > 0);
  const dr = r2(Object.values(edits).reduce((s, e) => s + n(e.dr), 0) + (doc?.openingStock ?? 0));
  const cr = r2(Object.values(edits).reduce((s, e) => s + n(e.cr), 0));
  const diff = r2(dr - cr);

  const save = async () => {
    if (!canEdit || busy || !changed.length) return;
    setError('');
    setNotice('');
    const bad = changed.find((l) => n(edits[l.id].dr) > 0 && n(edits[l.id].cr) > 0);
    if (bad) return setError(`${bad.name}: enter either a debit or a credit opening, not both.`);
    setBusy(true);
    try {
      const rows = changed.map((l) => { const e = edits[l.id]; return n(e.cr) > 0 ? { id: l.id, amount: e.cr, drCr: 'CR' } : { id: l.id, amount: e.dr || 0, drCr: 'DR' }; });
      const d = await api<BalDoc>('/opening/balances', { method: 'PUT', json: { rows } });
      fill(d);
      setNotice(`${d.changed} opening balance${d.changed === 1 ? '' : 's'} saved.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2') { e.preventDefault(); save(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to opening balances.</div>;

  const term = q.trim().toLowerCase();
  const order: Record<string, number> = { LIABILITY: 1, ASSET: 2 };
  const visible = (doc?.ledgers ?? [])
    .filter((l) => !term || `${l.name} ${l.code} ${l.group}`.toLowerCase().includes(term))
    .filter((l) => !onlyNonZero || n(edits[l.id]?.dr) || n(edits[l.id]?.cr))
    .sort((a, b) => (order[a.nature] ?? 9) - (order[b.nature] ?? 9) || a.sequence - b.sequence || a.name.localeCompare(b.name));
  const roots = [...new Set(visible.map((l) => l.root))];
  const setEdit = (id: number, patch: Partial<Edit>) => setEdits((m) => ({ ...m, [id]: { ...m[id], ...patch } }));

  return (
    <div className="page" style={{ maxWidth: 1000 }}>
      <div className="form-head">
        <h2>Opening balances</h2>
        {doc && <span className="muted">as at the start of the books, {dateFmt(doc.booksStart)}</span>}
        <span className="grow" />
        <Link to="/opening-stock">Opening stock →</Link>
      </div>
      <div className="filters">
        <input className="search" placeholder="Search ledger, code or group" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label><input type="checkbox" checked={onlyNonZero} onChange={(e) => setOnlyNonZero(e.target.checked)} /> Only ledgers with an opening</label>
      </div>
      {doc && (
        <div className={Math.abs(diff) > 0.004 ? 'warn' : 'notice'} role="status">
          {Math.abs(diff) > 0.004
            ? `Openings differ by ₹ ${money(Math.abs(diff))} (${diff > 0 ? 'more debit' : 'more credit'}). Usually the balancing figure is your capital account.`
            : 'Openings are balanced: debit and credit are equal.'}
        </div>
      )}
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <table className="grid tb">
        <thead><tr><th>Ledger</th><th>Group</th><th className="right" style={{ width: 150 }}>Debit</th><th className="right" style={{ width: 150 }}>Credit</th></tr></thead>
        <tbody>
          {roots.map((root) => (
            <Fragment key={root}>
              <tr className="group-row"><td colSpan={4}><strong>{root}</strong></td></tr>
              {visible.filter((l) => l.root === root).map((l) => {
                const e = edits[l.id] ?? { dr: '', cr: '' };
                const changedRow = changed.includes(l);
                return (
                  <tr key={l.id} className={changedRow ? 'row-changed' : ''}>
                    <td style={{ paddingLeft: 24 }}>{l.name} <span className="muted small">{l.code}</span></td>
                    <td className="muted small">{l.group}</td>
                    <td><input className="num" inputMode="decimal" aria-label={`${l.name} opening debit`} disabled={!canEdit} value={e.dr} onChange={(ev) => setEdit(l.id, { dr: ev.target.value, cr: ev.target.value ? '' : e.cr })} /></td>
                    <td><input className="num" inputMode="decimal" aria-label={`${l.name} opening credit`} disabled={!canEdit} value={e.cr} onChange={(ev) => setEdit(l.id, { cr: ev.target.value, dr: ev.target.value ? '' : e.dr })} /></td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
          {doc && (
            <tr className="group-row">
              <td colSpan={2}><strong><Link to="/opening-stock">Opening stock</Link></strong> <span className="muted small">(from the opening stock entry)</span></td>
              <td className="right"><strong>{money(doc.openingStock)}</strong></td><td />
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}><strong>Total</strong></td><td className="right"><strong>{money(dr)}</strong></td><td className="right"><strong>{money(cr)}</strong></td></tr>
          <tr>
            <td colSpan={2}>Difference</td>
            <td className="right bad-text">{diff < -0.004 ? money(-diff) : ''}</td>
            <td className="right bad-text">{diff > 0.004 ? money(diff) : ''}</td>
          </tr>
        </tfoot>
      </table>
      {!doc && !error && <div className="empty">Loading…</div>}
      <div className="toolbar">
        <span className="muted small">Customers' and suppliers' openings become an "Opening balance" bill in receipts and payments. Income and expense ledgers have no opening.</span>
        <span className="grow" />
        {changed.length > 0 && <span className="muted small">{changed.length} changed</span>}
        {canEdit && <button className="primary" onClick={save} disabled={busy || !changed.length}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}
