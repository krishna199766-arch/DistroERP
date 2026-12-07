import { useApprovalWait } from '../approvals/useApprovalWait';
import ShareButton from '../io/ShareButton';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { isNoteType, MODE_LABEL, VOUCHER, VType } from './VoucherList';

interface Party { id: number; code: string; name: string; city: string | null; mobile: string | null }
interface Account { id: number; name: string; type: 'CASH' | 'BANK' }
interface Bill { billType: 'SALE' | 'PURCHASE' | 'OPENING'; billId: number | null; billNo: string; billDate: string; dueDate: string; amount: number; paid: number; balance: number; daysOverdue: number }
interface Outstanding { balance: number; onAccount: number; bills: Bill[]; overdueBills: number; overdueAmount: number; creditLimit: number }

const key = (b: { billType: string; billId: number | null }) => `${b.billType}-${b.billId ?? 'o'}`;
const n = (s: string | number | undefined) => (s === '' || s == null ? 0 : Number(s));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * Receipt (customer pays us) or payment (we pay a supplier), adjusted bill by bill.
 * Keys: F2 save · F4 modify · F6 auto-adjust oldest first · Esc back.
 */
export default function VoucherEntry({ type }: { type: VType }) {
  const cfg = VOUCHER[type];
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor(cfg.menu);

  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [docDate, setDocDate] = useState(() => clamp(todayIso(), session!.year));
  const [partyId, setPartyId] = useState<number | null>(null);
  const [mode, setMode] = useState('CASH');
  const [accountId, setAccountId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [bankName, setBankName] = useState('');
  const [reference, setReference] = useState('');
  const [narration, setNarration] = useState('');
  const [reason, setReason] = useState('');
  const note = isNoteType(type);
  const [fromReturn, setFromReturn] = useState(false);
  const [adjust, setAdjust] = useState<Record<string, string>>({});
  const [out, setOut] = useState<Outstanding | null>(null);
  const [saved, setSaved] = useState<{ id: number; docNo: string; status: string } | null>(null);
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState('');

  useEffect(() => {
    api<Party[]>(`/vouchers/parties?type=${type}`).then(setParties).catch((e) => setError(e.message));
    api<Account[]>('/vouchers/accounts').then(setAccounts).catch((e) => setError(e.message));
  }, [type]);

  const state = () => JSON.stringify({ docDate, partyId, mode, accountId, amount, chequeNo, chequeDate, bankName, reference, narration, adjust });

  // Load a saved voucher
  const load = useCallback(async () => {
    if (isNew) return;
    const v = await api<any>(`/vouchers/${id}`);
    setDocDate(isoDay(v.docDate));
    setPartyId(v.partyId);
    setMode(v.mode);
    setAccountId(v.accountId);
    setAmount(String(Number(v.amount)));
    setChequeNo(v.chequeNo ?? '');
    setChequeDate(isoDay(v.chequeDate));
    setBankName(v.bankName ?? '');
    setReference(v.reference ?? '');
    setNarration(v.narration ?? '');
    setReason(v.reason ?? '');
    setFromReturn(!!v.sourceType);
    setAdjust(Object.fromEntries(v.allocations.map((a: any) => [key(a), String(Number(a.amount))])));
    setSaved({ id: v.id, docNo: v.docNo, status: v.status });
    setEditing(false);
  }, [id, isNew]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  // Open bills of the party (this voucher's own amounts are added back when editing)
  useEffect(() => {
    if (!partyId) return setOut(null);
    api<Outstanding>(`/vouchers/open-bills?type=${type}&partyId=${partyId}${saved ? `&exclude=${saved.id}` : ''}`)
      .then(setOut)
      .catch((e) => setError(e.message));
  }, [partyId, type, saved]);

  useEffect(() => {
    if (!editing || !snapshot) setSnapshot(state());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, editing, out]);

  // Default account follows the mode: cash → cash account, others → first bank
  const fitting = accounts.filter((a) => (mode === 'CASH' ? a.type === 'CASH' : a.type === 'BANK'));
  // The account actually used: the chosen one if it suits the mode, otherwise the first that does.
  const effectiveAccountId = fitting.some((a) => a.id === accountId) ? accountId : (fitting[0]?.id ?? null);

  const bills = out?.bills ?? [];
  const [pendingAuto, setPendingAuto] = useState(false);
  useEffect(() => {
    if (pendingAuto && out) {
      setPendingAuto(false);
      autoAdjust();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAuto, out]);
  const adjusted = useMemo(() => r2(Object.values(adjust).reduce((s, v) => s + n(v), 0)), [adjust]);
  const onAccount = r2(n(amount) - adjusted);
  const readOnly = !editing || saved?.status === 'CANCELLED';
  const dirty = editing && snapshot !== '' && state() !== snapshot;
  const party = parties.find((p) => p.id === partyId);
  const overBills = bills.filter((b) => n(adjust[key(b)]) > b.balance + 0.004);

  /** Fill adjustments oldest-due first until the amount runs out. */
  const autoAdjust = () => {
    if (readOnly) return;
    let left = n(amount);
    const next: Record<string, string> = {};
    for (const b of bills) {
      if (left <= 0) break;
      const take = r2(Math.min(left, b.balance));
      next[key(b)] = String(take);
      left = r2(left - take);
    }
    setAdjust(next);
  };

  const appr = useApprovalWait((id) => save(id));
  const save = async (approvalArg?: unknown) => {
    const approvalId = typeof approvalArg === 'number' ? approvalArg : null;
    if (readOnly || busy) return;
    setError('');
    setNotice('');
    if (!partyId) return setError(`Select a ${cfg.party.toLowerCase()}.`);
    if (!(n(amount) > 0)) return setError('Enter the amount.');
    if (note && !reason.trim()) return setError('Give a reason for the note.');
    if (overBills.length) return setError(`${overBills[0].billNo}: adjusted more than its balance.`);
    if (onAccount < -0.004) return setError(`Bills adjusted (${money(adjusted)}) add up to more than the amount (${money(amount)}).`);
    if (onAccount > 0.004 && bills.length && !window.confirm(`₹ ${money(onAccount)} is not adjusted against any bill and will stay on account. Continue?`)) return;
    const body = {
      docDate, partyId, accountId: note ? null : effectiveAccountId, mode: note ? 'NOTE' : mode, amount, chequeNo, chequeDate, bankName, reference, narration, reason,
      allocations: bills.filter((b) => n(adjust[key(b)]) > 0).map((b) => ({ billType: b.billType, billId: b.billId, amount: adjust[key(b)] })),
      approvalId,
    };
    setBusy(true);
    try {
      const res = saved
        ? await api<any>(`/vouchers/${saved.id}`, { method: 'PUT', json: body })
        : await api<any>(`/vouchers?type=${type}`, { method: 'POST', json: body });
      const msg = `${cfg.one[0].toUpperCase() + cfg.one.slice(1)} ${res.docNo} saved · ₹ ${money(res.amount)} ${type === 'RECEIPT' ? 'from' : type === 'PAYMENT' ? 'to' : 'for'} ${res.party.name}${res.allocations.length ? ` against ${res.allocations.length} bill${res.allocations.length === 1 ? '' : 's'}` : ' on account'}.`;
      appr.clear();
      if (!saved) navigate(`${cfg.path}/${res.id}`, { replace: true, state: { notice: msg } });
      else {
        await load();
        setNotice(msg);
      }
    } catch (e) {
      if (appr.handle(e)) return;
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelVoucher = async () => {
    if (!saved || saved.status === 'CANCELLED') return;
    if (!window.confirm(`Cancel ${cfg.one} ${saved.docNo}? The bills it settled become unpaid again. This cannot be undone.`)) return;
    try {
      await api(`/vouchers/${saved.id}/cancel`, { method: 'POST' });
      await load();
      setNotice(`${saved.docNo} cancelled; its bills are open again.`);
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
      else if (e.key === 'F6') { e.preventDefault(); autoAdjust(); }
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

  const balanceAfter = out ? r2(out.balance - n(amount)) : 0;

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={back}>← {cfg.title}</button>
          <h2>{saved ? `${cfg.one[0].toUpperCase() + cfg.one.slice(1)} ${saved.docNo}` : `New ${cfg.one}`}</h2>
          <span className={`mode ${saved?.status === 'CANCELLED' ? 'mode-cancel' : editing ? 'mode-edit' : ''}`}>
            {saved?.status === 'CANCELLED' ? 'Cancelled' : editing ? (saved ? 'Editing' : 'New') : 'View'}
          </span>
        </div>
        <div className="voucher-head">
          <label className="field">
            <span className="flabel">Date <span className="req">*</span></span>
            <input type="date" disabled={readOnly} value={docDate} onChange={(e) => setDocDate(e.target.value)} />
          </label>
          <div className="field wide2">
            <span className="flabel">{cfg.party} <span className="req">*</span></span>
            <TypeAhead
              items={parties}
              value={partyId}
              getId={(p) => p.id}
              getLabel={(p) => p.name}
              getSearch={(p) => `${p.code} ${p.mobile ?? ''} ${p.city ?? ''}`}
              renderItem={(p) => (<><span>{p.name}</span><span className="muted small">{p.code}{p.city ? ` · ${p.city}` : ''}{p.mobile ? ` · ${p.mobile}` : ''}</span></>)}
              placeholder="Type name, code or mobile"
              disabled={readOnly || !!saved}
              autoFocus={isNew}
              inputProps={{ 'aria-label': cfg.party }}
              onPick={(p) => {
                if (p.id !== partyId) {
                  setAdjust({});
                  setOut(null); // bills of the new party are loading
                }
                setPartyId(p.id);
              }}
              onEnter={() => document.getElementById('v-amount')?.focus()}
            />
          </div>
          <label className="field">
            <span className="flabel">Amount <span className="req">*</span></span>
            <input
              id="v-amount"
              className="num big"
              inputMode="decimal"
              disabled={readOnly}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  // Bills may still be loading right after the customer was picked: adjust once they arrive.
                  if (!adjusted) {
                    if (out && out.bills) autoAdjust();
                    else setPendingAuto(true);
                  }
                }
              }}
            />
          </label>
          {note ? (
            <label className="field wide2">
              <span className="flabel">Reason <span className="req">*</span></span>
              <input list="note-reasons" disabled={readOnly} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rate difference" />
              <datalist id="note-reasons">
                {['Rate difference', 'Scheme / offer claim', 'Short supply', 'Damaged in transit', 'Discount allowed', 'Price protection'].map((r) => <option key={r} value={r} />)}
              </datalist>
            </label>
          ) : (<>
          <div className="field">
            <span className="flabel">Paid by</span>
            <div className="seg" role="radiogroup" aria-label="Payment mode">
              {Object.entries(MODE_LABEL).map(([m, label]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} disabled={readOnly} onClick={() => setMode(m)}>
                  {label}
                </button>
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
          {mode === 'CHEQUE' && (
            <>
              <label className="field"><span className="flabel">Cheque no. <span className="req">*</span></span><input disabled={readOnly} value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} /></label>
              <label className="field"><span className="flabel">Cheque date <span className="req">*</span></span><input type="date" disabled={readOnly} value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} /></label>
              <label className="field"><span className="flabel">Drawn on bank</span><input disabled={readOnly} value={bankName} onChange={(e) => setBankName(e.target.value)} /></label>
            </>
          )}
          {(mode === 'BANK' || mode === 'UPI') && (
            <label className="field"><span className="flabel">{mode === 'UPI' ? 'UPI reference' : 'UTR no.'} <span className="req">*</span></span><input disabled={readOnly} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
          )}
          </>)}
          <label className="field wide2"><span className="flabel">Narration</span><input disabled={readOnly} value={narration} onChange={(e) => setNarration(e.target.value)} /></label>
        </div>
      </div>

      {party && out && (
        <div className="txn-grid">
          <div className="form-head pad">
            <h3 style={{ margin: 0 }}>Bills of {party.name}</h3>
            <span className="muted small">
              {saved ? `Balance before this ${cfg.one}` : 'Balance'} ₹ {money(out.balance)}
              {out.onAccount > 0 && ` · ₹ ${money(out.onAccount)} already on account`}
              {out.overdueBills > 0 && <span className="bad-text"> · {out.overdueBills} overdue (₹ {money(out.overdueAmount)})</span>}
            </span>
            <span className="grow" />
            {!readOnly && bills.length > 0 && <button onClick={autoAdjust} disabled={!n(amount)}><kbd>F6</kbd> Adjust oldest first</button>}
            {!readOnly && adjusted > 0 && <button className="link" onClick={() => setAdjust({})}>Clear</button>}
          </div>
          {bills.length ? (
            <table className="grid entry">
              <thead>
                <tr><th>Bill</th><th>Bill date</th><th>Due date</th><th className="right">Overdue</th><th className="right">Bill amount</th><th className="right">Paid earlier</th><th className="right">Balance</th><th className="right" style={{ width: 150 }}>Adjust now</th></tr>
              </thead>
              <tbody>
                {bills.map((b) => {
                  const k = key(b);
                  const over = n(adjust[k]) > b.balance + 0.004;
                  return (
                    <tr key={k}>
                      <td>{b.billNo}</td>
                      <td>{dateFmt(b.billDate)}</td>
                      <td>{dateFmt(b.dueDate)}</td>
                      <td className={`right ${b.daysOverdue > 0 ? 'bad-text' : 'muted'}`}>{b.daysOverdue > 0 ? `${b.daysOverdue} days` : 'not due'}</td>
                      <td className="right">{money(b.amount)}</td>
                      <td className="right muted">{b.paid ? money(b.paid) : ''}</td>
                      <td className="right"><strong>{money(b.balance)}</strong></td>
                      <td className={over ? 'warn-cell' : ''}>
                        <input
                          className="num"
                          inputMode="decimal"
                          aria-label={`Adjust against ${b.billNo}`}
                          disabled={readOnly}
                          value={adjust[k] ?? ''}
                          onChange={(e) => setAdjust((a) => ({ ...a, [k]: e.target.value }))}
                          onDoubleClick={() => !readOnly && setAdjust((a) => ({ ...a, [k]: String(b.balance) }))}
                          title="Double-click to settle this bill in full"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty">No unpaid bills. The whole amount will stay on account (an advance).</div>
          )}
        </div>
      )}

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Amount</dt><dd>{money(amount)}</dd>
          <dt>Adjusted against bills</dt><dd>{money(adjusted)}</dd>
          <dt>On account (advance)</dt><dd className={onAccount < -0.004 ? 'bad-text' : ''}>{money(onAccount)}</dd>
          {out && (
            <>
              <dt className="net">Balance after this</dt>
              <dd className="net">₹ {money(balanceAfter)}</dd>
              {balanceAfter < -0.004 && <dd className="muted small" style={{ gridColumn: '1 / -1', textAlign: 'right' }}>negative = advance held for {party?.name}</dd>}
            </>
          )}
        </dl>
      </div>

      {appr.banner}

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        {saved && !editing && rights.canPrint && <button onClick={() => navigate(`/print/${type}/${saved.id}`)}>Print</button>}
        {saved && !editing && type === 'RECEIPT' && saved.status !== 'CANCELLED' && <ShareButton type="RECEIPT" id={saved.id} />}
        {saved && !editing && saved.status !== 'CANCELLED' && rights.canEdit && !fromReturn && <button onClick={() => setEditing(true)}><kbd>F4</kbd> Modify</button>}
        {saved && saved.status !== 'CANCELLED' && rights.canDelete && !fromReturn && <button className="danger-btn" onClick={cancelVoucher}>Cancel {cfg.one}</button>}
        {fromReturn && <span className="muted small">Created by a return: cancel the return to undo it.</span>}
        {saved && !editing && rights.canAdd && <button onClick={() => navigate(`${cfg.path}/new`)}>New {cfg.one}</button>}
        <span className="grow" />
        {!readOnly && <span className="muted small">Enter in Amount = adjust oldest bills first</span>}
        <button className="primary" onClick={() => save()} disabled={readOnly || busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

function clamp(day: string, year: { startDate: string; endDate: string }) {
  const s = isoDay(year.startDate);
  const e = isoDay(year.endDate);
  return day < s ? s : day > e ? e : day;
}
