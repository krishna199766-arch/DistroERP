import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money } from '../format';

/**
 * Module 34, staff side. Customer web access: who may order on the web (/shop), their login id, a temporary password
 * to pass on, switch off, unlock. Web orders: orders customers placed, to confirm (or turn down with a reason) and bill.
 */

interface AccessRow {
  id: number; code: string; name: string; city: string | null; mobile: string | null; email: string | null; isActive: boolean; webOrders: number;
  access: { id: number; loginId: string; isActive: boolean; mustChangePassword: boolean; lastLoginAt: string | null; locked: boolean } | null;
}
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function PortalAccessPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('master.portal')?.canEdit;
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'all' | 'with' | 'without'>('all');
  const [data, setData] = useState<{ enabled: boolean; rows: AccessRow[] } | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<AccessRow | null>(null);
  const [given, setGiven] = useState<{ customer: string; loginId: string; password: string | null } | null>(null);

  const load = useCallback(() => {
    api<{ enabled: boolean; rows: AccessRow[] }>(`/portal-admin/accounts?q=${encodeURIComponent(q)}`).then(setData).catch((e) => setError(e.message));
  }, [q]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const act = async (r: AccessRow, body: { active?: boolean; unlock?: boolean }) => {
    setError('');
    try {
      await api(`/portal-admin/accounts/${r.id}/access`, { method: 'POST', json: body });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const rows = (data?.rows ?? []).filter((r) => (show === 'with' ? !!r.access : show === 'without' ? !r.access : true));
  const shopUrl = `${window.location.origin}/shop`;

  return (
    <div className="page">
      <div className="form-head">
        <h2>Customer web access</h2>
        <input type="search" placeholder="Search customer, code, mobile" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
        <div className="seg" role="radiogroup" aria-label="Show">
          {([['all', 'All'], ['with', 'With access'], ['without', 'No access']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>
          ))}
        </div>
      </div>
      {data && !data.enabled && <div className="warn">Web ordering is switched off: customers cannot sign in. Turn on Settings → Portal → "Customers can order on the web".</div>}
      <p className="muted small">Customers order at <a href={shopUrl} target="_blank" rel="noreferrer">{shopUrl}</a> with the login id and password you give them here. They see your catalogue at their own rates and offers, their orders, bills and dues — nothing of other customers.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {given && (
        <div className="notice" role="status">
          {given.customer}: login id <strong>{given.loginId}</strong>
          {given.password ? <> · temporary password <strong className="mono">{given.password}</strong> (shown only now — pass it to the customer; they choose their own at the first sign-in)</> : ' · password set; they change it at the first sign-in'}
          <button className="link" onClick={() => setGiven(null)}>Done</button>
        </div>
      )}
      <table className="grid">
        <thead><tr><th>Customer</th><th>Mobile</th><th>Login id</th><th>Status</th><th>Last sign-in</th><th>Web orders</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name} <span className="muted small">{r.code}{r.city ? ` · ${r.city}` : ''}</span>{!r.isActive && <span className="bad-text small"> · inactive</span>}</td>
              <td>{r.mobile}</td>
              <td>{r.access?.loginId ?? <span className="muted">—</span>}</td>
              <td>
                {!r.access ? <span className="muted">No access</span>
                  : !r.access.isActive ? <span className="bad-text">Switched off</span>
                  : r.access.locked ? <span className="warn-text">Locked (wrong passwords)</span>
                  : r.access.mustChangePassword ? <span className="warn-text">Temporary password</span>
                  : <span className="ok-text">Active</span>}
              </td>
              <td>{when(r.access?.lastLoginAt ?? null)}</td>
              <td>{r.webOrders || ''}</td>
              <td className="nowrap">
                {canEdit && (
                  <>
                    <button className="link" onClick={() => setEditing(r)}>{r.access ? 'New password…' : 'Give access…'}</button>
                    {r.access?.locked && <button className="link" onClick={() => act(r, { unlock: true })}>Unlock</button>}
                    {r.access && <button className={`link${r.access.isActive ? ' danger' : ''}`} onClick={() => act(r, { active: !r.access!.isActive })}>{r.access.isActive ? 'Switch off' : 'Switch on'}</button>}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !rows.length && <div className="empty">No customers match.</div>}
      {editing && <GrantDialog row={editing} onClose={() => setEditing(null)} onDone={(g) => { setEditing(null); setGiven(g); load(); }} />}
    </div>
  );
}

function GrantDialog({ row, onClose, onDone }: { row: AccessRow; onClose: () => void; onDone: (g: { customer: string; loginId: string; password: string | null }) => void }) {
  const [loginId, setLoginId] = useState(row.access?.loginId ?? row.mobile ?? row.code.toLowerCase());
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      onDone(await api(`/portal-admin/accounts/${row.id}`, { method: 'POST', json: { loginId, password } }));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal" style={{ width: 'min(460px, 94vw)' }} onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <h3>{row.access ? 'New password' : 'Give web access'}: {row.name}</h3>
        <label className="field"><span className="lbl">Login id</span><input autoFocus value={loginId} onChange={(e) => setLoginId(e.target.value)} /></label>
        <span className="muted small">The mobile number or customer code is easy for them to remember.</span>
        <label className="field"><span className="lbl">Password</span><input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave empty to make a temporary one" autoComplete="off" /></label>
        <span className="muted small">At least 8 characters. Either way the customer must choose their own at the first sign-in.</span>
        {error && <div className="error">{error}</div>}
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary">{row.access ? 'Set password' : 'Give access'}</button>
        </div>
      </form>
    </div>
  );
}

interface WebOrder {
  id: number; docNo: string; docDate: string; deliveryDate: string | null; customerId: number; customerName: string; reference: string | null; remarks: string | null;
  amount: number; items: number; ordered: number; billed: number; state: string; waiting: boolean; acceptedAt: string | null; cancelReason: string | null; createdAt: string;
  customer: { code: string; city: string | null; mobile: string | null };
}
const STATE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: 'To supply', cls: '' }, PART_BILLED: { label: 'Part billed', cls: 'warn-text' }, BILLED: { label: 'Billed', cls: 'ok-text' },
  CLOSED: { label: 'Closed', cls: 'muted' }, CANCELLED: { label: 'Cancelled', cls: 'bad-text' },
};

export function WebOrdersPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('inventory.webOrders');
  const navigate = useNavigate();
  const [show, setShow] = useState<'pending' | 'all'>('pending');
  const [rows, setRows] = useState<WebOrder[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => {
    api<WebOrder[]>(`/portal-admin/orders?show=${show}`).then(setRows).catch((e) => setError(e.message));
  }, [show]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const accept = async (o: WebOrder) => {
    setError('');
    try {
      await api(`/portal-admin/orders/${o.id}/accept`, { method: 'POST' });
      setNotice(`${o.docNo} confirmed. ${o.customerName} sees it as confirmed and can no longer cancel it on the web.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const reject = async (o: WebOrder) => {
    const reason = window.prompt(`Turn down ${o.docNo} from ${o.customerName}? The reason is shown to the customer.`, '');
    if (reason == null) return;
    setError('');
    try {
      await api(`/portal-admin/orders/${o.id}/reject`, { method: 'POST', json: { reason } });
      setNotice(`${o.docNo} turned down.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const waiting = (rows ?? []).filter((r) => r.waiting).length;

  return (
    <div className="page">
      <div className="form-head">
        <h2>Web orders</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          {([['pending', 'To supply'], ['all', 'All']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>
          ))}
        </div>
        {waiting > 0 && <span className="warn-text">{waiting} waiting to be confirmed</span>}
      </div>
      <p className="muted small">Orders customers placed at /shop. Confirm one when you have seen it (the customer can cancel it on the web only until then), then bill it from the sales order (<kbd>Make bill</kbd>) or put it on a delivery challan, as for any order.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <table className="grid">
        <thead><tr><th>Order</th><th>Placed</th><th>Customer</th><th>Deliver by</th><th className="right">Items</th><th className="right">Value</th><th>Status</th><th /></tr></thead>
        <tbody>
          {(rows ?? []).map((o) => (
            <tr key={o.id} className={o.waiting ? 'row-attn' : ''}>
              <td><Link to={`/sales-orders/${o.id}`}>{o.docNo}</Link>{o.reference && <div className="muted small">Their no. {o.reference}</div>}</td>
              <td>{when(o.createdAt)}</td>
              <td>{o.customerName} <span className="muted small">{o.customer.city ?? ''}{o.customer.mobile ? ` · ${o.customer.mobile}` : ''}</span>{o.remarks && <div className="muted small">“{o.remarks}”</div>}</td>
              <td>{dateFmt(o.deliveryDate)}</td>
              <td className="right">{o.items}</td>
              <td className="right">{money(o.amount)}</td>
              <td>
                {o.waiting ? <span className="warn-text">Waiting to confirm</span> : <span className={STATE[o.state]?.cls}>{STATE[o.state]?.label ?? o.state}</span>}
                {o.state === 'CANCELLED' && o.cancelReason && <div className="muted small">{o.cancelReason}</div>}
              </td>
              <td className="nowrap">
                {o.waiting && rights?.canEdit && <button className="link" onClick={() => accept(o)}>Confirm</button>}
                {o.state === 'OPEN' && rights?.canDelete && <button className="link danger" onClick={() => reject(o)}>Turn down…</button>}
                {(o.state === 'OPEN' || o.state === 'PART_BILLED') && !o.waiting && <button className="link" onClick={() => navigate(`/sales-orders/${o.id}`)}>Open to bill</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows && !rows.length && <div className="empty">{show === 'pending' ? 'No web orders to supply.' : 'No web orders yet.'} Give customers access in Master → Customer web access.</div>}
    </div>
  );
}
