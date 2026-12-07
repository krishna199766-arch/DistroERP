import { Fragment, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, todayIso, isoDay } from '../format';
import { DOC_LABEL, DocLink, PeriodFilter } from './common';

interface Doc { date: string; docNo: string; sourceType: string; sourceId: number; narration: string | null; amount: number; lines: { ledger: string; debit: number; credit: number }[] }
interface DayBook { from: string; to: string; documents: Doc[]; totalDebit: number; totalCredit: number }

/** Every document of a period with its debit and credit lines. Defaults to today. */
export default function DayBookPage() {
  const { session, rightsFor } = useAuth();
  const today = todayIso();
  const clamp = (d: string) => (d < isoDay(session!.year.startDate) ? isoDay(session!.year.startDate) : d > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : d);
  const [from, setFrom] = useState(clamp(today));
  const [to, setTo] = useState(clamp(today));
  const [type, setType] = useState('');
  const [book, setBook] = useState<DayBook | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    api<DayBook>(`/books/daybook?${new URLSearchParams({ from, to })}`).then(setBook).catch((e) => setError(e.message));
  }, [from, to]);

  if (!rightsFor('accounts.daybook')?.canView) return <div className="page">You don't have access to the day book.</div>;
  const docs = (book?.documents ?? []).filter((d) => !type || d.sourceType === type);

  return (
    <div className="page">
      <div className="form-head"><h2>Day book</h2></div>
      <div className="filters">
        <PeriodFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <label>
          Type{' '}
          <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: 180 }}>
            <option value="">All documents</option>
            {Object.entries(DOC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {error && <div className="error">{error}</div>}
      {book && (
        <table className="grid daybook">
          <thead>
            <tr><th>Date</th><th>Type</th><th>Doc no.</th><th>Ledger</th><th className="right">Debit</th><th className="right">Credit</th></tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <Fragment key={`${d.sourceType}-${d.sourceId}`}>
                <tr className="doc-head">
                  <td>{dateFmt(d.date)}</td>
                  <td>{DOC_LABEL[d.sourceType] ?? d.sourceType}</td>
                  <td><DocLink type={d.sourceType} id={d.sourceId} no={d.docNo} /></td>
                  <td className="muted">{d.narration}</td>
                  <td className="right"><strong>{money(d.amount)}</strong></td>
                  <td />
                </tr>
                {d.lines.map((l, i) => (
                  <tr key={`${d.sourceType}-${d.sourceId}-${i}`} className="doc-line">
                    <td /><td /><td />
                    <td>{l.credit ? <span className="indent">To {l.ledger}</span> : <>{l.ledger} <span className="muted small">Dr</span></>}</td>
                    <td className="right">{l.debit ? money(l.debit) : ''}</td>
                    <td className="right">{l.credit ? money(l.credit) : ''}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
            {!docs.length && <tr><td colSpan={6} className="muted center-col">Nothing posted in this period.</td></tr>}
          </tbody>
          {!type && docs.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>{docs.length} document{docs.length === 1 ? '' : 's'}</td>
                <td className="right"><strong>{money(book.totalDebit)}</strong></td>
                <td className="right"><strong>{money(book.totalCredit)}</strong></td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </div>
  );
}
