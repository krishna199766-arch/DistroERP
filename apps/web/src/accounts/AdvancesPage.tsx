import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';
import { DOC_ROUTE, DOC_LABEL } from '../books/common';

type Kind = 'CUSTOMER' | 'SUPPLIER';
interface Voucher {
  id: number; type: string; docNo: string; docDate: string; mode: string; sourceType: string | null;
  amount: number; allocated: number; unallocated: number;
  allocations: { billType: string; billId: number | null; billNo: string; amount: number }[];
}
interface Bill { billType: string; billId: number | null; billNo: string; billDate: string; dueDate: string; amount: number; paid: number; balance: number; daysOverdue: number }
interface Party { partyId: number; name: string; advance: number; due: number; canApply: number; vouchers: Voucher[]; applied?: Voucher[]; bills: Bill[] }
interface Listing { kind: Kind; parties: Party[]; totalAdvance: number; totalCanApply: number }

const WORD: Record<Kind, { party: string; money: string; bills: string }> = {
  CUSTOMER: { party: 'Customer', money: 'received', bills: 'invoices' },
  SUPPLIER: { party: 'Supplier', money: 'paid', bills: 'purchase bills' },
};
const billLink = (b: { billType: string; billId: number | null; billNo: string }) =>
  b.billId && DOC_ROUTE[b.billType] ? <Link to={`${DOC_ROUTE[b.billType]}/${b.billId}`}>{b.billNo}</Link> : <>{b.billNo}</>;

/**
 * Advances: receipts/payments and credit/debit notes not yet matched to bills. Apply them oldest first,
 * to one bill, or release an applied amount. Only the bill-wise matching changes; the books already have the money.
 */
export default function AdvancesPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('accounts.advances');
  const [params, setParams] = useSearchParams();
  const kind: Kind = params.get('kind') === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';
  const openId = params.get('partyId') ? Number(params.get('partyId')) : null;
  const [list, setList] = useState<Listing | null>(null);
  const [detail, setDetail] = useState<Party | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const w = WORD[kind];

  const load = useCallback(async () => {
    setError('');
    const [l, d] = await Promise.all([
      api<Listing>(`/advances?kind=${kind}`),
      openId ? api<Listing>(`/advances?kind=${kind}&partyId=${openId}`).then((x) => x.parties[0] ?? null) : Promise.resolve(null),
    ]);
    setList(l);
    setDetail(d);
  }, [kind, openId]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await fn());
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const apply = (partyId: number, extra: Record<string, unknown> = {}) =>
    run(async () => {
      const r = await api<{ party: string; total: number; applied: { voucherNo: string; billNo: string; amount: number }[] }>('/advances/apply', { method: 'POST', json: { kind, partyId, ...extra } });
      if (!r.total) return `Nothing to apply for ${r.party}.`;
      return `Applied ₹ ${money(r.total)} for ${r.party}: ` + r.applied.map((a) => `${a.voucherNo} → ${a.billNo} ₹ ${money(a.amount)}`).join(', ') + '.';
    });
  const release = (v: Voucher, a: Voucher['allocations'][number]) => {
    if (!window.confirm(`Take ₹ ${money(a.amount)} of ${v.docNo} back off ${a.billNo}? The bill becomes unpaid by that much and the money is an advance again.`)) return;
    run(async () => {
      const r = await api<{ voucherNo: string; billNo: string; amount: number }>('/advances/release', { method: 'POST', json: { voucherId: v.id, billType: a.billType, billId: a.billId } });
      return `Released ₹ ${money(r.amount)} of ${r.voucherNo} from ${r.billNo}.`;
    });
  };
  const open = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('partyId', String(id)); else next.delete('partyId');
    setParams(next, { replace: true });
  };

  if (!rights?.canView) return <div className="page">You don't have access to advances.</div>;
  const canEdit = !!rights.canEdit;

  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="form-head">
        <h2>Adjust advances</h2>
        <div className="seg" role="radiogroup" aria-label="Customers or suppliers">
          {(['CUSTOMER', 'SUPPLIER'] as Kind[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setParams({ kind: k }, { replace: true })}>
              {k === 'CUSTOMER' ? 'Customers' : 'Suppliers'}
            </button>
          ))}
        </div>
        <span className="grow" />
        {list && <span className="muted">Advances ₹ {money(list.totalAdvance)} · can be applied now ₹ {money(list.totalCanApply)}</span>}
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Money {w.money} without picking {w.bills} (and credit/debit notes) waits here as an advance. Apply it to {w.bills} to show them as paid. The books
        do not change; only which bills are open does.
      </p>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      {list && (
        <table className="grid">
          <thead><tr><th>{w.party}</th><th className="right">Advance</th><th className="right">Open {w.bills}</th><th className="right">Can apply</th><th /></tr></thead>
          <tbody>
            {list.parties.map((p) => (
              <Fragment key={p.partyId}>
                <tr className={openId === p.partyId ? 'active-row' : ''} onClick={() => open(openId === p.partyId ? null : p.partyId)} style={{ cursor: 'pointer' }}>
                  <td><span aria-hidden>{openId === p.partyId ? '▾' : '▸'}</span> {p.name}</td>
                  <td className="right">{money(p.advance)}</td>
                  <td className="right">{money(p.due)}</td>
                  <td className="right"><strong>{money(p.canApply)}</strong></td>
                  <td className="right" onClick={(e) => e.stopPropagation()}>
                    {canEdit && p.canApply > 0 && <button disabled={busy} onClick={() => apply(p.partyId)}>Apply oldest first</button>}
                  </td>
                </tr>
                {openId === p.partyId && detail && (
                  <tr className="detail-row"><td colSpan={5}><PartyDetail p={detail} kind={kind} canEdit={canEdit} busy={busy} onApply={apply} onRelease={release} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {list && !list.parties.length && <div className="empty">No {kind === 'CUSTOMER' ? 'customer' : 'supplier'} has an advance waiting. Money {w.money} on account will appear here.</div>}
      {openId && detail && !list?.parties.some((p) => p.partyId === openId) && (
        <div className="dash-detail">
          <h3>{detail.name}</h3>
          <PartyDetail p={detail} kind={kind} canEdit={canEdit} busy={busy} onApply={apply} onRelease={release} />
        </div>
      )}
      {!list && !error && <div className="empty">Loading…</div>}
    </div>
  );
}

function PartyDetail({ p, kind, canEdit, busy, onApply, onRelease }: {
  p: Party; kind: Kind; canEdit: boolean; busy: boolean;
  onApply: (partyId: number, extra?: Record<string, unknown>) => void;
  onRelease: (v: Voucher, a: Voucher['allocations'][number]) => void;
}) {
  const w = WORD[kind];
  return (
    <div className="adv-detail">
      <div>
        <h4>Advances waiting</h4>
        {p.vouchers.length ? (
          <table className="grid inner">
            <thead><tr><th>Date</th><th>Voucher</th><th className="right">Amount</th><th className="right">Already applied</th><th className="right">Left</th></tr></thead>
            <tbody>
              {p.vouchers.map((v) => (
                <tr key={v.id}>
                  <td>{dateFmt(v.docDate)}</td>
                  <td><Link to={`${DOC_ROUTE[v.type]}/${v.id}`}>{v.docNo}</Link> <span className="muted small">{DOC_LABEL[v.type]}</span></td>
                  <td className="right">{money(v.amount)}</td>
                  <td className="right muted">{v.allocated ? money(v.allocated) : ''}</td>
                  <td className="right"><strong>{money(v.unallocated)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted small">No advance waiting.</p>}
      </div>
      <div>
        <h4>Open {w.bills}</h4>
        {p.bills.length ? (
          <table className="grid inner">
            <thead><tr><th>Bill</th><th>Due</th><th className="right">Balance</th><th /></tr></thead>
            <tbody>
              {p.bills.map((b) => (
                <tr key={`${b.billType}-${b.billId}`}>
                  <td>{billLink(b)}</td>
                  <td className={b.daysOverdue > 0 ? 'bad-text' : 'muted'}>{dateFmt(b.dueDate)}{b.daysOverdue > 0 ? ` · ${b.daysOverdue} d overdue` : ''}</td>
                  <td className="right">{money(b.balance)}</td>
                  <td className="right">
                    {canEdit && p.advance > 0 && (
                      <button className="link" disabled={busy} onClick={() => onApply(p.partyId, { billType: b.billType, billId: b.billId })}>
                        Apply ₹ {money(Math.min(p.advance, b.balance))}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted small">No open {w.bills}.</p>}
      </div>
      {!!p.applied?.length && (
        <div className="adv-wide">
          <h4>Already applied <span className="muted small">· release to take money back off a bill</span></h4>
          <table className="grid inner">
            <thead><tr><th>Voucher</th><th>Bill</th><th className="right">Amount</th><th /></tr></thead>
            <tbody>
              {p.applied.flatMap((v) => v.allocations.map((a) => (
                <tr key={`${v.id}-${a.billType}-${a.billId}`}>
                  <td><Link to={`${DOC_ROUTE[v.type]}/${v.id}`}>{v.docNo}</Link> <span className="muted small">{dateFmt(v.docDate)}</span></td>
                  <td>{billLink(a)}</td>
                  <td className="right">{money(a.amount)}</td>
                  <td className="right">{canEdit && <button className="link danger" disabled={busy} onClick={() => onRelease(v, a)}>Release</button>}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
