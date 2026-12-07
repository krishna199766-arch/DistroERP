import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { isoDay, money, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { MODE_LABEL } from './VoucherList';
import { JOURNAL, JType } from './JournalList';

interface Ledger { id: number; code: string; name: string; type: string; group: { name: string; nature: string } | null }
interface Account { id: number; name: string; type: 'CASH' | 'BANK' }
interface Line { k: number; ledgerId: number | null; debit: string; credit: string; amount: string; gstPct: string }

const GST_RATES = [0, 5, 12, 18, 28];
const n = (s: string | number | undefined | null) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
let seq = 1;
const blank = (): Line => ({ k: seq++, ledgerId: null, debit: '', credit: '', amount: '', gstPct: '0' });
/** Same split as the server and invoices: CGST and SGST each rounded, or IGST on the whole. */
const taxOf = (l: Line, inter: boolean) => (inter ? r2((n(l.amount) * n(l.gstPct)) / 100) : r2(r2((n(l.amount) * n(l.gstPct)) / 200) * 2));

/**
 * Journal voucher (Dr/Cr between any non-party ledgers) or expense voucher (expenses + GST paid from cash/bank).
 * Keys: F2 save · F4 modify · Esc back · Enter moves through the grid.
 */
export default function JournalEntry({ type }: { type: JType }) {
  const cfg = JOURNAL[type];
  const expense = type === 'EXPENSE';
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor(cfg.menu);

  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [docDate, setDocDate] = useState(() => clamp(todayIso(), session!.year));
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<Line[]>(() => (expense ? [blank()] : [blank(), blank()]));
  const [mode, setMode] = useState('CASH');
  const [accountId, setAccountId] = useState<number | null>(null);
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [reference, setReference] = useState('');
  const [inter, setInter] = useState(false);
  const [saved, setSaved] = useState<{ id: number; docNo: string; status: string } | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');
  const [focusReq, setFocusReq] = useState<string | null>(null);

  useEffect(() => {
    api<Ledger[]>(`/journals/ledgers?type=${type}`).then(setLedgers).catch((e) => setError(e.message));
    if (expense) api<Account[]>('/vouchers/accounts').then(setAccounts).catch((e) => setError(e.message));
  }, [type, expense]);

  // Focus requests run after the render that creates the target cell.
  useEffect(() => {
    if (!focusReq) return;
    const el = document.getElementById(focusReq) as HTMLInputElement | null;
    if (el) { el.focus(); el.select?.(); }
    setFocusReq(null);
  }, [focusReq, lines]);

  const filled = lines.filter((l) => l.ledgerId);
  const state = () => JSON.stringify({ docDate, narration, mode, accountId, chequeNo, chequeDate, reference, inter, l: filled.map(({ k: _k, ...rest }) => rest) });

  const load = useCallback(async () => {
    if (isNew) return;
    const j = await api<any>(`/journals/${id}`);
    setDocDate(isoDay(j.docDate));
    setNarration(j.narration ?? '');
    setMode(j.mode ?? 'CASH');
    setAccountId(j.accountId);
    setChequeNo(j.chequeNo ?? '');
    setChequeDate(isoDay(j.chequeDate));
    setReference(j.reference ?? '');
    setInter(!!j.isInterState);
    setLines(j.lines.map((l: any) => ({
      k: seq++, ledgerId: l.ledgerId,
      debit: Number(l.debit) ? String(Number(l.debit)) : '', credit: Number(l.credit) ? String(Number(l.credit)) : '',
      amount: String(Number(l.debit)), gstPct: String(Number(l.gstPct)),
    })));
    setSaved({ id: j.id, docNo: j.docNo, status: j.status });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  useEffect(() => {
    if (!editing || !snapshot) setSnapshot(state());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, editing]);

  // While editing keep exactly one empty line at the end to type into.
  useEffect(() => {
    if (!editing) return;
    if (!lines.length || lines[lines.length - 1].ledgerId) setLines((ls) => [...ls, blank()]);
  }, [lines, editing]);

  const readOnly = !editing || saved?.status === 'CANCELLED';
  const dirty = editing && snapshot !== '' && state() !== snapshot;
  const totalDr = r2(filled.reduce((s, l) => s + n(l.debit), 0));
  const totalCr = r2(filled.reduce((s, l) => s + n(l.credit), 0));
  const diff = r2(totalDr - totalCr);
  const base = r2(filled.reduce((s, l) => s + n(l.amount), 0));
  const tax = r2(filled.reduce((s, l) => s + taxOf(l, inter), 0));
  const fitting = accounts.filter((a) => (mode === 'CASH' ? a.type === 'CASH' : a.type === 'BANK'));
  const effectiveAccountId = fitting.some((a) => a.id === accountId) ? accountId : (fitting[0]?.id ?? null);
  const visible = readOnly ? filled : lines;

  const setLine = (k: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...patch } : l)));
  const removeLine = (k: number) => setLines((ls) => ls.filter((l) => l.k !== k));

  const pickLedger = (line: Line, idx: number, led: Ledger) => {
    const patch: Partial<Line> = { ledgerId: led.id };
    let target = expense ? `amt-${idx}` : `dr-${idx}`;
    if (!expense && !n(line.debit) && !n(line.credit)) {
      // Offer the amount that balances the voucher, on the side that is short.
      const others = filled.filter((l) => l.k !== line.k);
      const d = r2(others.reduce((s, l) => s + n(l.debit) - n(l.credit), 0));
      if (d > 0) { patch.credit = String(d); target = `cr-${idx}`; }
      else if (d < 0) patch.debit = String(-d);
    }
    setLine(line.k, patch);
    setFocusReq(target);
  };

  const save = async () => {
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!filled.length) return setError(expense ? 'Add at least one expense line.' : 'Add the debit and credit lines.');
    if (!expense) {
      if (filled.some((l) => (n(l.debit) > 0) === (n(l.credit) > 0))) return setError('Each line needs either a debit or a credit amount.');
      if (Math.abs(diff) > 0.004) return setError(`Debits and credits differ by ₹ ${money(Math.abs(diff))}.`);
      if (!narration.trim()) return setError('Enter a narration explaining the journal.');
    } else if (filled.some((l) => !(n(l.amount) > 0))) return setError('Enter the amount on every expense line.');
    const body = expense
      ? { docDate, narration, accountId: effectiveAccountId, mode, chequeNo, chequeDate, reference, isInterState: inter, lines: filled.map((l) => ({ ledgerId: l.ledgerId, amount: l.amount, gstPct: l.gstPct })) }
      : { docDate, narration, lines: filled.map((l) => ({ ledgerId: l.ledgerId, debit: l.debit, credit: l.credit })) };
    setBusy(true);
    try {
      const res = saved
        ? await api<any>(`/journals/${saved.id}`, { method: 'PUT', json: body })
        : await api<any>(`/journals?type=${type}`, { method: 'POST', json: body });
      const msg = `${expense ? 'Expense' : 'Journal'} ${res.docNo} saved · ₹ ${money(res.amount)}${expense && res.account ? ` paid from ${res.account.name}` : ''}.`;
      if (!saved) navigate(`${cfg.path}/${res.id}`, { replace: true, state: { notice: msg } });
      else { await load(); setNotice(msg); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelDoc = async () => {
    if (!saved || saved.status === 'CANCELLED') return;
    if (!window.confirm(`Cancel ${cfg.one} ${saved.docNo}? Its entries are removed from the books. This cannot be undone.`)) return;
    try {
      await api(`/journals/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`${saved.docNo} cancelled; its entries are removed from the books.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const back = () => {
    if (dirty && !window.confirm(`Leave without saving this ${cfg.one}?`)) return;
    navigate(cfg.path);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'F4' && saved && !editing && rights?.canEdit && saved.status !== 'CANCELLED') { e.preventDefault(); setEditing(true); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;
  if (isNew && !rights.canAdd) return <div className="page">You can't enter {cfg.title.toLowerCase()}.</div>;

  /** Enter in an amount cell: go to the next line's account. */
  const nextRow = (idx: number) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    // A balanced journal is done: go to the narration instead of the empty line.
    const done = !expense && filled.length >= 2 && Math.abs(diff) < 0.005 && idx + 1 === lines.length - 1;
    if (!done && idx + 1 < lines.length) setFocusReq(`led-${idx + 1}`);
    else document.getElementById('j-narration')?.focus();
  };

  const ledgerPicker = (l: Line, i: number) => (
    <TypeAhead
      items={ledgers}
      value={l.ledgerId}
      getId={(x) => x.id}
      getLabel={(x) => x.name}
      getSearch={(x) => `${x.code} ${x.group?.name ?? ''}`}
      renderItem={(x) => (<><span>{x.name}</span><span className="muted small">{x.group?.name ?? x.type}</span></>)}
      placeholder={i === lines.length - 1 && l.ledgerId == null ? (expense ? 'Add an expense…' : 'Add an account…') : ''}
      disabled={readOnly}
      autoFocus={isNew && i === 0}
      inputProps={{ id: `led-${i}`, 'aria-label': `Line ${i + 1} account` }}
      onPick={(x) => pickLedger(l, i, x)}
    />
  );

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← {cfg.title}</button>
          <h2>{saved ? `${expense ? 'Expense' : 'Journal'} ${saved.docNo}` : `New ${cfg.one}`}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>
            {saved?.status === 'CANCELLED' ? 'Cancelled' : editing ? (saved ? 'Editing' : 'New') : 'View'}
          </span>
        </div>
        <div className="voucher-head">
          <label className="field">
            <span className="flabel">Date <span className="req">*</span></span>
            <input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} />
          </label>
          {expense && (<>
            <div className="field">
              <span className="flabel">Paid by</span>
              <div className="seg" role="radiogroup" aria-label="Payment mode">
                {Object.entries(MODE_LABEL).map(([m, label]) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} disabled={readOnly} onClick={() => setMode(m)}>{label}</button>
                ))}
              </div>
            </div>
            <label className="field">
              <span className="flabel">{mode === 'CASH' ? 'Cash account' : 'Bank account'}</span>
              <select disabled={readOnly} value={effectiveAccountId ?? ''} onChange={(e) => setAccountId(Number(e.target.value))}>
                {!fitting.length && <option value="">No {mode === 'CASH' ? 'cash' : 'bank'} account; add one in Master → Bank accounts</option>}
                {fitting.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            {mode === 'CHEQUE' && (<>
              <label className="field"><span className="flabel">Cheque no. <span className="req">*</span></span><input disabled={readOnly} value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} /></label>
              <label className="field"><span className="flabel">Cheque date <span className="req">*</span></span><input type="date" disabled={readOnly} value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} /></label>
            </>)}
            {(mode === 'BANK' || mode === 'UPI') && (
              <label className="field"><span className="flabel">{mode === 'UPI' ? 'UPI reference' : 'UTR no.'} <span className="req">*</span></span><input disabled={readOnly} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
            )}
            <div className="field">
              <span className="flabel">Supplier's state</span>
              <div className="seg" role="radiogroup" aria-label="Supplier's state">
                <button type="button" role="radio" aria-checked={!inter} className={!inter ? 'on' : ''} disabled={readOnly} onClick={() => setInter(false)}>Same state (CGST+SGST)</button>
                <button type="button" role="radio" aria-checked={inter} className={inter ? 'on' : ''} disabled={readOnly} onClick={() => setInter(true)}>Other state (IGST)</button>
              </div>
            </div>
          </>)}
          <label className="field wide2">
            <span className="flabel">Narration {!expense && <span className="req">*</span>}</span>
            <input id="j-narration" disabled={readOnly} value={narration} onChange={(e) => setNarration(e.target.value)} placeholder={expense ? 'e.g. December rent' : 'e.g. Depreciation on furniture for the year'} />
          </label>
        </div>
      </div>

      <div className="txn-grid">
        <table className="grid entry">
          <thead>
            {expense ? (
              <tr><th style={{ width: 40 }}>#</th><th>Expense account</th><th className="right" style={{ width: 140 }}>Amount</th><th style={{ width: 100 }}>GST %</th><th className="right" style={{ width: 120 }}>GST</th><th className="right" style={{ width: 130 }}>Total</th><th style={{ width: 40 }} /></tr>
            ) : (
              <tr><th style={{ width: 40 }}>#</th><th>Account</th><th className="right" style={{ width: 150 }}>Debit</th><th className="right" style={{ width: 150 }}>Credit</th><th style={{ width: 40 }} /></tr>
            )}
          </thead>
          <tbody>
            {visible.map((l, i) => {
              const led = ledgers.find((x) => x.id === l.ledgerId);
              const last = !readOnly && i === lines.length - 1 && !l.ledgerId;
              return (
                <tr key={l.k}>
                  <td className="muted">{last ? '' : i + 1}</td>
                  <td>
                    {ledgerPicker(l, i)}
                    {led?.group && <div className="muted small">{led.group.name}</div>}
                  </td>
                  {expense ? (<>
                    <td><input id={`amt-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} amount`} disabled={readOnly || last} value={l.amount} onChange={(e) => setLine(l.k, { amount: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setFocusReq(`gst-${i}`); } }} /></td>
                    <td>
                      <select id={`gst-${i}`} aria-label={`Line ${i + 1} GST rate`} disabled={readOnly || last} value={l.gstPct} onChange={(e) => setLine(l.k, { gstPct: e.target.value })} onKeyDown={nextRow(i)}>
                        {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                      </select>
                    </td>
                    <td className="right">{last ? '' : money(taxOf(l, inter))}</td>
                    <td className="right">{last ? '' : money(n(l.amount) + taxOf(l, inter))}</td>
                  </>) : (<>
                    <td><input id={`dr-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} debit`} disabled={readOnly || last} value={l.debit} onChange={(e) => setLine(l.k, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (n(l.debit)) nextRow(i)(e); else setFocusReq(`cr-${i}`); } }} /></td>
                    <td><input id={`cr-${i}`} className="num" inputMode="decimal" aria-label={`Line ${i + 1} credit`} disabled={readOnly || last} value={l.credit} onChange={(e) => setLine(l.k, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} onKeyDown={nextRow(i)} /></td>
                  </>)}
                  <td>{!readOnly && !last && <button className="link" title="Remove line" aria-label={`Remove line ${i + 1}`} onClick={() => removeLine(l.k)}>✕</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!ledgers.length && !error && <div className="empty">Loading accounts…</div>}
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          {expense ? (<>
            <dt>Expenses</dt><dd>{money(base)}</dd>
            {inter ? (<><dt>IGST</dt><dd>{money(tax)}</dd></>) : (<><dt>CGST</dt><dd>{money(tax / 2)}</dd><dt>SGST</dt><dd>{money(tax / 2)}</dd></>)}
            <dt className="net">Paid</dt><dd className="net">₹ {money(base + tax)}</dd>
          </>) : (<>
            <dt>Total debit</dt><dd>{money(totalDr)}</dd>
            <dt>Total credit</dt><dd>{money(totalCr)}</dd>
            <dt className="net">Difference</dt>
            <dd className={`net ${Math.abs(diff) > 0.004 ? 'bad-text' : ''}`}>{Math.abs(diff) > 0.004 ? `${money(Math.abs(diff))} ${diff > 0 ? 'Dr' : 'Cr'}` : 'Balanced'}</dd>
          </>)}
        </dl>
      </div>

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && <button onClick={() => navigate(`/print/${type}/${saved.id}`)}>Print</button>}
        {saved && !editing && saved.status !== 'CANCELLED' && rights.canEdit && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancelDoc}>Cancel {cfg.one}</button>}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate(`${cfg.path}/new`)}>New {cfg.one}</button>}
        <span className="grow" />
        {!readOnly && !expense && <span className="muted small">Picking an account fills in the amount that balances</span>}
        <button className="primary" onClick={save} disabled={readOnly || busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

function clamp(day: string, year: { startDate: string; endDate: string }) {
  const s = isoDay(year.startDate);
  const e = isoDay(year.endDate);
  return day < s ? s : day > e ? e : day;
}
