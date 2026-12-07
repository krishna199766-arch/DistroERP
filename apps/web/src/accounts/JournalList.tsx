import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';
import { MODE_LABEL } from './VoucherList';

export const JOURNAL = {
  JOURNAL: { path: '/journals', menu: 'accounts.journal', title: 'Journal vouchers', one: 'journal' },
  EXPENSE: { path: '/expenses', menu: 'accounts.expense', title: 'Expense vouchers', one: 'expense' },
} as const;
export type JType = keyof typeof JOURNAL;

interface Row {
  id: number; docNo: string; docDate: string; amount: string; narration: string | null; status: string;
  mode: string | null; reference: string | null; chequeNo: string | null;
  account: { name: string } | null;
  lines: { debit: string; credit: string; taxAmount: string; ledger: { name: string } }[];
}

/** Journal or expense register. */
export default function JournalList({ type }: { type: JType }) {
  const cfg = JOURNAL[type];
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
      api<Row[]>(`/journals?${new URLSearchParams({ type, q, from, to })}`)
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
  const total = live.reduce((s, r) => s + Number(r.amount), 0);
  const tax = live.reduce((s, r) => s + r.lines.reduce((t, l) => t + Number(l.taxAmount), 0), 0);
  const expense = type === 'EXPENSE';

  /** "Rent" or "Rent, Electricity" for expenses; "Dr Bank / Cr Capital" for journals. */
  const accounts = (r: Row) => {
    if (expense) return r.lines.map((l) => l.ledger.name).join(', ');
    const dr = r.lines.filter((l) => Number(l.debit) > 0).map((l) => l.ledger.name);
    const cr = r.lines.filter((l) => Number(l.credit) > 0).map((l) => l.ledger.name);
    const short = (a: string[]) => (a.length > 2 ? `${a[0]} + ${a.length - 1} more` : a.join(', '));
    return `Dr ${short(dr)} / Cr ${short(cr)}`;
  };

  return (
    <div className="page">
      <div className="form-head">
        <h2>{cfg.title} · FY {session!.year.name}</h2>
        <span className="grow" />
        {rights.canAdd && <button className="primary" onClick={() => navigate(`${cfg.path}/new`)}><kbd>F3</kbd> New {cfg.one}</button>}
      </div>
      <div className="filters">
        <input className="search" placeholder="Search no., account or narration" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Date</th><th>No.</th><th>{expense ? 'Expense' : 'Accounts'}</th>
            {expense && <><th>Paid from</th><th>Mode</th></>}
            <th>Narration</th>
            {expense && <th className="right">GST</th>}
            <th className="right">Amount</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`${cfg.path}/${r.id}`)}>
              <td className="nowrap">{dateFmt(r.docDate)}</td>
              <td className="nowrap">{r.docNo}</td>
              <td>{accounts(r)}</td>
              {expense && <><td>{r.account?.name ?? ''}</td><td>{MODE_LABEL[r.mode ?? ''] ?? r.mode}{r.chequeNo || r.reference ? <span className="muted small"> · {r.chequeNo ?? r.reference}</span> : null}</td></>}
              <td className="muted">{r.narration ?? ''}</td>
              {expense && <td className="right">{money(r.lines.reduce((t, l) => t + Number(l.taxAmount), 0))}</td>}
              <td className="right">{money(r.amount)}</td>
              <td>{r.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</td>
            </tr>
          ))}
        </tbody>
        {live.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={expense ? 6 : 4}>{live.length} {cfg.one}{live.length === 1 ? '' : 's'}</td>
              {expense && <td className="right">{money(tax)}</td>}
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
