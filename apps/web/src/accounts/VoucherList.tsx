import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

export const VOUCHER = {
  RECEIPT: { path: '/receipts', menu: 'accounts.receipt', title: 'Receipts', one: 'receipt', party: 'Customer' },
  PAYMENT: { path: '/payments', menu: 'accounts.payment', title: 'Payments', one: 'payment', party: 'Supplier' },
  CREDIT_NOTE: { path: '/credit-notes', menu: 'accounts.creditNote', title: 'Credit notes', one: 'credit note', party: 'Customer' },
  DEBIT_NOTE: { path: '/debit-notes', menu: 'accounts.debitNote', title: 'Debit notes', one: 'debit note', party: 'Supplier' },
} as const;
export type VType = keyof typeof VOUCHER;
export const isNoteType = (t: VType) => t === 'CREDIT_NOTE' || t === 'DEBIT_NOTE';
export const MODE_LABEL: Record<string, string> = { CASH: 'Cash', CHEQUE: 'Cheque', BANK: 'Bank transfer', UPI: 'UPI' };

interface Row {
  id: number; docNo: string; docDate: string; mode: string; amount: string; chequeNo: string | null; reference: string | null; status: string;
  reason: string | null; sourceType: string | null;
  party: { id: number; name: string }; account: { id: number; name: string } | null; _count: { allocations: number };
}

/** Receipt or payment register. */
export default function VoucherList({ type }: { type: VType }) {
  const cfg = VOUCHER[type];
  const navigate = useNavigate();
  const { rightsFor, session } = useAuth();
  const rights = rightsFor(cfg.menu);
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api<Row[]>(`/vouchers?${new URLSearchParams({ type, q, from, to })}`)
        .then((r) => { setRows(r); setLoaded(true); })
        .catch((e) => setError(e.message));
    }, loaded ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, q, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); navigate(`${cfg.path}/new`); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights, cfg.path]);

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;
  const live = rows.filter((r) => r.status !== 'CANCELLED');
  const byMode = (m: string) => live.filter((r) => r.mode === m).reduce((s, r) => s + Number(r.amount), 0);
  const total = live.reduce((s, r) => s + Number(r.amount), 0);
  const note = isNoteType(type);

  return (
    <div className="page">
      <div className="form-head">
        <h2>{cfg.title} · FY {session!.year.name}</h2>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate(`${cfg.path}/new`)}><kbd>F3</kbd> New {cfg.one}</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder={`Search no., ${cfg.party.toLowerCase()}, cheque or UTR`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th><th>No.</th><th>{cfg.party}</th>
            {note ? <th colSpan={3}>Reason</th> : <><th>Mode</th><th>Cheque / ref.</th><th>Account</th></>}
            <th className="right">Bills</th><th className="right">Amount</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`${cfg.path}/${r.id}`)}>
              <td>{dateFmt(r.docDate)}</td>
              <td>{r.docNo}</td>
              <td>{r.party.name}</td>
              {note ? (
                <td colSpan={3}>{r.reason}{r.sourceType && <span className="muted small"> · from a return</span>}</td>
              ) : (
                <>
                  <td>{MODE_LABEL[r.mode] ?? r.mode}</td>
                  <td>{r.chequeNo ?? r.reference ?? ''}</td>
                  <td>{r.account?.name ?? ''}</td>
                </>
              )}
              <td className="right">{r._count.allocations || 'on account'}</td>
              <td className="right">{money(r.amount)}</td>
              <td>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
        {live.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={7}>
                {live.length} {cfg.one}{live.length === 1 ? '' : 's'}
                {!note && ` · cash ₹ ${money(byMode('CASH'))} · cheque ₹ ${money(byMode('CHEQUE'))} · bank/UPI ₹ ${money(byMode('BANK') + byMode('UPI'))}`}
              </td>
              <td className="right"><strong>{money(total)}</strong></td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!loaded && !error && <div className="empty">Loading…</div>}
      {loaded && !rows.length && (
        <div className="empty">
          {q || from || to ? `No ${cfg.title.toLowerCase()} match these filters.` : `No ${cfg.title.toLowerCase()} yet this year.`}
          {rights.canAdd && !q && <button className="link" onClick={() => navigate(`${cfg.path}/new`)}>Enter the first {cfg.one} (F3)</button>}
        </div>
      )}
    </div>
  );
}
