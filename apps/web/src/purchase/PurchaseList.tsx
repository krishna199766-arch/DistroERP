import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

interface Row {
  id: number;
  docNo: string;
  docDate: string;
  supplierInvoiceNo: string;
  billType: string;
  netAmount: string;
  status: string;
  supplier: { id: number; name: string };
  _count: { lines: number };
}

/** Purchase register: search, date range, open or start a new purchase. */
export default function PurchaseList() {
  const navigate = useNavigate();
  const { rightsFor, session } = useAuth();
  const rights = rightsFor('inventory.purchase');
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ q, from, to });
      api<Row[]>(`/purchases?${p}`)
        .then((r) => {
          setRows(r);
          setLoaded(true);
        })
        .catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3' && rights?.canAdd) {
        e.preventDefault();
        navigate('/purchases/new');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);

  if (!rights?.canView) return <div className="page">You don't have access to purchases.</div>;
  const live = rows.filter((r) => r.status !== 'CANCELLED');
  const total = live.reduce((s, r) => s + Number(r.netAmount), 0);

  return (
    <div className="page">
      <div className="form-head">
        <h2>Purchases · FY {session!.year.name}</h2>
        <span className="grow" />
        {rights.canAdd && (
          <button className="primary" onClick={() => navigate('/purchases/new')}>
            <kbd>F3</kbd> New purchase
          </button>
        )}
      </div>
      <div className="filters">
        <input className="search" placeholder="Search purchase no., supplier or invoice no." value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th>
            <th>Purchase no.</th>
            <th>Supplier</th>
            <th>Supplier invoice</th>
            <th>Type</th>
            <th className="right">Items</th>
            <th className="right">Net amount</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/purchases/${r.id}`)}>
              <td>{dateFmt(r.docDate)}</td>
              <td>{r.docNo}</td>
              <td>{r.supplier.name}</td>
              <td>{r.supplierInvoiceNo}</td>
              <td>{r.billType === 'CASH' ? 'Cash' : 'Credit'}</td>
              <td className="right">{r._count.lines}</td>
              <td className="right">{money(r.netAmount)}</td>
              <td>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
        {live.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={6}>{live.length} purchase{live.length === 1 ? '' : 's'} (cancelled excluded)</td>
              <td className="right"><strong>{money(total)}</strong></td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading purchases…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q || from || to ? 'No purchases match these filters.' : 'No purchases yet this year.'}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate('/purchases/new')}>Enter the first purchase (F3)</button>}
        </div>
      )}
    </div>
  );
}
