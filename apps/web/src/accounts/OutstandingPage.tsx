import ShareButton from '../io/ShareButton';
import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

interface Bill { billType: string; billId: number | null; billNo: string; billDate: string; dueDate: string; amount: number; balance: number; daysOverdue: number }
interface Row {
  partyId: number; partyName: string; creditLimit: number; balance: number; onAccount: number; overdueBills: number; overdueAmount: number;
  bills: Bill[]; ageing: { notDue: number; d0_30: number; d31_60: number; d61_90: number; d90plus: number };
}
const BUCKETS = [
  ['notDue', 'Not due'], ['d0_30', '1–30 days'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['d90plus', 'Over 90'],
] as const;

/** Who owes what (customers) / what we owe (suppliers), with ageing by days overdue. */
export default function OutstandingPage() {
  const { rightsFor } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(null);
    setOpen(null);
    api<Row[]>(`/outstanding?kind=${kind}`).then(setRows).catch((e) => setError(e.message));
  }, [kind]);

  if (!rightsFor('accounts.outstanding')?.canView) return <div className="page">You don't have access to the outstanding report.</div>;
  const shown = (rows ?? []).filter((r) => r.partyName.toLowerCase().includes(q.trim().toLowerCase()));
  const sum = (f: (r: Row) => number) => shown.reduce((s, r) => s + f(r), 0);
  const canCollect = kind === 'CUSTOMER' ? rightsFor('accounts.receipt')?.canAdd : rightsFor('accounts.payment')?.canAdd;

  return (
    <div className="page">
      <div className="form-head">
        <h2>Outstanding & ageing</h2>
        <div className="seg" role="tablist" aria-label="Customers or suppliers">
          <button role="tab" aria-selected={kind === 'CUSTOMER'} className={kind === 'CUSTOMER' ? 'on' : ''} onClick={() => setKind('CUSTOMER')}>Customers (receivable)</button>
          <button role="tab" aria-selected={kind === 'SUPPLIER'} className={kind === 'SUPPLIER' ? 'on' : ''} onClick={() => setKind('SUPPLIER')}>Suppliers (payable)</button>
        </div>
        <span className="grow" />
        <span className="muted small">As of today · click a row for its bills</span>
      </div>
      <div className="filters">
        <input className="search" placeholder={`Search ${kind === 'CUSTOMER' ? 'customer' : 'supplier'}`} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <div className="error">{error}</div>}
      {rows === null ? (
        <div className="empty">Loading…</div>
      ) : (
        <table className="grid">
          <thead>
            <tr>
              <th>{kind === 'CUSTOMER' ? 'Customer' : 'Supplier'}</th>
              {BUCKETS.map(([, label]) => <th key={label} className="right">{label}</th>)}
              <th className="right">On account</th>
              <th className="right">Balance</th>
              {kind === 'CUSTOMER' && <th className="right">Credit limit</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Fragment key={r.partyId}>
                <tr className={open === r.partyId ? 'sel' : ''} onClick={() => setOpen(open === r.partyId ? null : r.partyId)}>
                  <td>
                    {r.partyName}
                    {r.overdueBills > 0 && <span className="bad-text small"> · {r.overdueBills} overdue</span>}
                  </td>
                  {BUCKETS.map(([k]) => (
                    <td key={k} className={`right ${k !== 'notDue' && r.ageing[k] > 0 ? (k === 'd90plus' || k === 'd61_90' ? 'bad-text' : 'warn-text') : ''}`}>
                      {r.ageing[k] ? money(r.ageing[k]) : ''}
                    </td>
                  ))}
                  <td className="right muted">{r.onAccount ? `− ${money(r.onAccount)}` : ''}</td>
                  <td className="right"><strong>{money(r.balance)}</strong></td>
                  {kind === 'CUSTOMER' && (
                    <td className={`right ${r.creditLimit && r.balance > r.creditLimit ? 'bad-text' : 'muted'}`}>{r.creditLimit ? money(r.creditLimit) : '—'}</td>
                  )}
                </tr>
                {open === r.partyId && (
                  <tr className="detail-row">
                    <td colSpan={kind === 'CUSTOMER' ? 9 : 8}>
                      {kind === 'CUSTOMER' && rightsFor('accounts.outstanding')?.canView && <div style={{ float: 'right' }} onClick={(e) => e.stopPropagation()}><ShareButton type="REMINDER" id={r.partyId} label="Send reminder…" /></div>}
                      <table className="inner">
                        <thead><tr><th>Bill</th><th>Date</th><th>Due</th><th className="right">Overdue</th><th className="right">Amount</th><th className="right">Balance</th></tr></thead>
                        <tbody>
                          {r.bills.map((b) => (
                            <tr key={`${b.billType}-${b.billId}`}>
                              <td>
                                {b.billId ? (
                                  <button className="link" onClick={() => navigate(`${b.billType === 'SALE' ? '/sales' : '/purchases'}/${b.billId}`)}>{b.billNo}</button>
                                ) : b.billNo}
                              </td>
                              <td>{dateFmt(b.billDate)}</td>
                              <td>{dateFmt(b.dueDate)}</td>
                              <td className={`right ${b.daysOverdue ? 'bad-text' : 'muted'}`}>{b.daysOverdue ? `${b.daysOverdue} days` : 'not due'}</td>
                              <td className="right">{money(b.amount)}</td>
                              <td className="right"><strong>{money(b.balance)}</strong></td>
                            </tr>
                          ))}
                          {!r.bills.length && <tr><td colSpan={6} className="muted">No open bills; balance is opening/advance only.</td></tr>}
                        </tbody>
                      </table>
                      {canCollect && (
                        <button className="primary" onClick={() => navigate(kind === 'CUSTOMER' ? '/receipts/new' : '/payments/new')}>
                          {kind === 'CUSTOMER' ? 'Take a receipt' : 'Make a payment'}
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr>
                <td>{shown.length} {kind === 'CUSTOMER' ? 'customer' : 'supplier'}{shown.length === 1 ? '' : 's'}</td>
                {BUCKETS.map(([k]) => <td key={k} className="right">{money(sum((r) => r.ageing[k]))}</td>)}
                <td className="right">− {money(sum((r) => r.onAccount))}</td>
                <td className="right"><strong>{money(sum((r) => r.balance))}</strong></td>
                {kind === 'CUSTOMER' && <td />}
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {rows !== null && !shown.length && <div className="empty">{q ? 'Nobody matches that search.' : `No outstanding ${kind === 'CUSTOMER' ? 'from customers' : 'to suppliers'}.`}</div>}
    </div>
  );
}
