import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

export const RETURN = {
  SALES: { path: '/sales-returns', menu: 'inventory.salesReturn', title: 'Sales returns', one: 'sales return', party: 'Customer', note: 'Credit note' },
  PURCHASE: { path: '/purchase-returns', menu: 'inventory.purchaseReturn', title: 'Purchase returns', one: 'purchase return', party: 'Supplier', note: 'Debit note' },
} as const;
export type RKind = keyof typeof RETURN;

interface Row {
  id: number; docNo: string; docDate: string; partyName: string; refBillNo: string | null; netAmount: string; status: string; noteNo: string | null;
  _count: { lines: number };
}

export default function ReturnList({ kind }: { kind: RKind }) {
  const cfg = RETURN[kind];
  const navigate = useNavigate();
  const { rightsFor, session } = useAuth();
  const rights = rightsFor(cfg.menu);
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/returns?${new URLSearchParams({ kind, q })}`).then((r) => { setRows(r); setLoaded(true); }).catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate(`${cfg.path}/new`); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights, cfg.path]);

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;
  const live = rows.filter((r) => r.status !== 'CANCELLED');

  return (
    <div className="page">
      <div className="form-head">
        <h2>{cfg.title} · FY {session!.year.name}</h2>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate(`${cfg.path}/new`)}><kbd>F3</kbd> New {cfg.one}</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder={`Search return no., ${cfg.party.toLowerCase()} or bill no.`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr><th>Date</th><th>Return no.</th><th>{cfg.party}</th><th>Against bill</th><th className="right">Items</th><th className="right">Amount</th><th>{cfg.note}</th><th>Status</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`${cfg.path}/${r.id}`)}>
              <td>{dateFmt(r.docDate)}</td>
              <td>{r.docNo}</td>
              <td>{r.partyName}</td>
              <td>{r.refBillNo ?? <span className="muted">no bill</span>}</td>
              <td className="right">{r._count.lines}</td>
              <td className="right">{money(r.netAmount)}</td>
              <td>{r.noteNo}</td>
              <td>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
        {live.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={5}>{live.length} return{live.length === 1 ? '' : 's'}</td>
              <td className="right"><strong>{money(live.reduce((s, r) => s + Number(r.netAmount), 0))}</strong></td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q ? 'No returns match.' : `No ${cfg.title.toLowerCase()} yet this year.`}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate(`${cfg.path}/new`)}>Enter the first one (F3)</button>}
        </div>
      )}
    </div>
  );
}
