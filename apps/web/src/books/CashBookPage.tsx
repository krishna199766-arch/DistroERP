import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, todayIso } from '../format';
import { PeriodFilter } from './common';
import { Statement, StatementTable } from './LedgerPage';

type Book = Statement & { accounts: { id: number; name: string; type: string }[] };

/** Cash book / bank book: statement of a cash or bank account. Defaults to this month. */
export default function CashBookPage() {
  const { session, rightsFor } = useAuth();
  const [accountId, setAccountId] = useState<number | null>(null);
  const today = todayIso();
  const [from, setFrom] = useState(() => {
    const first = `${today.slice(0, 8)}01`;
    return first < isoDay(session!.year.startDate) ? isoDay(session!.year.startDate) : first;
  });
  const [to, setTo] = useState(today > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : today);
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    api<Book>(`/books/cashbook?${new URLSearchParams({ ...(accountId ? { accountId: String(accountId) } : {}), from, to })}`)
      .then((b) => {
        setBook(b);
        if (!accountId) setAccountId(b.ledger.id);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, from, to]);

  if (!rightsFor('accounts.cashbook')?.canView) return <div className="page">You don't have access to the cash / bank book.</div>;

  return (
    <div className="page">
      <div className="form-head"><h2>{book?.ledger.type === 'BANK' ? 'Bank book' : 'Cash book'}</h2></div>
      <div className="filters">
        <label>
          Account{' '}
          <select value={accountId ?? ''} onChange={(e) => setAccountId(Number(e.target.value))} style={{ width: 260 }}>
            {book?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.type === 'BANK' ? ' (bank)' : ''}</option>)}
          </select>
        </label>
        <PeriodFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
      </div>
      {error && <div className="error">{error}</div>}
      {book && (
        <>
          <div className="book-summary">
            <div><span className="muted">Opening</span><strong>{money2(book.opening)}</strong></div>
            <div><span className="muted">Money in</span><strong className="ok-text">{money2(book.totalDebit)}</strong></div>
            <div><span className="muted">Money out</span><strong className="bad-text">{money2(book.totalCredit)}</strong></div>
            <div><span className="muted">Closing on {dateFmt(book.to)}</span><strong>{money2(book.closing)}</strong></div>
          </div>
          <StatementTable s={book} />
        </>
      )}
    </div>
  );
}

const money2 = (n: number) => `₹ ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
