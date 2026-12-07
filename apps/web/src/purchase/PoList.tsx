import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt } from '../format';

export const PO_STATE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: 'Open', cls: '' },
  PART_RECEIVED: { label: 'Part received', cls: 'warn-text' },
  RECEIVED: { label: 'Received', cls: 'muted' },
  CLOSED: { label: 'Closed', cls: 'muted' },
  CANCELLED: { label: 'Cancelled', cls: 'muted' },
};

interface Row {
  id: number; docNo: string; docDate: string; supplierName: string; deliveryDate: string | null; reference: string | null;
  items: number; ordered: number; received: number; pending: number; pendingValue: number; state: string;
}

/** Purchase order register: still to receive by default, everything on request. F3 new PO. */
export default function PoList() {
  const navigate = useNavigate();
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.purchaseOrder');
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'pending' | 'all'>('pending');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/purchase-orders?${new URLSearchParams({ q, show })}`).then((r) => { setRows(r); setLoaded(true); }).catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, show]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate('/purchase-orders/new'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);

  if (!rights?.canView) return <div className="page">You don't have access to purchase orders.</div>;
  const today = new Date().toISOString().slice(0, 10);
  const pendingValue = rows.reduce((s, r) => s + r.pendingValue, 0);

  return (
    <div className="page">
      <div className="form-head">
        <h2>Purchase orders</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={show === 'pending'} className={show === 'pending' ? 'on' : ''} onClick={() => setShow('pending')}>To receive</button>
          <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All POs</button>
        </div>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate('/purchase-orders/new')}><kbd>F3</kbd> New PO</button>}
      </div>
      <div className="filters"><input className="search" placeholder="Search PO no., supplier or reference" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th><th>PO</th><th>Supplier</th><th>Reference</th><th>Due by</th>
            <th className="right">Items</th><th className="right">Ordered</th><th className="right">Received</th><th className="right">Pending</th><th className="right">Pending value</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const live = r.state === 'OPEN' || r.state === 'PART_RECEIVED';
            const late = !!r.deliveryDate && r.deliveryDate.slice(0, 10) < today && live;
            const st = PO_STATE[r.state] ?? { label: r.state, cls: '' };
            return (
              <tr key={r.id} className={r.state === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/purchase-orders/${r.id}`)}>
                <td className="nowrap">{dateFmt(r.docDate)}</td>
                <td className="nowrap">{r.docNo}</td>
                <td>{r.supplierName}</td>
                <td className="muted">{r.reference ?? ''}</td>
                <td className={late ? 'bad-text' : 'muted'}>{r.deliveryDate ? `${late ? '⚠ ' : ''}${dateFmt(r.deliveryDate)}` : ''}</td>
                <td className="right">{r.items}</td>
                <td className="right">{qtyFmt(r.ordered)}</td>
                <td className="right">{r.received ? qtyFmt(r.received) : ''}</td>
                <td className="right"><strong>{r.pending ? qtyFmt(r.pending) : ''}</strong></td>
                <td className="right">{r.pendingValue ? money(r.pendingValue) : ''}</td>
                <td className={st.cls}>{st.label}</td>
              </tr>
            );
          })}
        </tbody>
        {rows.length > 0 && <tfoot><tr><td colSpan={9}>{rows.length} PO{rows.length === 1 ? '' : 's'}</td><td className="right"><strong>{money(pendingValue)}</strong></td><td /></tr></tfoot>}
      </table>
      {!loaded && !error && <div className="empty">Loading…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q ? 'No purchase orders match.' : show === 'pending' ? 'Nothing on order.' : 'No purchase orders yet.'}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate('/purchase-orders/new')}>Raise a PO (F3)</button>}
        </div>
      )}
    </div>
  );
}
