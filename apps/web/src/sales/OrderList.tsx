import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt } from '../format';

export const ORDER_STATE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: 'Open', cls: '' },
  PART_BILLED: { label: 'Part billed', cls: 'warn-text' },
  BILLED: { label: 'Billed', cls: 'muted' },
  CLOSED: { label: 'Closed', cls: 'muted' },
  CANCELLED: { label: 'Cancelled', cls: 'muted' },
  EXPIRED: { label: 'Expired', cls: 'bad-text' },
  CONVERTED: { label: 'Converted to order', cls: 'muted' },
};

export type OrderKind = 'ORDER' | 'QUOTE';
export const ORDER_KIND = {
  ORDER: { path: '/sales-orders', menu: 'inventory.salesOrder', title: 'Sales orders', one: 'order', One: 'Order' },
  QUOTE: { path: '/quotations', menu: 'inventory.quotation', title: 'Quotations', one: 'quotation', One: 'Quotation' },
} as const;

interface Row {
  id: number; docNo: string; docDate: string; customerName: string; deliveryDate: string | null; validUntil: string | null; reference: string | null;
  amount: string; items: number; ordered: number; billed: number; pending: number; pendingValue: number; state: string;
}

/** Sales order or quotation register: open ones by default, everything on request. F3 new. */
export default function OrderList({ kind = 'ORDER' }: { kind?: OrderKind }) {
  const cfg = ORDER_KIND[kind];
  const quote = kind === 'QUOTE';
  const navigate = useNavigate();
  const { rightsFor } = useAuth();
  const rights = rightsFor(cfg.menu);
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'pending' | 'all'>('pending');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/sales-orders?${new URLSearchParams({ q, show, kind })}`)
        .then((r) => { setRows(r); setLoaded(true); })
        .catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, show, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate(`${cfg.path}/new`); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights, cfg.path]);

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;
  const today = new Date().toISOString().slice(0, 10);
  const live = (r: Row) => r.state === 'OPEN' || r.state === 'PART_BILLED';
  const pendingValue = rows.filter(live).reduce((s, r) => s + r.pendingValue, 0);
  const openValue = rows.filter((r) => r.state === 'OPEN').reduce((s, r) => s + Number(r.amount), 0);

  return (
    <div className="page">
      <div className="form-head">
        <h2>{cfg.title}</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={show === 'pending'} className={show === 'pending' ? 'on' : ''} onClick={() => setShow('pending')}>{quote ? 'Open' : 'To bill'}</button>
          <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All {cfg.title.toLowerCase()}</button>
        </div>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate(`${cfg.path}/new`)}><kbd>F3</kbd> New {cfg.one}</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder={`Search ${cfg.one} no., customer or reference`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th><th>{cfg.One}</th><th>Customer</th><th>{quote ? 'Reference' : 'Customer PO'}</th><th>{quote ? 'Valid until' : 'Deliver by'}</th>
            <th className="right">Items</th>
            {quote ? <th className="right">Value</th> : <><th className="right">Ordered</th><th className="right">Billed</th><th className="right">Pending</th><th className="right">Pending value</th></>}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const due = quote ? r.validUntil : r.deliveryDate;
            const late = !quote && !!due && due.slice(0, 10) < today && live(r);
            const st = ORDER_STATE[r.state] ?? { label: r.state, cls: '' };
            return (
              <tr key={r.id} className={r.state === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`${cfg.path}/${r.id}`)}>
                <td className="nowrap">{dateFmt(r.docDate)}</td>
                <td className="nowrap">{r.docNo}</td>
                <td>{r.customerName}</td>
                <td className="muted">{r.reference ?? ''}</td>
                <td className={late ? 'bad-text' : 'muted'}>{due ? `${late ? '⚠ ' : ''}${dateFmt(due)}` : ''}</td>
                <td className="right">{r.items}</td>
                {quote ? <td className="right">{money(r.amount)}</td> : (<>
                  <td className="right">{qtyFmt(r.ordered)}</td>
                  <td className="right">{r.billed ? qtyFmt(r.billed) : ''}</td>
                  <td className="right"><strong>{r.pending ? qtyFmt(r.pending) : ''}</strong></td>
                  <td className="right">{r.pendingValue ? money(r.pendingValue) : ''}</td>
                </>)}
                <td className={st.cls}>{st.label}</td>
              </tr>
            );
          })}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={quote ? 6 : 9}>{rows.length} {cfg.one}{rows.length === 1 ? '' : 's'}{quote ? ' · open value' : ''}</td>
              <td className="right"><strong>{money(quote ? openValue : pendingValue)}</strong></td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q ? `No ${cfg.title.toLowerCase()} match.` : show === 'pending' ? (quote ? 'No open quotations.' : 'No orders waiting to be billed.') : `No ${cfg.title.toLowerCase()} yet.`}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate(`${cfg.path}/new`)}>New {cfg.one} (F3)</button>}
        </div>
      )}
    </div>
  );
}
