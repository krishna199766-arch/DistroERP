import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt } from '../format';

export const CHALLAN_STATE: Record<string, { label: string; cls: string }> = {
  UNBILLED: { label: 'Not billed', cls: 'warn-text' },
  PART_BILLED: { label: 'Part billed', cls: 'warn-text' },
  BILLED: { label: 'Billed', cls: 'muted' },
  CANCELLED: { label: 'Cancelled', cls: 'muted' },
};

interface Row {
  id: number; docNo: string; docDate: string; customerId: number; customerName: string; godown: string; orderNo: string | null; vehicleNo: string | null;
  items: number; qty: number; billed: number; value: number; pendingValue: number; state: string;
}

/**
 * Delivery challans: goods sent ahead of the invoice. Unbilled ones by default; tick challans of one customer and
 * "Make bill" to invoice them together. F3 new.
 */
export default function ChallanList() {
  const navigate = useNavigate();
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.deliveryChallan');
  const canBill = !!rightsFor('inventory.sale')?.canAdd;
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'pending' | 'all'>('pending');
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/delivery-challans?${new URLSearchParams({ q, show })}`)
        .then((r) => { setRows(r); setLoaded(true); })
        .catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, show]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate('/delivery-challans/new'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights]);

  if (!rights?.canView) return <div className="page">You don't have access to delivery challans.</div>;
  const billable = (r: Row) => r.state === 'UNBILLED' || r.state === 'PART_BILLED';
  const pickedRows = rows.filter((r) => picked.includes(r.id));
  const customer = pickedRows[0]?.customerId;
  const toggle = (r: Row) => setPicked((p) => (p.includes(r.id) ? p.filter((x) => x !== r.id) : [...p, r.id]));
  const pendingValue = rows.filter(billable).reduce((s, r) => s + r.pendingValue, 0);

  return (
    <div className="page">
      <div className="form-head">
        <h2>Delivery challans</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={show === 'pending'} className={show === 'pending' ? 'on' : ''} onClick={() => setShow('pending')}>To bill</button>
          <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All challans</button>
        </div>
        <span className="grow" />
        {canBill && (
          <button disabled={!pickedRows.length} onClick={() => navigate(`/sales/new?dc=${picked.join(',')}`)} title="Tick unbilled challans of one customer">
            Make bill{pickedRows.length ? ` from ${pickedRows.length}` : ''}
          </button>
        )}
        {rights.canAdd && <button className="primary" onClick={() => navigate('/delivery-challans/new')}><kbd>F3</kbd> New challan</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder="Search challan no., customer or vehicle" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            {canBill && <th style={{ width: 32 }} aria-label="Pick to bill" />}
            <th>Date</th><th>Challan</th><th>Customer</th><th>Order</th><th>Vehicle</th><th>Godown</th>
            <th className="right">Items</th><th className="right">Qty</th><th className="right">Billed</th><th className="right">Value</th><th className="right">To bill</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const st = CHALLAN_STATE[r.state] ?? { label: r.state, cls: '' };
            const can = billable(r) && (!customer || customer === r.customerId);
            return (
              <tr key={r.id} className={r.state === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/delivery-challans/${r.id}`)}>
                {canBill && (
                  <td onClick={(e) => e.stopPropagation()}>
                    {billable(r) && <input type="checkbox" aria-label={`Bill ${r.docNo}`} disabled={!can && !picked.includes(r.id)} checked={picked.includes(r.id)} onChange={() => toggle(r)} />}
                  </td>
                )}
                <td className="nowrap">{dateFmt(r.docDate)}</td>
                <td className="nowrap">{r.docNo}</td>
                <td>{r.customerName}</td>
                <td className="muted">{r.orderNo ?? ''}</td>
                <td className="muted">{r.vehicleNo ?? ''}</td>
                <td className="muted">{r.godown}</td>
                <td className="right">{r.items}</td>
                <td className="right">{qtyFmt(r.qty)}</td>
                <td className="right">{r.billed ? qtyFmt(r.billed) : ''}</td>
                <td className="right">{money(r.value)}</td>
                <td className="right"><strong>{r.pendingValue ? money(r.pendingValue) : ''}</strong></td>
                <td className={st.cls}>{st.label}</td>
              </tr>
            );
          })}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={canBill ? 11 : 10}>{rows.length} challan{rows.length === 1 ? '' : 's'} · value still to bill</td>
              <td className="right"><strong>{money(pendingValue)}</strong></td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q ? 'No challans match.' : show === 'pending' ? 'No challans waiting to be billed.' : 'No delivery challans yet.'}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate('/delivery-challans/new')}>New challan (F3)</button>}
        </div>
      )}
    </div>
  );
}
