import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso } from '../format';

/**
 * Module 32, branch / head-office sync. Tools → Branch sync: make this company the head office and allow branches,
 * or connect this company (at an outlet) to its head office; see the queue, the last syncs and the conflicts settled.
 * Reports → Consolidated (all branches): sales, item sales, stock and outstanding across head office and branches.
 */

interface Log { id: number; at: string; direction: string; branchCode: string | null; ok: boolean; summary: string; conflicts: { entity: string; key: string; rule: string; detail?: string }[] | null }
interface Branch { id: number; code: string; name: string; isActive: boolean; lastSeenAt: string | null; lastPushAt: string | null; pullVersion: string | null; queueLength: number; docs: number; mastersUpToDate: boolean }
interface Status {
  role: 'STANDALONE' | 'HQ' | 'BRANCH';
  logs: Log[];
  masterVersion?: string; masterCounts?: Record<string, number>; branches?: Branch[];
  branchCode?: string; hqUrl?: string; autoMinutes?: number; pullVersion?: string | null; lastPullAt?: string | null; lastPushAt?: string | null;
  lastAttemptAt?: string | null; lastError?: string | null; collectedUpto?: string | null; hasKey?: boolean;
  queue?: { pending: number; failing: number; sent: number };
}
interface QueueRow { id: number; type: string; docNo: string; version: string; status: string; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null }
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const ago = (s: string | null | undefined) => {
  if (!s) return 'never';
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const DIR: Record<string, string> = { PULL: 'Masters in', PUSH: 'Sent', RECEIVE: 'Received', SERVE: 'Masters out' };

export function SyncPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('tools.sync')?.canEdit;
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => { api<Status>('/sync/status').then(setS).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(''); setNotice('');
    try { await fn(); if (ok) setNotice(ok); load(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="page narrow-page">
      <div className="form-head">
        <h2>Branch sync</h2>
        {s && <span className="mode">{s.role === 'HQ' ? 'Head office' : s.role === 'BRANCH' ? `Branch ${s.branchCode}` : 'Standalone'}</span>}
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      {!s && !error && <div className="muted">Loading…</div>}
      {s?.role === 'STANDALONE' && <Standalone canEdit={canEdit} act={act} />}
      {s?.role === 'HQ' && <HeadOffice s={s} canEdit={canEdit} act={act} />}
      {s?.role === 'BRANCH' && <BranchView s={s} canEdit={canEdit} act={act} reload={load} />}
      {s && s.logs.length > 0 && <Logs logs={s.logs} />}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

function Standalone({ canEdit, act }: { canEdit: boolean; act: Act }) {
  return (
    <>
      <p className="muted">Each outlet runs its own DistroERP and keeps billing when the network is down. Head office owns the product master and prices and sends them to the outlets; outlets send their bills, returns, stock and outstanding back for consolidated reports.</p>
      <div className="sync-cards">
        <section className="sync-card">
          <h3>This is the head office</h3>
          <p className="muted small">Allow branches to connect, send them the masters and see all outlets together.</p>
          <button className="primary" disabled={!canEdit} onClick={() => act(() => api('/sync/role', { method: 'POST', json: { role: 'HQ' } }), 'This company is now the head office. Add your branches.')}>Make this the head office</button>
        </section>
        <section className="sync-card">
          <h3>This is a branch</h3>
          <p className="muted small">Connect to your head office with the branch code and key they give you.</p>
          <ConnectForm canEdit={canEdit} act={act} />
        </section>
      </div>
    </>
  );
}

function ConnectForm({ canEdit, act, initial }: { canEdit: boolean; act: Act; initial?: { hqUrl?: string; branchCode?: string; autoMinutes?: number } }) {
  const [hqUrl, setHqUrl] = useState(initial?.hqUrl ?? '');
  const [branchCode, setCode] = useState(initial?.branchCode ?? '');
  const [branchKey, setKey] = useState('');
  const [sendFrom, setFrom] = useState(todayIso());
  const [autoMinutes, setAuto] = useState(initial?.autoMinutes ?? 15);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    act(async () => {
      const r = await api<{ connectedTo: string; branch: string; first: { ok: boolean; message?: string } }>('/sync/connect', { method: 'POST', json: { hqUrl, branchCode, branchKey, sendFrom, autoMinutes } });
      if (!r.first.ok) throw new Error(`Connected to ${r.connectedTo}, but the first sync did not finish: ${r.first.message}`);
    }, 'Connected to head office; first sync done.');
  };
  return (
    <form className="sync-form" onSubmit={submit}>
      <label className="field"><span className="lbl">Head office address</span><input value={hqUrl} onChange={(e) => setHqUrl(e.target.value)} placeholder="http://192.168.1.10:3000/api" /></label>
      <label className="field"><span className="lbl">Branch code</span><input value={branchCode} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ADYAR" /></label>
      <label className="field"><span className="lbl">Branch key</span><input value={branchKey} onChange={(e) => setKey(e.target.value)} placeholder={initial ? 'Leave empty to keep the current key' : ''} autoComplete="off" /></label>
      {!initial && <label className="field"><span className="lbl">Send bills dated from</span><input type="date" value={sendFrom} onChange={(e) => setFrom(e.target.value)} /></label>}
      <label className="field"><span className="lbl">Sync every (minutes, 0 = only when asked)</span><input type="number" min={0} max={1440} value={autoMinutes} onChange={(e) => setAuto(Number(e.target.value))} /></label>
      <div><button className="primary" disabled={!canEdit || !hqUrl || !branchCode || (!initial && !branchKey)}>{initial ? 'Save & sync' : 'Connect'}</button></div>
    </form>
  );
}

function HeadOffice({ s, canEdit, act }: { s: Status; canEdit: boolean; act: Act }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [key, setKey] = useState<{ code: string; key: string } | null>(null);
  const add = (e: FormEvent) => {
    e.preventDefault();
    act(async () => { const r = await api<{ code: string; key: string }>('/sync/branches', { method: 'POST', json: { code, name } }); setKey(r); setCode(''); setName(''); });
  };
  const c = s.masterCounts ?? {};
  return (
    <>
      <p className="muted">Branches pull the masters below and cannot change them (they keep their own rack and stock levels). Their bills, returns, stock and outstanding come in for <a href="/branch-reports">Reports → Consolidated (all branches)</a>.</p>
      <div className="sync-facts">
        <span>Masters version <strong className="mono">{s.masterVersion}</strong></span>
        <span>{c.products} products · {c.taxCodes} GST rates · {c.manufacturers} manufacturers · {c.categories} categories · {c.priceLevels} price levels · {c.schemes} schemes for everyone</span>
      </div>
      {key && (
        <div className="notice" role="status">
          Branch <strong>{key.code}</strong> key: <strong className="mono">{key.key}</strong> — shown only now. Type it at the branch in Tools → Branch sync → Connect, with this server's API address. <button className="link" onClick={() => setKey(null)}>Done</button>
        </div>
      )}
      <h3>Branches</h3>
      <table className="grid">
        <thead><tr><th>Code</th><th>Name</th><th>Last sync</th><th>Waiting at branch</th><th>Masters</th><th className="right">Documents</th><th /></tr></thead>
        <tbody>
          {(s.branches ?? []).map((b) => (
            <tr key={b.id}>
              <td>{b.code}</td>
              <td>{b.name}{!b.isActive && <span className="bad-text small"> · switched off</span>}</td>
              <td title={when(b.lastPushAt)}>{ago(b.lastPushAt)}</td>
              <td>{b.lastPushAt ? b.queueLength : '—'}</td>
              <td>{!b.pullVersion ? <span className="muted">not yet</span> : b.mastersUpToDate ? <span className="ok-text">up to date</span> : <span className="warn-text">older (next sync)</span>}</td>
              <td className="right">{b.docs}</td>
              <td className="nowrap">
                {canEdit && <button className="link" onClick={() => { if (window.confirm(`Make a new key for ${b.code}? The old key stops working; type the new one at the branch.`)) act(async () => setKey(await api(`/sync/branches/${b.id}/key`, { method: 'POST' }))); }}>New key…</button>}
                {canEdit && <button className={`link${b.isActive ? ' danger' : ''}`} onClick={() => act(() => api(`/sync/branches/${b.id}/active`, { method: 'POST', json: { active: !b.isActive } }))}>{b.isActive ? 'Switch off' : 'Switch on'}</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!s.branches?.length && <div className="empty">No branches yet.</div>}
      {canEdit && (
        <form className="row sync-add" onSubmit={add}>
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Code, e.g. ADYAR" aria-label="Branch code" style={{ width: 160 }} />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Adyar outlet" aria-label="Branch name" className="grow" />
          <button className="primary" disabled={!code || !name}>Add branch</button>
        </form>
      )}
      {canEdit && <p className="small"><button className="link" onClick={() => act(() => api('/sync/role', { method: 'POST', json: { role: 'STANDALONE' } }), 'This company is standalone again.')}>Stop being the head office…</button></p>}
    </>
  );
}

function BranchView({ s, canEdit, act, reload }: { s: Status; canEdit: boolean; act: Act; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; queued: number; pulled: string; sent: number; stale: number; pending: number; message?: string } | null>(null);
  const [queue, setQueue] = useState<QueueRow[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const loadQueue = useCallback(() => { api<QueueRow[]>(`/sync/queue${showAll ? '?show=all' : ''}`).then(setQueue).catch(() => setQueue([])); }, [showAll]);
  useEffect(() => { loadQueue(); }, [loadQueue, s.lastAttemptAt]);
  const now = async () => {
    setBusy(true);
    try { setResult(await api('/sync/now', { method: 'POST' })); } catch (e) { setResult({ ok: false, queued: 0, pulled: '', sent: 0, stale: 0, pending: 0, message: (e as Error).message }); }
    setBusy(false);
    reload();
  };
  const offline = !!s.lastError;
  return (
    <>
      <div className="sync-facts">
        <span>Head office <strong>{s.hqUrl}</strong></span>
        <span>Masters <span title={when(s.lastPullAt)}>{ago(s.lastPullAt)}</span> · sent <span title={when(s.lastPushAt)}>{ago(s.lastPushAt)}</span> · {s.autoMinutes ? `every ${s.autoMinutes} min` : 'only when asked'}</span>
        <span className={offline ? 'warn-text' : 'ok-text'}>{offline ? `Working offline since ${when(s.lastPushAt ?? s.lastAttemptAt)}: ${s.lastError}` : 'Connected'}</span>
        <span>Queue: <strong>{s.queue?.pending ?? 0}</strong> waiting{s.queue?.failing ? ` (${s.queue.failing} tried, will retry)` : ''} · {s.queue?.sent ?? 0} sent</span>
      </div>
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => now()}>{busy ? 'Syncing…' : 'Sync now'}</button>
        {canEdit && <button onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Change connection…'}</button>}
        {canEdit && <button className="danger-btn" onClick={() => { if (window.confirm('Disconnect from head office? Billing goes on; nothing is sent until you connect again (the queue is kept).')) act(() => api('/sync/disconnect', { method: 'POST' }), 'Disconnected.'); }}>Disconnect</button>}
      </div>
      {result && (
        <div className={result.ok ? 'notice' : 'warn'} role="status">
          {result.ok ? 'Synced' : 'Not finished'}: {result.queued} queued · {result.pulled} · {result.sent} sent{result.stale ? ` (${result.stale} older than head office's copy)` : ''} · {result.pending} still waiting{result.message ? ` — ${result.message}` : ''}
        </div>
      )}
      {editing && <ConnectForm canEdit={canEdit} act={act} initial={{ hqUrl: s.hqUrl, branchCode: s.branchCode, autoMinutes: s.autoMinutes }} />}
      <p className="muted small">Products, GST rates, manufacturers, categories, price levels and schemes for everyone come from head office and cannot be changed here; on a product you can still set the rack and the reorder / min / max stock. Your own customers, suppliers and schemes for one customer or area stay yours.</p>
      <h3 className="row">Sync queue <span className="grow" /><label className="check" style={{ paddingTop: 0 }}><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> show sent</label></h3>
      {queue && !queue.length && <div className="muted">{showAll ? 'Nothing queued yet.' : 'Nothing waiting: head office has everything.'}</div>}
      {queue && queue.length > 0 && (
        <table className="grid">
          <thead><tr><th>Document</th><th>Changed</th><th>Status</th><th>Tries</th><th>Last error</th></tr></thead>
          <tbody>
            {queue.map((q) => (
              <tr key={q.id}>
                <td>{q.type === 'SALE' ? 'Bill' : 'Sales return'} {q.docNo}</td>
                <td>{when(q.version)}</td>
                <td>{q.status === 'PENDING' ? <span className="warn-text">Waiting</span> : q.status === 'SENT' ? <span className="ok-text">Sent {when(q.sentAt)}</span> : <span className="muted">Replaced by a later change</span>}</td>
                <td>{q.attempts || ''}</td>
                <td className="small">{q.lastError}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Logs({ logs }: { logs: Log[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <h3>Recent syncs</h3>
      <table className="grid">
        <tbody>
          {logs.map((l) => (
            <tr key={l.id}>
              <td className="nowrap">{when(l.at)}</td>
              <td>{DIR[l.direction] ?? l.direction}{l.branchCode ? ` · ${l.branchCode}` : ''}</td>
              <td>
                {l.summary}
                {l.conflicts && l.conflicts.length > 0 && (
                  <>
                    {' '}<button className="link" onClick={() => setOpen(open === l.id ? null : l.id)}>{l.conflicts.length} conflict{l.conflicts.length === 1 ? '' : 's'} settled</button>
                    {open === l.id && (
                      <ul className="small sync-conflicts">
                        {l.conflicts.map((c, i) => <li key={i}><strong>{c.entity} {c.key}</strong>: {c.rule}{c.detail ? ` (${c.detail})` : ''}</li>)}
                      </ul>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ───────────── consolidated reports ─────────────

interface SalesRep { rows: { outlet: string; code: string; bills: number; taxable: number; tax: number; sales: number; returns: number; netSales: number; lastSync: string | null }[]; total: { bills: number; taxable: number; tax: number; sales: number; returns: number; netSales: number }; days: Record<string, number | string>[] }
interface PivotRep { outlets: string[]; rows: { code: string; name: string; qty: number; value: number; byOutlet: Record<string, { qty: number; value: number }> }[]; asOf?: Record<string, string | null> }
interface OutRep { outlets: { code: string; outlet: string; customers: number; balance: number; overdue: number; asOf: string | null }[]; total: { balance: number; overdue: number }; top: { outlet: string; partyName: string; balance: number; overdue: number }[] }

export function BranchReportsPage() {
  const [tab, setTab] = useState<'sales' | 'items' | 'stock' | 'outstanding'>('sales');
  const first = todayIso().slice(0, 8) + '01';
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    setData(null); setError('');
    const qs = tab === 'sales' || tab === 'items' ? `?from=${from}&to=${to}` : '';
    api(`/sync/reports/${tab}${qs}`).then(setData).catch((e) => setError(e.message));
  }, [tab, from, to]);
  const s = data as SalesRep | null;
  const p = data as PivotRep | null;
  const o = data as OutRep | null;
  return (
    <div className="page">
      <div className="form-head">
        <h2>Consolidated (all branches)</h2>
        <div className="seg" role="tablist">
          {([['sales', 'Sales'], ['items', 'Item sales'], ['stock', 'Stock'], ['outstanding', 'Outstanding']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        {(tab === 'sales' || tab === 'items') && (
          <>
            <label className="row small">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="row small">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </>
        )}
        {(tab === 'items' || tab === 'stock') && <input type="search" placeholder="Filter products" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      <p className="muted small">Head office figures are live; a branch's are as of its last sync (a branch working offline catches up when it reconnects).</p>
      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="muted">Loading…</div>}
      {tab === 'sales' && s?.rows && (
        <table className="grid">
          <thead><tr><th>Outlet</th><th>Last sync</th><th className="right">Bills</th><th className="right">Taxable</th><th className="right">GST</th><th className="right">Sales</th><th className="right">Returns</th><th className="right">Net sales</th><th className="right">Share</th></tr></thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={r.code}>
                <td>{r.outlet} <span className="muted small">{r.code}</span></td>
                <td>{r.code === 'HQ' ? 'live' : ago(r.lastSync)}</td>
                <td className="right">{r.bills}</td><td className="right">{money(r.taxable)}</td><td className="right">{money(r.tax)}</td>
                <td className="right">{money(r.sales)}</td><td className="right">{money(r.returns)}</td><td className="right"><strong>{money(r.netSales)}</strong></td>
                <td className="right">{s.total.netSales ? `${Math.round((r.netSales / s.total.netSales) * 100)}%` : ''}</td>
              </tr>
            ))}
            <tr className="total-row"><td>Total</td><td /><td className="right">{s.total.bills}</td><td className="right">{money(s.total.taxable)}</td><td className="right">{money(s.total.tax)}</td><td className="right">{money(s.total.sales)}</td><td className="right">{money(s.total.returns)}</td><td className="right"><strong>{money(s.total.netSales)}</strong></td><td /></tr>
          </tbody>
        </table>
      )}
      {tab === 'sales' && s?.days && s.days.length > 0 && (
        <>
          <h3>Net sales by day</h3>
          <table className="grid">
            <thead><tr><th>Date</th>{s.rows.map((r) => <th key={r.code} className="right">{r.code}</th>)}<th className="right">Total</th></tr></thead>
            <tbody>
              {s.days.map((d) => {
                const tot = s.rows.reduce((a, r) => a + Number(d[r.code] ?? 0), 0);
                return <tr key={String(d.date)}><td>{dateFmt(String(d.date))}</td>{s.rows.map((r) => <td key={r.code} className="right">{d[r.code] != null ? money(Number(d[r.code])) : ''}</td>)}<td className="right">{money(tot)}</td></tr>;
              })}
            </tbody>
          </table>
        </>
      )}
      {(tab === 'items' || tab === 'stock') && p?.rows && (
        <div className="report-scroll">
          <table className="grid">
            <thead>
              <tr><th>Product</th>{p.outlets.map((x) => <th key={x} className="right" title={p.asOf?.[x] ? `as of ${when(p.asOf[x])}` : undefined}>{x}</th>)}<th className="right">Total qty</th><th className="right">{tab === 'stock' ? 'Value (cost)' : 'Value (taxable)'}</th></tr>
            </thead>
            <tbody>
              {p.rows.filter((r) => !q || `${r.code} ${r.name}`.toLowerCase().includes(q.toLowerCase())).map((r) => (
                <tr key={r.code}>
                  <td>{r.name} <span className="muted small">{r.code}</span></td>
                  {p.outlets.map((x) => <td key={x} className="right">{r.byOutlet[x] ? qtyFmt(r.byOutlet[x].qty) : ''}</td>)}
                  <td className="right"><strong>{qtyFmt(r.qty)}</strong></td><td className="right">{money(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!p.rows.length && <div className="empty">Nothing in this period.</div>}
        </div>
      )}
      {tab === 'outstanding' && o?.outlets && (
        <>
          <table className="grid">
            <thead><tr><th>Outlet</th><th>As of</th><th className="right">Customers owing</th><th className="right">Outstanding</th><th className="right">Overdue</th></tr></thead>
            <tbody>
              {o.outlets.map((r) => <tr key={r.code}><td>{r.outlet} <span className="muted small">{r.code}</span></td><td>{r.code === 'HQ' ? 'live' : when(r.asOf)}</td><td className="right">{r.customers}</td><td className="right">{money(r.balance)}</td><td className={`right${r.overdue > 0 ? ' bad-text' : ''}`}>{money(r.overdue)}</td></tr>)}
              <tr className="total-row"><td>Total</td><td /><td /><td className="right">{money(o.total.balance)}</td><td className="right">{money(o.total.overdue)}</td></tr>
            </tbody>
          </table>
          <h3>Largest balances</h3>
          <table className="grid">
            <thead><tr><th>Customer</th><th>Outlet</th><th className="right">Outstanding</th><th className="right">Overdue</th></tr></thead>
            <tbody>{o.top.map((t, i) => <tr key={i}><td>{t.partyName}</td><td>{t.outlet}</td><td className="right">{money(t.balance)}</td><td className="right">{t.overdue ? money(t.overdue) : ''}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </div>
  );
}
