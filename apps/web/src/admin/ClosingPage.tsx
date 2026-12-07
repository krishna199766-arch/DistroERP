import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, todayIso } from '../format';

interface Check { name: string; ok: boolean; level: 'error' | 'warning'; detail: string; items: string[] }
interface Year { id: number; name: string; startDate: string; endDate: string; isClosed: boolean; lockedUpto: string | null; closedAt: string | null }
interface Status { year: Year; years: Year[]; next: Year | null; closingEntry: { docNo: string; date: string } | null }

function Checks({ checks }: { checks: Check[] }) {
  return (
    <ul className="checks">
      {checks.map((c) => (
        <li key={c.name} className={c.ok ? 'ok' : c.level === 'error' ? 'bad' : 'warn'}>
          <span aria-hidden>{c.ok ? '✔' : c.level === 'error' ? '✖' : '⚠'}</span>
          <div>
            <strong>{c.name}</strong> <span className="muted">— {c.detail}</span>
            {!c.ok && c.items.length > 0 && <ul className="small">{c.items.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Day end, month end and year end. Locking the books up to a day stops anything dated on or before it from being
 * entered, changed or cancelled; year end closes income and expenses into reserves and opens the next year.
 */
export default function ClosingPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('tools.periodClose');
  const [tab, setTab] = useState<'day' | 'month' | 'year'>('day');
  const [status, setStatus] = useState<Status | null>(null);
  const [date, setDate] = useState(todayIso());
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [day, setDay] = useState<any>(null);
  const [mon, setMon] = useState<any>(null);
  const [yr, setYr] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(() => api<Status>('/closing/status').then(setStatus).catch((e) => setError(e.message)), []);
  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => {
    setError('');
    if (tab === 'day') api<any>(`/closing/day-end?date=${date}`).then(setDay).catch((e) => setError(e.message));
    if (tab === 'month') api<any>(`/closing/month-end?month=${month}`).then(setMon).catch((e) => setError(e.message));
    if (tab === 'year') api<any>('/closing/year-end').then(setYr).catch((e) => setError(e.message));
  }, [tab, date, month, status]);

  const lock = async (upto: string | null, what: string) => {
    if (!window.confirm(upto ? `Lock the books up to ${dateFmt(upto)}?\n\nNothing dated on or before it can be entered, changed or cancelled until the lock is moved back.` : 'Remove the lock? Earlier days can be changed again.')) return;
    setBusy(true);
    setError('');
    try {
      await api('/closing/lock', { method: 'POST', json: { upto } });
      setNotice(upto ? `${what} done: books locked up to ${dateFmt(upto)}.` : 'Lock removed.');
      await loadStatus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const closeYear = async () => {
    if (!status || !window.confirm(`Close financial year ${status.year.name}?\n\nIncome and expenses are moved into Profit & Loss A/c (reserves), ${status.next ? status.next.name : 'the next year'} is opened, and ${status.year.name} is locked. It can be reopened later if needed.`)) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<any>('/closing/year-end/close', { method: 'POST' });
      setNotice(`${r.closed} closed. ₹ ${money(r.transferredToReserves)} moved to reserves; year ${r.nextYear.name} is open — sign out and choose it to continue.`);
      await loadStatus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reopen = async () => {
    if (!status || !window.confirm(`Reopen ${status.year.name}? Its closing entry is removed so it can be corrected; close it again afterwards.`)) return;
    try {
      await api(`/closing/year-end/${status.year.id}/reopen`, { method: 'POST' });
      setNotice(`${status.year.name} reopened. The lock is still at ${status.year.lockedUpto ? dateFmt(status.year.lockedUpto) : 'none'}; move it back to make changes.`);
      await loadStatus();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!rights?.canView) return <div className="page">You don't have access to period closing.</div>;
  const y = status?.year;
  const s = day?.summary;

  return (
    <div className="page">
      <div className="form-head">
        <h2>Day end &amp; period closing</h2>
        <div className="seg" role="tablist">
          {(['day', 'month', 'year'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'day' ? 'Day end' : t === 'month' ? 'Month end' : 'Year end'}</button>)}
        </div>
        <span className="grow" />
        {y && (
          <span className="muted">
            {y.name}: {y.isClosed ? <strong className="bad-text">closed</strong> : y.lockedUpto ? <>locked up to <strong>{dateFmt(y.lockedUpto)}</strong></> : 'open, not locked'}
            {rights.canEdit && !y.isClosed && y.lockedUpto && <button className="link" disabled={busy} onClick={() => lock(null, 'Unlock')}>Unlock</button>}
          </span>
        )}
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      {tab === 'day' && (
        <>
          <div className="filters">
            <label>Day <input type="date" value={date} min={y ? isoDay(y.startDate) : undefined} max={y ? isoDay(y.endDate) : undefined} onChange={(e) => setDate(e.target.value)} /></label>
            <button onClick={() => window.print()}>Print</button>
          </div>
          {s && (
            <div className="day-end">
              <table className="grid compact">
                <tbody>
                  <tr><th>Sales bills</th><td className="right">{s.sales.count}{s.sales.cancelled ? <span className="muted small"> (+{s.sales.cancelled} cancelled)</span> : ''}</td><td className="right">₹ {money(s.sales.total)}</td></tr>
                  <tr><td className="muted">· cash / credit</td><td /><td className="right muted">₹ {money(s.sales.cash)} / ₹ {money(s.sales.credit)}</td></tr>
                  <tr><td className="muted">· gross profit (before GST)</td><td /><td className="right muted">₹ {money(s.sales.total ? s.sales.total - s.sales.cost : 0)}</td></tr>
                  <tr><th>Sales returns</th><td className="right">{s.salesReturns.count}</td><td className="right">₹ {money(s.salesReturns.total)}</td></tr>
                  <tr><th>Purchases</th><td className="right">{s.purchases.count}</td><td className="right">₹ {money(s.purchases.total)}</td></tr>
                  <tr><th>Purchase returns</th><td className="right">{s.purchaseReturns.count}</td><td className="right">₹ {money(s.purchaseReturns.total)}</td></tr>
                  <tr><th>Receipts</th><td className="right">{s.receipts.count}</td><td className="right">₹ {money(s.receipts.total)}</td></tr>
                  {Object.entries(s.receipts.byMode as Record<string, number>).map(([m, v]) => <tr key={`r${m}`}><td className="muted">· {m.toLowerCase()}</td><td /><td className="right muted">₹ {money(v)}</td></tr>)}
                  <tr><th>Payments</th><td className="right">{s.payments.count}</td><td className="right">₹ {money(s.payments.total)}</td></tr>
                  <tr><th>Expenses</th><td className="right">{s.expenses.count}</td><td className="right">₹ {money(s.expenses.total)}</td></tr>
                  <tr><th>Delivery challans / transfers</th><td className="right">{s.challans} / {s.transfers}</td><td /></tr>
                </tbody>
              </table>
              <table className="grid compact">
                <thead><tr><th>Cash</th><th className="right">Opening</th><th className="right">In</th><th className="right">Out</th><th className="right">Closing</th></tr></thead>
                <tbody>{s.cash.map((c: any) => <tr key={c.id}><td>{c.name}</td><td className="right">{money(c.opening)}</td><td className="right">{money(c.received)}</td><td className="right">{money(c.paid)}</td><td className="right"><strong>{money(c.closing)}</strong></td></tr>)}</tbody>
              </table>
            </div>
          )}
          {day && (
            <>
              <h3>Before closing the day</h3>
              <Checks checks={day.checks} />
              {rights.canEdit && day.canLock && <button className="primary" disabled={busy} onClick={() => lock(date, 'Day end')}>Close the day: lock up to {dateFmt(date)}</button>}
              {day.locked && <p className="muted">This day is locked.</p>}
            </>
          )}
        </>
      )}

      {tab === 'month' && (
        <>
          <div className="filters"><label>Month <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label></div>
          {mon && (
            <>
              <p>
                {dateFmt(mon.from)} – {dateFmt(mon.to)} · gross profit <strong>₹ {money(mon.result.grossProfit)}</strong> · net profit <strong className={mon.result.netProfit < 0 ? 'bad-text' : ''}>₹ {money(mon.result.netProfit)}</strong>
              </p>
              <Checks checks={mon.checks} />
              {rights.canEdit && mon.canLock && <button className="primary" disabled={busy} onClick={() => lock(isoDay(mon.to), 'Month end')}>Close the month: lock up to {dateFmt(mon.to)}</button>}
              {!mon.canLock && !mon.locked && <p className="muted small">The month can be locked once it is over and nothing marked ✖ is left.</p>}
              {mon.locked && <p className="muted">This month is locked.</p>}
            </>
          )}
        </>
      )}

      {tab === 'year' && yr && status && (
        <>
          <p>
            Year <strong>{status.year.name}</strong> ({dateFmt(status.year.startDate)} – {dateFmt(status.year.endDate)}) · net profit <strong>₹ {money(yr.netProfit)}</strong> · closing stock <strong>₹ {money(yr.closingStock)}</strong>
            {status.closingEntry && <span className="muted"> · closing entry {status.closingEntry.docNo} on {dateFmt(status.closingEntry.date)}</span>}
          </p>
          {status.year.isClosed ? (
            <>
              <p className="ok-text">Closed{status.year.closedAt ? ` on ${dateFmt(status.year.closedAt)}` : ''}. Customers, suppliers, bank, cash and stock carry on into {status.next?.name ?? 'the next year'}.</p>
              {rights.canEdit && <button className="danger-btn" onClick={reopen}>Reopen {status.year.name}</button>}
            </>
          ) : (
            <>
              <Checks checks={yr.checks} />
              <p className="muted small">
                Closing moves this year's income and expense balances into “Profit &amp; Loss A/c” under Reserves and Surplus, dated the first day of the
                next year, opens {status.next?.name ?? 'the next year'} if it is not there yet, and locks {status.year.name}. Balances of parties, bank,
                cash and stock are not copied: they simply continue.
              </p>
              {rights.canEdit && <button className="primary" disabled={!yr.ready || busy} onClick={closeYear}>Close year {status.year.name}</button>}
            </>
          )}
          <h3>Financial years</h3>
          <table className="grid compact">
            <thead><tr><th>Year</th><th>From</th><th>To</th><th>Locked up to</th><th>Status</th></tr></thead>
            <tbody>{status.years.map((x) => <tr key={x.id}><td>{x.name}</td><td>{dateFmt(x.startDate)}</td><td>{dateFmt(x.endDate)}</td><td>{x.lockedUpto ? dateFmt(x.lockedUpto) : ''}</td><td>{x.isClosed ? 'Closed' : 'Open'}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </div>
  );
}
