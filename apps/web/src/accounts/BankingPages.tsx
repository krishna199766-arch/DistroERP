import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, todayIso } from '../format';
import { DOC_ROUTE } from '../books/common';

interface Bank { id: number; code: string; name: string; isActive: boolean }
interface Cheque {
  id: number; type: string; docNo: string; docDate: string; party: string; partyId: number; bank: string; bankId: number;
  chequeNo: string; chequeDate: string; drawnOn: string | null; amount: number; state: 'PDC' | 'PENDING' | 'CLEARED' | 'BOUNCED';
  bankDate: string | null; bouncedAt: string | null; bounceReason: string | null; daysToGo: number | null;
}
const STATE: Record<Cheque['state'], { label: string; cls: string }> = {
  PDC: { label: 'Post-dated', cls: '' },
  PENDING: { label: 'Due · not cleared', cls: 'warn-text' },
  CLEARED: { label: 'Cleared', cls: 'ok-text' },
  BOUNCED: { label: 'Bounced', cls: 'bad-text' },
};

/**
 * Cheque register: cheques received from customers (or issued to suppliers) by state. Post-dated cheques show
 * the days left; a cheque returned by the bank is marked bounced here, which reverses it and puts the bills it
 * paid back on the customer's account.
 */
export function ChequesPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('accounts.cheques');
  const [kind, setKind] = useState<'RECEIVED' | 'ISSUED'>('RECEIVED');
  const [state, setState] = useState('ALL');
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ rows: Cheque[]; totals: Record<string, number> } | null>(null);
  const [bounce, setBounce] = useState<{ c: Cheque; date: string; reason: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api<{ rows: Cheque[]; totals: Record<string, number> }>(`/banking/cheques?${new URLSearchParams({ kind, state, q })}`).then(setData).catch((e) => setError(e.message));
  }, [kind, state, q]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const doBounce = async () => {
    if (!bounce) return;
    setError('');
    try {
      await api(`/banking/cheques/${bounce.c.id}/bounce`, { method: 'POST', json: { date: bounce.date, reason: bounce.reason } });
      setNotice(`Cheque ${bounce.c.chequeNo} of ${bounce.c.party} marked bounced on ${dateFmt(bounce.date)}. ${kind === 'RECEIVED' ? 'The bills it paid are due again.' : 'The supplier bills it paid are due again.'}`);
      setBounce(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const unbounce = async (c: Cheque) => {
    if (!window.confirm(`Undo the bounce of cheque ${c.chequeNo}? Use this only if it was marked bounced by mistake.`)) return;
    setError('');
    try {
      await api(`/banking/cheques/${c.id}/unbounce`, { method: 'POST' });
      setNotice(`Bounce of cheque ${c.chequeNo} undone.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!rights?.canView) return <div className="page">You don't have access to the cheque register.</div>;
  const t = data?.totals ?? {};
  return (
    <div className="page">
      <div className="form-head">
        <h2>Cheques</h2>
        <div className="seg" role="radiogroup" aria-label="Cheques">
          <button type="button" role="radio" aria-checked={kind === 'RECEIVED'} className={kind === 'RECEIVED' ? 'on' : ''} onClick={() => setKind('RECEIVED')}>Received</button>
          <button type="button" role="radio" aria-checked={kind === 'ISSUED'} className={kind === 'ISSUED' ? 'on' : ''} onClick={() => setKind('ISSUED')}>Issued</button>
        </div>
        <span className="grow" />
        <Link to="/bank-reconciliation">Bank reconciliation →</Link>
      </div>
      <div className="stat-row">
        {(['PDC', 'PENDING', 'CLEARED', 'BOUNCED'] as const).map((s) => (
          <button key={s} className={`stat ${state === s ? 'on' : ''}`} onClick={() => setState(state === s ? 'ALL' : s)} aria-pressed={state === s}>
            <span className="muted small">{STATE[s].label}</span>
            <strong>₹ {money(t[s] ?? 0)}</strong>
          </button>
        ))}
      </div>
      <div className="filters"><input className="search" placeholder="Search cheque no., party or voucher" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <table className="grid">
        <thead>
          <tr><th>Cheque date</th><th>Cheque no.</th><th>{kind === 'RECEIVED' ? 'From' : 'To'}</th><th>Drawn on</th><th>{kind === 'RECEIVED' ? 'Deposit in' : 'Paid from'}</th><th>Voucher</th><th className="right">Amount</th><th>Status</th><th>Bank date</th><th /></tr>
        </thead>
        <tbody>
          {(data?.rows ?? []).map((c) => (
            <tr key={c.id}>
              <td className="nowrap">{dateFmt(c.chequeDate)}</td>
              <td>{c.chequeNo}</td>
              <td>{c.party}</td>
              <td className="muted">{c.drawnOn ?? ''}</td>
              <td className="muted">{c.bank}</td>
              <td><Link to={`${DOC_ROUTE[c.type]}/${c.id}`}>{c.docNo}</Link></td>
              <td className="right">{money(c.amount)}</td>
              <td className={STATE[c.state].cls}>
                {STATE[c.state].label}
                {c.state === 'PDC' && c.daysToGo != null && <span className="muted small"> · in {c.daysToGo} day{c.daysToGo === 1 ? '' : 's'}</span>}
                {c.state === 'BOUNCED' && <div className="muted small">{dateFmt(c.bouncedAt)} · {c.bounceReason}</div>}
              </td>
              <td className="muted">{c.bankDate ? dateFmt(c.bankDate) : ''}</td>
              <td className="nowrap">
                {rights.canEdit && (c.state === 'PENDING' || c.state === 'PDC') && <button className="link danger" onClick={() => setBounce({ c, date: todayIso(), reason: '' })}>Bounced…</button>}
                {rights.canEdit && c.state === 'BOUNCED' && <button className="link" onClick={() => unbounce(c)}>Undo bounce</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !data.rows.length && <div className="empty">No cheques {state !== 'ALL' ? `that are ${STATE[state as Cheque['state']].label.toLowerCase()}` : 'yet'}.</div>}
      {!data && !error && <div className="empty">Loading…</div>}
      <p className="muted small">A cheque is cleared when its bank date is entered in Bank reconciliation. Cleared cheques cannot be marked bounced; remove the bank date first.</p>

      {bounce && (
        <div className="modal-back" onMouseDown={() => setBounce(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Cheque bounced" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setBounce(null); }}>
            <h3>Cheque {bounce.c.chequeNo} bounced</h3>
            <p>{bounce.c.party} · ₹ {money(bounce.c.amount)} · {bounce.c.docNo}</p>
            <p className="muted small">The {kind === 'RECEIVED' ? 'receipt' : 'payment'} stays on record and is reversed on the bounce date; the bills it paid become due again.</p>
            <label className="field"><span className="flabel">Returned by the bank on</span><input type="date" value={bounce.date} min={isoDay(bounce.c.docDate)} onChange={(e) => setBounce({ ...bounce, date: e.target.value })} /></label>
            <label className="field"><span className="flabel">Reason <span className="req">*</span></span>
              <select value={bounce.reason} onChange={(e) => setBounce({ ...bounce, reason: e.target.value })} autoFocus>
                <option value="">Choose…</option>
                {['Funds insufficient', 'Signature differs', 'Payment stopped by drawer', 'Account closed', 'Cheque stale / post-dated', 'Amount in words and figures differ', 'Other'].map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <div className="toolbar">
              <button onClick={() => setBounce(null)}>Close</button>
              <span className="grow" />
              <button className="danger-btn" disabled={!bounce.reason} onClick={doBounce}>Mark bounced</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface BrsRow {
  entryId: number; date: string; docNo: string; sourceType: string; sourceId: number; narration: string | null; party: string | null; mode: string | null;
  chequeNo: string | null; chequeDate: string | null; reference: string | null; deposit: number; withdrawal: number; bankDate: string | null; bounced: boolean; cleared: boolean;
}
interface Brs { bank: { id: number; name: string }; from: string; asOf: string; rows: BrsRow[]; bookBalance: number; depositsPending: number; paymentsPending: number; bankBalance: number }
interface MatchRow { line: number; date: string; description: string; deposit: number; withdrawal: number; match: { sourceType: string; sourceId: number; docNo: string; date: string; party: string | null; chequeNo: string | null; sure: boolean } | null }

/**
 * Bank reconciliation: enter the date each entry appeared in the bank statement. Entries without a bank date
 * explain the difference between the books and the bank. Paste the statement to have entries matched for you.
 */
export function BrsPage() {
  const { session, rightsFor } = useAuth();
  const rights = rightsFor('accounts.brs');
  const [banks, setBanks] = useState<Bank[]>([]);
  const [bankId, setBankId] = useState<number | null>(null);
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(() => (todayIso() > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : todayIso()));
  const [show, setShow] = useState<'uncleared' | 'all'>('uncleared');
  const [data, setData] = useState<Brs | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api<Bank[]>('/banking/banks').then((b) => { setBanks(b); setBankId((x) => x ?? b.find((y) => y.isActive)?.id ?? b[0]?.id ?? null); }).catch((e) => setError(e.message));
  }, []);
  const load = useCallback(() => {
    if (!bankId) return;
    api<Brs>(`/banking/brs/${bankId}?${new URLSearchParams({ from, to, show })}`).then((d) => { setData(d); setDates({}); }).catch((e) => setError(e.message));
  }, [bankId, from, to, show]);
  useEffect(load, [load]);

  const key = (r: { sourceType: string; sourceId: number }) => `${r.sourceType}:${r.sourceId}`;
  const changed = Object.keys(dates);
  const saveDates = async (items = changed.map((k) => ({ sourceType: k.split(':')[0], sourceId: Number(k.split(':')[1]), bankDate: dates[k] || null }))) => {
    setError('');
    try {
      const r = await api<{ dated: number; undated: number }>(`/banking/brs/${bankId}/dates`, { method: 'POST', json: { items } });
      setNotice(`${r.dated} entr${r.dated === 1 ? 'y' : 'ies'} given a bank date${r.undated ? `, ${r.undated} cleared` : ''}.`);
      setMatches(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** Statement lines pasted from Excel / the bank's download: date, description, withdrawal, deposit (tab or comma separated). */
  const parseStatement = (text: string) =>
    text.split(/\r?\n/).map((l) => l.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').trim())).filter((c) => c.length >= 3).map((c) => {
      const d = c[0].match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      const date = d ? `${d[3].length === 2 ? `20${d[3]}` : d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : c[0];
      const num = (s?: string) => Number(String(s ?? '').replace(/[^0-9.]/g, '')) || 0;
      return c.length >= 4 ? { date, description: c[1], withdrawal: num(c[2]), deposit: num(c[3]) } : { date, description: c[1], deposit: num(c[2]) > 0 ? num(c[2]) : 0, withdrawal: 0 };
    }).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && (x.deposit || x.withdrawal));
  const match = async () => {
    const lines = parseStatement(paste ?? '');
    if (!lines.length) return setError('No statement lines found. Paste rows as: date, description, withdrawal, deposit.');
    setError('');
    try {
      setMatches(await api<MatchRow[]>(`/banking/brs/${bankId}/match`, { method: 'POST', json: { lines } }));
      setPaste(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!rights?.canView) return <div className="page">You don't have access to bank reconciliation.</div>;
  return (
    <div className="page">
      <div className="form-head">
        <h2>Bank reconciliation</h2>
        <label>Bank <select value={bankId ?? ''} onChange={(e) => setBankId(Number(e.target.value))}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>As on <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={show === 'uncleared'} className={show === 'uncleared' ? 'on' : ''} onClick={() => setShow('uncleared')}>Not in bank yet</button>
          <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All entries</button>
        </div>
        <span className="grow" />
        {rights.canEdit && <button onClick={() => setPaste('')}>Match bank statement…</button>}
      </div>
      {!banks.length && <div className="empty">No bank accounts. Add one in Master → Bank accounts.</div>}
      {data && (
        <div className="brs-summary">
          <div><span className="muted">Balance as per books</span><strong>₹ {money(data.bookBalance)}</strong></div>
          <div><span className="muted">Less: deposited, not yet credited by the bank</span><strong>− ₹ {money(data.depositsPending)}</strong></div>
          <div><span className="muted">Add: issued, not yet presented to the bank</span><strong>+ ₹ {money(data.paymentsPending)}</strong></div>
          <div className="net"><span>Balance as per bank on {dateFmt(data.asOf)}</span><strong>₹ {money(data.bankBalance)}</strong></div>
        </div>
      )}
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      {matches && (
        <div className="panel">
          <h3>Statement matched</h3>
          <table className="grid">
            <thead><tr><th>Statement date</th><th>Description</th><th className="right">Withdrawal</th><th className="right">Deposit</th><th>Book entry</th></tr></thead>
            <tbody>
              {matches.map((m) => (
                <tr key={m.line}>
                  <td>{dateFmt(m.date)}</td><td>{m.description}</td><td className="right">{m.withdrawal ? money(m.withdrawal) : ''}</td><td className="right">{m.deposit ? money(m.deposit) : ''}</td>
                  <td>{m.match ? <>{m.match.docNo} · {m.match.party ?? ''}{m.match.chequeNo ? ` · chq ${m.match.chequeNo}` : ''} <span className={m.match.sure ? 'ok-text small' : 'warn-text small'}>{m.match.sure ? 'cheque / ref. matches' : 'amount and date match'}</span></> : <span className="muted">No matching entry (bank charges, interest? enter them as a journal)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="toolbar">
            <button onClick={() => setMatches(null)}>Discard</button>
            <span className="grow" />
            <button className="primary" disabled={!matches.some((m) => m.match)} onClick={() => saveDates(matches.filter((m) => m.match).map((m) => ({ sourceType: m.match!.sourceType, sourceId: m.match!.sourceId, bankDate: m.date })))}>
              Set bank dates for {matches.filter((m) => m.match).length} matched
            </button>
          </div>
        </div>
      )}

      <table className="grid">
        <thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th>Cheque / ref.</th><th className="right">Deposit</th><th className="right">Withdrawal</th><th style={{ width: 150 }}>Bank date</th></tr></thead>
        <tbody>
          {(data?.rows ?? []).map((r) => {
            const k = key(r);
            const v = k in dates ? dates[k] : r.bankDate ? isoDay(r.bankDate) : '';
            return (
              <tr key={r.entryId} className={r.bounced ? 'inactive' : ''}>
                <td className="nowrap">{dateFmt(r.date)}</td>
                <td>{DOC_ROUTE[r.sourceType] ? <Link to={`${DOC_ROUTE[r.sourceType]}/${r.sourceId}`}>{r.docNo}</Link> : r.docNo}</td>
                <td>{r.party ?? r.narration}{r.bounced && <span className="bad-text small"> · bounced</span>}</td>
                <td className="muted">{r.chequeNo ? `Chq ${r.chequeNo}${r.chequeDate ? ` dt ${dateFmt(r.chequeDate)}` : ''}` : r.reference ?? ''}</td>
                <td className="right">{r.deposit ? money(r.deposit) : ''}</td>
                <td className="right">{r.withdrawal ? money(r.withdrawal) : ''}</td>
                <td>{r.bounced ? <span className="muted small">—</span> : <input type="date" aria-label={`Bank date of ${r.docNo}`} disabled={!rights.canEdit} value={v} min={isoDay(r.date)} onChange={(e) => setDates((d) => ({ ...d, [k]: e.target.value }))} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {data && !data.rows.length && <div className="empty">{show === 'uncleared' ? 'Everything is reconciled.' : 'No entries in this bank account.'}</div>}
      <div className="toolbar">
        <span className="muted small">{changed.length ? `${changed.length} bank date${changed.length === 1 ? '' : 's'} changed` : 'Type the date each entry appears in the bank statement.'}</span>
        <span className="grow" />
        {rights.canEdit && <button className="primary" disabled={!changed.length} onClick={() => saveDates()}>Save bank dates</button>}
      </div>

      {paste !== null && (
        <div className="modal-back" onMouseDown={() => setPaste(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Paste bank statement" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setPaste(null); }}>
            <h3>Paste the bank statement</h3>
            <p className="muted small">Copy the rows from the bank's Excel / CSV: date, description, withdrawal, deposit. Entries are matched by amount, cheque number and date.</p>
            <textarea rows={10} style={{ width: '100%' }} value={paste} autoFocus onChange={(e) => setPaste(e.target.value)} placeholder={'04-12-2026\tCLG CHQ 123456 SRI GANESH\t\t236.00'} />
            <div className="toolbar"><button onClick={() => setPaste(null)}>Close</button><span className="grow" /><button className="primary" onClick={match}>Match</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
