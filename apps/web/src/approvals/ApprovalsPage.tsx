import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { money } from '../format';

interface Req {
  id: number; kind: string; kindLabel: string; status: string; title: string; detail: string; amount: number; requestedAt: string; requestedByName: string;
  decidedAt: string | null; decidedByName: string; decisionNote: string | null; usedAt: string | null; usedRef: string | null;
}
const STATUS: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Waiting', cls: 'warn-text' }, APPROVED: { label: 'Approved', cls: 'ok-text' }, REJECTED: { label: 'Rejected', cls: 'bad-text' }, USED: { label: 'Approved · used', cls: 'muted' },
};
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * Approvals: what the counter sent to the owner (credit limit, extra discount, large payment or purchase order).
 * Big buttons and one column on a phone. Refreshes by itself. Others see their own requests and the answers.
 */
export default function ApprovalsPage() {
  const { session } = useAuth();
  const [status, setStatus] = useState('PENDING');
  const [data, setData] = useState<{ canDecide: boolean; rows: Req[] } | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api<{ canDecide: boolean; rows: Req[] }>(`/approvals?status=${status}`).then(setData).catch((e) => setError(e.message));
  }, [status]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const decide = async (r: Req, approve: boolean) => {
    setError('');
    try {
      await api(`/approvals/${r.id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', json: { note: notes[r.id] ?? '' } });
      setNotice(`#${r.id} ${approve ? 'approved' : 'rejected'}: ${r.title}. The counter's screen saves (or shows your answer) by itself.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="page">
      <div className="form-head">
        <h2>Approvals</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          {[['PENDING', 'Waiting'], ['ALL', 'All']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={status === k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}
        </div>
      </div>
      <p className="muted small">{session!.company.name}. {data?.canDecide ? 'Requests from the counter for you to decide.' : 'Your requests and the owner\'s answers.'} Open this page on your phone (same network) to approve on the move.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="approval-cards">
        {(data?.rows ?? []).map((r) => (
          <article key={r.id} className="approval-card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted small">#{r.id} · {r.kindLabel} · {r.requestedByName} · {when(r.requestedAt)}</span>
              <span className={STATUS[r.status]?.cls}>{STATUS[r.status]?.label ?? r.status}</span>
            </div>
            <h3>{r.title}</h3>
            <div className="detail">{r.detail}</div>
            {r.amount > 0 && <div><strong>₹ {money(r.amount)}</strong></div>}
            {r.status !== 'PENDING' && (
              <div className="muted small">
                {r.decidedByName && `${r.status === 'REJECTED' ? 'Rejected' : 'Approved'} by ${r.decidedByName} ${when(r.decidedAt)}`}{r.decisionNote ? ` — “${r.decisionNote}”` : ''}
                {r.usedRef && ` · used on ${r.usedRef}`}
              </div>
            )}
            {r.status === 'PENDING' && data?.canDecide && (
              <>
                <input aria-label={`Note for #${r.id}`} placeholder="Note (needed to reject)" value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} style={{ width: '100%', marginTop: 6 }} />
                <div className="actions">
                  <button className="primary" onClick={() => decide(r, true)}>Approve</button>
                  <button className="danger-btn" onClick={() => decide(r, false)}>Reject</button>
                </div>
              </>
            )}
          </article>
        ))}
      </div>
      {data && !data.rows.length && <div className="empty">{status === 'PENDING' ? 'Nothing waiting.' : 'No requests yet.'}</div>}
      <p className="muted small">What goes to the owner is set in Settings → Approvals (discount above the allowed %, payments and purchase orders above an amount) and Settings → Sales (credit limit: "APPROVAL").</p>
    </div>
  );
}
