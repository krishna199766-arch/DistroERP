import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, todayIso } from '../format';

interface Group { group: string; nature: string; ledgers: { id: number; name: string; group: string | null; debit: number; credit: number }[]; debit: number; credit: number }
interface TB { asOf: string; groups: Group[]; openingStock: number; openingDifference: number; totalDebit: number; totalCredit: number; balanced: boolean }

/** Closing balance of every ledger, grouped; debits must equal credits. */
export default function TrialBalancePage() {
  const { session, rightsFor } = useAuth();
  const today = todayIso();
  const [asOf, setAsOf] = useState(today > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : today);
  const [tb, setTb] = useState<TB | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api<TB>(`/books/trial-balance?asOf=${asOf}`).then(setTb).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asOf]);

  const rebuild = async () => {
    if (!window.confirm('Re-post every document into the books? Use this after importing data or if a balance looks wrong.')) return;
    setBusy(true);
    try {
      const r = await api<{ documents: number }>('/books/rebuild', { method: 'POST' });
      setMsg(`${r.documents} documents re-posted.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!rightsFor('accounts.trialBalance')?.canView) return <div className="page">You don't have access to the trial balance.</div>;
  const allCollapsed = tb ? tb.groups.every((g) => collapsed[g.group]) : false;

  return (
    <div className="page narrow-page" style={{ maxWidth: 980 }}>
      <div className="form-head">
        <h2>Trial balance</h2>
        <span className="grow" />
        <label className="muted">As on <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} style={{ width: 160 }} /></label>
        {tb && <button onClick={() => setCollapsed(allCollapsed ? {} : Object.fromEntries(tb.groups.map((g) => [g.group, true])))}>{allCollapsed ? 'Show ledgers' : 'Groups only'}</button>}
        {rightsFor('master.company')?.canEdit && <button onClick={rebuild} disabled={busy}>{busy ? 'Rebuilding…' : 'Rebuild books'}</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {msg && <div className="notice">{msg}</div>}
      {tb && (
        <>
          <div className={tb.balanced ? 'notice' : 'error'} role="status">
            {tb.balanced ? `Tallied: debit and credit both ₹ ${money(tb.totalDebit)} as on ${dateFmt(tb.asOf)}.` : `Does not tally: debit ₹ ${money(tb.totalDebit)}, credit ₹ ${money(tb.totalCredit)}. Use "Rebuild books".`}
          </div>
          <table className="grid tb">
            <thead><tr><th>Particulars</th><th className="right">Debit</th><th className="right">Credit</th></tr></thead>
            <tbody>
              {tb.groups.map((g) => (
                <Fragment key={g.group}>
                  <tr className="group-row" onClick={() => setCollapsed((c) => ({ ...c, [g.group]: !c[g.group] }))}>
                    <td><span aria-hidden>{collapsed[g.group] ? '▸' : '▾'}</span> <strong>{g.group}</strong></td>
                    <td className="right"><strong>{g.debit ? money(g.debit) : ''}</strong></td>
                    <td className="right"><strong>{g.credit ? money(g.credit) : ''}</strong></td>
                  </tr>
                  {!collapsed[g.group] && g.ledgers.map((l) => (
                    <tr key={l.id} className="ledger-row">
                      <td><Link to={`/books/ledger?id=${l.id}`}>{l.name}</Link>{l.group && <span className="muted small"> · {l.group}</span>}</td>
                      <td className="right">{l.debit ? money(l.debit) : ''}</td>
                      <td className="right">{l.credit ? money(l.credit) : ''}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {tb.openingStock > 0.004 && (
                <tr className="group-row">
                  <td><strong><Link to="/opening-stock">Opening stock</Link></strong></td>
                  <td className="right"><strong>{money(tb.openingStock)}</strong></td>
                  <td />
                </tr>
              )}
              {Math.abs(tb.openingDifference) > 0.004 && (
                <tr className="group-row">
                  <td><strong>Difference in opening balances</strong> <span className="muted small">(openings not yet matched; see <Link to="/opening-balances">Opening balances</Link>)</span></td>
                  <td className="right">{tb.openingDifference < 0 ? money(-tb.openingDifference) : ''}</td>
                  <td className="right">{tb.openingDifference > 0 ? money(tb.openingDifference) : ''}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>Total</strong></td>
                <td className="right"><strong>{money(tb.totalDebit)}</strong></td>
                <td className="right"><strong>{money(tb.totalCredit)}</strong></td>
              </tr>
            </tfoot>
          </table>
          <p className="muted small">Click a ledger to open its statement. Closing stock is not a ledger: it is valued in the <Link to="/books/profit-loss">profit &amp; loss</Link> and <Link to="/books/balance-sheet">balance sheet</Link>.</p>
        </>
      )}
    </div>
  );
}
