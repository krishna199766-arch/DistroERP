import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

interface Row {
  id: number; docNo: string; docDate: string; customerName: string; billType: string; netAmount: string; costAmount: string; taxableAmount: string; status: string;
  _count: { lines: number };
}

/** Sales register with search, date range and day totals. */
export default function SalesList() {
  const navigate = useNavigate();
  const { rightsFor, session } = useAuth();
  const rights = rightsFor('inventory.sale');
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/sales?${new URLSearchParams({ q, from, to })}`)
        .then((r) => { setRows(r); setLoaded(true); })
        .catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate('/sales/new'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);

  if (!rights?.canView) return <div className="page">You don't have access to sales bills.</div>;
  const live = rows.filter((r) => r.status !== 'CANCELLED');
  const sum = (k: keyof Row) => live.reduce((s, r) => s + Number(r[k]), 0);
  const cash = live.filter((r) => r.billType === 'CASH').reduce((s, r) => s + Number(r.netAmount), 0);

  return (
    <div className="page">
      <div className="form-head">
        <h2>Sales bills · FY {session!.year.name}</h2>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate('/sales/new')}><kbd>F3</kbd> New bill</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder="Search invoice no. or customer" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th><th>Invoice no.</th><th>Customer</th><th>Type</th><th className="right">Items</th>
            <th className="right">Taxable</th><th className="right">Bill amount</th><th className="right">Profit</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/sales/${r.id}`)}>
              <td>{dateFmt(r.docDate)}</td>
              <td>{r.docNo}</td>
              <td>{r.customerName}</td>
              <td>{r.billType === 'CASH' ? 'Cash' : 'Credit'}</td>
              <td className="right">{r._count.lines}</td>
              <td className="right">{money(r.taxableAmount)}</td>
              <td className="right">{money(r.netAmount)}</td>
              <td className="right">{money(Number(r.taxableAmount) - Number(r.costAmount))}</td>
              <td>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
        {live.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={5}>{live.length} bill{live.length === 1 ? '' : 's'} · cash ₹ {money(cash)} · credit ₹ {money(sum('netAmount') - cash)}</td>
              <td className="right">{money(sum('taxableAmount'))}</td>
              <td className="right"><strong>{money(sum('netAmount'))}</strong></td>
              <td className="right">{money(sum('taxableAmount') - sum('costAmount'))}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading bills…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q || from || to ? 'No bills match these filters.' : 'No sales bills yet this year.'}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate('/sales/new')}>Make the first bill (F3)</button>}
        </div>
      )}
    </div>
  );
}
