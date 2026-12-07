import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';

interface Req { id: number; message: string; status: string; note?: string | null }

/**
 * When a save is held for the owner's approval (APPROVAL_NEEDED / APPROVAL_PENDING), shows a banner, checks the
 * request every few seconds, and saves again by itself with the approval as soon as the owner approves.
 * Usage: `const appr = useApprovalWait((id) => save(id))`; in the save's catch: `if (appr.handle(e)) return;`;
 * send `approvalId` in the save body; render `{appr.banner}`.
 */
export function useApprovalWait(retry: (approvalId: number) => void) {
  const [req, setReq] = useState<Req | null>(null);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  useEffect(() => {
    if (!req || req.status !== 'PENDING') return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ status: string; decisionNote: string | null }>(`/approvals/${req.id}`);
        if (r.status === 'PENDING') return;
        setReq({ ...req, status: r.status, note: r.decisionNote });
        if (r.status === 'APPROVED') retryRef.current(req.id);
      } catch {
        /* keep waiting */
      }
    }, 4000);
    return () => clearInterval(t);
  }, [req]);

  const handle = (e: unknown) => {
    if (e instanceof ApiError && (e.code === 'APPROVAL_NEEDED' || e.code === 'APPROVAL_PENDING') && e.data?.requestId) {
      setReq({ id: e.data.requestId, message: e.message, status: 'PENDING' });
      return true;
    }
    return false;
  };

  const banner = req ? (
    <div className={req.status === 'REJECTED' ? 'error' : 'notice'} role="status">
      {req.status === 'PENDING' && <>⏳ {req.message} Waiting for the owner… this saves by itself once approved.</>}
      {req.status === 'APPROVED' && <>✓ Approved by the owner{req.note ? `: ${req.note}` : ''}. Saving…</>}
      {req.status === 'REJECTED' && <>✗ The owner rejected request #{req.id}{req.note ? `: ${req.note}` : ''}. Change it and save again.</>}
      {req.status === 'PENDING' && <button className="link" onClick={() => retryRef.current(req.id)}>Check now</button>}
      <button className="link" onClick={() => setReq(null)}>Dismiss</button>
    </div>
  ) : null;

  return { handle, banner, clear: () => setReq(null), waiting: req?.status === 'PENDING' };
}
