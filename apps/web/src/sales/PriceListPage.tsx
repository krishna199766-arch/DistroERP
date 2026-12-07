import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { money } from '../format';

interface Level { id: number; code: string; name: string; discPct: string }
interface Row { productId: number; code: string; name: string; manufacturer: string; mrp: number; standardRate: number; costRate: number; listRate: number | null; effectiveRate: number }
interface ListDoc { level: { id: number; code: string; name: string; discPct: number }; rows: Row[]; set?: number; cleared?: number }

const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * Price list of one price level: a rate per product. Products left blank are charged the standard rate less the
 * level's %. Edit in the grid, F2 to save. "Fill from %" writes the level's % into every blank rate.
 */
export default function PriceListPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('master.priceList');
  const [levels, setLevels] = useState<Level[]>([]);
  const [levelId, setLevelId] = useState<number | null>(null);
  const [doc, setDoc] = useState<ListDoc | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ rows: Level[] }>('/masters/priceLevels').then((r) => { setLevels(r.rows); setLevelId((id) => id ?? r.rows[0]?.id ?? null); }).catch((e) => setError(e.message));
  }, []);
  const fill = (d: ListDoc) => {
    setDoc(d);
    setEdits(Object.fromEntries(d.rows.map((r) => [r.productId, r.listRate != null ? String(r.listRate) : ''])));
  };
  useEffect(() => {
    if (!levelId) return;
    setNotice('');
    api<ListDoc>(`/price-lists/${levelId}`).then(fill).catch((e) => setError(e.message));
  }, [levelId]);

  const changed = useMemo(() => (doc ? doc.rows.filter((r) => (edits[r.productId] ?? '') !== (r.listRate != null ? String(r.listRate) : '')) : []), [doc, edits]);
  const save = async () => {
    if (!doc || !changed.length || busy || !rights?.canEdit) return;
    setBusy(true);
    setError('');
    try {
      const d = await api<ListDoc>(`/price-lists/${doc.level.id}`, { method: 'PUT', json: { rates: changed.map((r) => ({ productId: r.productId, rate: edits[r.productId] || null })) } });
      fill(d);
      setNotice(`${doc.level.name} price list saved: ${d.set} rate${d.set === 1 ? '' : 's'} set${d.cleared ? `, ${d.cleared} cleared` : ''}.`);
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
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (changed.length) e.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [changed.length]);

  if (!rights?.canView) return <div className="page">You don't have access to price lists.</div>;
  const term = q.trim().toLowerCase();
  const rows = (doc?.rows ?? []).filter((r) => !term || `${r.name} ${r.code} ${r.manufacturer}`.toLowerCase().includes(term));
  const d = doc?.level.discPct ?? 0;

  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="form-head">
        <h2>Price lists</h2>
        <select aria-label="Price level" value={levelId ?? ''} onChange={(e) => {
          if (changed.length && !window.confirm('Leave this price list without saving?')) return;
          setLevelId(Number(e.target.value));
        }}>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.name}{Number(l.discPct) ? ` (−${Number(l.discPct)}%)` : ''}</option>)}
        </select>
        <span className="grow" />
        <Link to="/masters/priceLevels">Price levels →</Link>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Customers on this level are charged its list rate; products left blank are charged the standard rate{d ? ` less ${d}%` : ''}. A customer’s special rate still comes first.
        Set the level on each customer (Customer → Credit &amp; sales).
      </p>
      <div className="filters">
        <input className="search" placeholder="Search product, code or manufacturer" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {rights.canEdit && d > 0 && (
          <button onClick={() => setEdits((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => {
            const r = doc!.rows.find((x) => x.productId === Number(k))!;
            return [k, v || (r.standardRate ? String(r2(r.standardRate * (1 - d / 100))) : '')];
          })))}>Fill blanks from −{d}%</button>
        )}
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <table className="grid">
        <thead>
          <tr><th>Code</th><th>Product</th><th>Manufacturer</th><th className="right">MRP</th><th className="right">Cost</th><th className="right">Standard rate</th><th className="right" style={{ width: 130 }}>{doc?.level.name ?? 'Level'} rate</th><th className="right">Charged</th><th className="right">Margin</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const v = edits[r.productId] ?? '';
            const charged = v ? Number(v) : d > 0 ? r2(r.standardRate * (1 - d / 100)) : r.standardRate;
            const margin = charged > 0 && r.costRate > 0 ? ((charged - r.costRate) / charged) * 100 : null;
            const isChanged = changed.some((c) => c.productId === r.productId);
            return (
              <tr key={r.productId} className={isChanged ? 'row-changed' : ''} style={{ cursor: 'default' }}>
                <td className="muted">{r.code}</td>
                <td>{r.name}</td>
                <td className="muted">{r.manufacturer}</td>
                <td className="right muted">{money(r.mrp)}</td>
                <td className="right muted">{money(r.costRate)}</td>
                <td className="right">{money(r.standardRate)}</td>
                <td><input className="num" inputMode="decimal" aria-label={`${r.name} rate`} disabled={!rights.canEdit} placeholder={d ? `−${d}%` : 'standard'} value={v} onChange={(e) => setEdits((m) => ({ ...m, [r.productId]: e.target.value }))} /></td>
                <td className="right"><strong>{money(charged)}</strong></td>
                <td className={`right ${margin != null && margin < 0 ? 'bad-text' : 'muted'}`}>{margin == null ? '' : `${margin.toFixed(1)}%`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!doc && !error && <div className="empty">Loading…</div>}
      <div className="toolbar">
        <span className="muted small">Empty a rate to clear it. Margin is on cost.</span>
        <span className="grow" />
        {changed.length > 0 && <span className="muted small">{changed.length} changed</span>}
        {rights.canEdit && <button className="primary" onClick={save} disabled={busy || !changed.length}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </div>
  );
}
