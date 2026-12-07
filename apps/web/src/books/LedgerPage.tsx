import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money } from '../format';
import TypeAhead from '../components/TypeAhead';
import { DOC_LABEL, DocLink, DrCr, PeriodFilter } from './common';

interface LedgerOpt { id: number; code: string; name: string; type: string; group: { name: string } | null }
interface Entry { id: number; date: string; docNo: string; sourceType: string; sourceId: number; narration: string | null; against: string; debit: number; credit: number; balance: number }
export interface Statement {
  ledger: { id: number; code: string; name: string; type: string; group: string | null };
  from: string; to: string; opening: number; entries: Entry[]; totalDebit: number; totalCredit: number; closing: number;
}
const TYPE_LABEL: Record<string, string> = { CUSTOMER: 'Customer', SUPPLIER: 'Supplier', CASH: 'Cash', BANK: 'Bank', GENERAL: 'Ledger' };

/** The statement table, shared with the cash / bank book. */
export function StatementTable({ s }: { s: Statement }) {
  return (
    <table className="grid">
      <thead>
        <tr><th>Date</th><th>Particulars (against)</th><th>Type</th><th>Doc no.</th><th>Narration</th><th className="right">Debit</th><th className="right">Credit</th><th className="right">Balance</th></tr>
      </thead>
      <tbody>
        <tr className="opening-row">
          <td>{dateFmt(s.from)}</td><td colSpan={4}><strong>Opening balance</strong></td><td /><td /><td className="right"><DrCr value={s.opening} /></td>
        </tr>
        {s.entries.map((e) => (
          <tr key={e.id}>
            <td>{dateFmt(e.date)}</td>
            <td>{e.against || '—'}</td>
            <td className="muted small">{DOC_LABEL[e.sourceType] ?? e.sourceType}</td>
            <td><DocLink type={e.sourceType} id={e.sourceId} no={e.docNo} /></td>
            <td className="muted small">{e.narration}</td>
            <td className="right">{e.debit ? money(e.debit) : ''}</td>
            <td className="right">{e.credit ? money(e.credit) : ''}</td>
            <td className="right"><DrCr value={e.balance} /></td>
          </tr>
        ))}
        {!s.entries.length && <tr><td colSpan={8} className="muted center-col">No entries in this period.</td></tr>}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={5}>Totals for the period · {s.entries.length} entries</td>
          <td className="right"><strong>{money(s.totalDebit)}</strong></td>
          <td className="right"><strong>{money(s.totalCredit)}</strong></td>
          <td className="right"><strong>Closing <DrCr value={s.closing} /></strong></td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Any ledger's statement: opening, every entry with the other side, running balance, closing. */
export default function LedgerPage() {
  const { session, rightsFor } = useAuth();
  const [params, setParams] = useSearchParams();
  const [ledgers, setLedgers] = useState<LedgerOpt[]>([]);
  const [ledgerId, setLedgerId] = useState<number | null>(params.get('id') ? Number(params.get('id')) : null);
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(isoDay(session!.year.endDate));
  const [s, setS] = useState<Statement | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<LedgerOpt[]>('/books/ledgers').then(setLedgers).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!ledgerId) return setS(null);
    setParams({ id: String(ledgerId) }, { replace: true });
    setError('');
    api<Statement>(`/books/ledger?${new URLSearchParams({ ledgerId: String(ledgerId), from, to })}`).then(setS).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledgerId, from, to]);

  if (!rightsFor('accounts.ledger')?.canView) return <div className="page">You don't have access to ledgers.</div>;

  return (
    <div className="page">
      <div className="form-head"><h2>Ledger statement</h2></div>
      <div className="filters">
        <div style={{ width: 380 }}>
          <TypeAhead
            items={ledgers}
            value={ledgerId}
            getId={(l) => l.id}
            getLabel={(l) => l.name}
            getSearch={(l) => `${l.code} ${l.group?.name ?? ''} ${TYPE_LABEL[l.type] ?? ''}`}
            renderItem={(l) => (<><span>{l.name}</span><span className="muted small">{TYPE_LABEL[l.type] ?? l.type}{l.group ? ` · ${l.group.name}` : ''}</span></>)}
            placeholder="Type a ledger: customer, supplier, cash, Sales, Output CGST…"
            autoFocus
            inputProps={{ 'aria-label': 'Ledger' }}
            onPick={(l) => setLedgerId(l.id)}
          />
        </div>
        <PeriodFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
      </div>
      {error && <div className="error">{error}</div>}
      {s && (
        <>
          <p className="muted">
            <strong>{s.ledger.name}</strong> · {TYPE_LABEL[s.ledger.type] ?? s.ledger.type}{s.ledger.group ? ` under ${s.ledger.group}` : ''} · {dateFmt(s.from)} to {dateFmt(s.to)}
          </p>
          <StatementTable s={s} />
        </>
      )}
      {!s && !error && <div className="empty">Choose a ledger to see its statement.</div>}
    </div>
  );
}
