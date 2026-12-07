import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, todayIso } from '../format';

/**
 * Module 33, staff side. Master → Rep app access & beat plan: give a rep the app, set which beats they work on which
 * day. Reports → Rep activity & collections: a day of calls with the route and distance, collections to approve into
 * receipts, and performance against target.
 */

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const OUTCOME: Record<string, string> = { ORDER: 'Order', NO_ORDER: 'No order', COLLECTION: 'Collection' };
const time = (s: string | null | undefined) => (s ? new Date(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—');
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

interface RepRow {
  id: number; code: string; name: string; mobile: string | null; isActive: boolean; monthlyTarget: number; customers: number;
  access: { loginId: string; isActive: boolean; mustChangePassword: boolean; lastLoginAt: string | null; locked: boolean } | null;
  beats: { weekday: number; areaId: number; area: string }[];
}
interface Area { id: number; name: string; type: string }

export function RepAccessPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('master.repApp')?.canEdit;
  const [data, setData] = useState<{ areas: Area[]; rows: RepRow[] } | null>(null);
  const [error, setError] = useState('');
  const [given, setGiven] = useState<{ rep: string; loginId: string; password: string | null } | null>(null);
  const [granting, setGranting] = useState<RepRow | null>(null);
  const [planning, setPlanning] = useState<RepRow | null>(null);
  const load = useCallback(() => { api<{ areas: Area[]; rows: RepRow[] }>('/rep-admin/accounts').then(setData).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);
  const access = async (r: RepRow, body: { active?: boolean; unlock?: boolean }) => {
    setError('');
    try { await api(`/rep-admin/accounts/${r.id}/access`, { method: 'POST', json: body }); load(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="page">
      <div className="form-head"><h2>Rep app access &amp; beat plan</h2></div>
      <p className="muted">Reps open <strong>{window.location.origin}/rep</strong> on their phone. They see the customers on that day's beats, take orders, record why there was no order and collect money — also without network. Customers are a rep's when the customer master names the rep, or when they are on one of the rep's beats with no rep named.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {given && (
        <div className="notice" role="status">
          {given.rep}: login id <strong className="mono">{given.loginId}</strong>{given.password ? <> · temporary password <strong className="mono">{given.password}</strong> (shown only now; they choose their own at the first sign-in)</> : ' · password set'}. <button className="link" onClick={() => setGiven(null)}>Done</button>
        </div>
      )}
      <table className="grid">
        <thead><tr><th>Rep</th><th className="right">Customers</th><th className="right">Monthly target</th><th>App</th><th>Beat plan</th><th /></tr></thead>
        <tbody>
          {data?.rows.map((r) => (
            <tr key={r.id} className={r.isActive ? '' : 'muted'}>
              <td>{r.name} <span className="muted small">{r.code}{r.mobile ? ` · ${r.mobile}` : ''}</span></td>
              <td className="right">{r.customers}</td>
              <td className="right">{r.monthlyTarget ? money(r.monthlyTarget) : '—'}</td>
              <td>
                {!r.access ? <span className="muted">No access</span> : (
                  <>
                    <span className="mono">{r.access.loginId}</span>
                    {!r.access.isActive && <span className="bad-text small"> · switched off</span>}
                    {r.access.locked && <span className="bad-text small"> · locked</span>}
                    <div className="muted small">{r.access.mustChangePassword ? 'first sign-in to do' : `last sign-in ${when(r.access.lastLoginAt)}`}</div>
                  </>
                )}
              </td>
              <td className="small">{r.beats.length ? [1, 2, 3, 4, 5, 6, 7].filter((d) => r.beats.some((b) => b.weekday === d)).map((d) => `${DAYS[d]}: ${r.beats.filter((b) => b.weekday === d).map((b) => b.area).join(', ')}`).join(' · ') : <span className="muted">none (all their customers every day)</span>}</td>
              <td className="nowrap">
                {canEdit && <button className="link" onClick={() => setGranting(r)}>{r.access ? 'New password…' : 'Give access…'}</button>}
                {canEdit && r.access && <button className={`link${r.access.isActive ? ' danger' : ''}`} onClick={() => access(r, { active: !r.access!.isActive })}>{r.access.isActive ? 'Switch off' : 'Switch on'}</button>}
                {canEdit && r.access?.locked && <button className="link" onClick={() => access(r, { unlock: true })}>Unlock</button>}
                {canEdit && <button className="link" onClick={() => setPlanning(r)}>Beat plan…</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !data.rows.length && <div className="empty">No reps yet. Add them in Master → Sales rep.</div>}
      {granting && <GrantDialog rep={granting} onClose={() => setGranting(null)} onDone={(g) => { setGiven(g); setGranting(null); load(); }} />}
      {planning && data && <BeatPlanDialog rep={planning} areas={data.areas} onClose={() => setPlanning(null)} onDone={() => { setPlanning(null); load(); }} />}
    </div>
  );
}

function GrantDialog({ rep, onClose, onDone }: { rep: RepRow; onClose: () => void; onDone: (g: { rep: string; loginId: string; password: string | null }) => void }) {
  const [loginId, setLoginId] = useState(rep.access?.loginId ?? rep.mobile ?? rep.code.toLowerCase());
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try { onDone(await api(`/rep-admin/accounts/${rep.id}`, { method: 'POST', json: { loginId, password: password || undefined } })); } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={`App access for ${rep.name}`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form className="modal" onSubmit={submit}>
        <h3>App access for {rep.name}</h3>
        <label className="field"><span className="lbl">Login id</span><input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoFocus /></label>
        <label className="field"><span className="lbl">Password (leave empty for a temporary one)</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <p className="muted small">Either way the rep chooses their own password at the first sign-in.</p>
        {error && <div className="error">{error}</div>}
        <div className="row"><button type="button" onClick={onClose}>Cancel</button><span className="grow" /><button className="primary" disabled={!loginId}>Save</button></div>
      </form>
    </div>
  );
}

function BeatPlanDialog({ rep, areas, onClose, onDone }: { rep: RepRow; areas: Area[]; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<Set<string>>(() => new Set(rep.beats.map((b) => `${b.weekday}:${b.areaId}`)));
  const [error, setError] = useState('');
  const beats = areas.filter((a) => a.type === 'SALES_BEAT' || a.type === 'AREA' || a.type === 'MARKET');
  const toggle = (k: string) => setPlan((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const save = async () => {
    try {
      await api(`/rep-admin/beats/${rep.id}`, { method: 'PUT', json: { beats: [...plan].map((k) => ({ weekday: Number(k.split(':')[0]), areaId: Number(k.split(':')[1]) })) } });
      onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={`Beat plan for ${rep.name}`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal modal-wide">
        <h3>Beat plan for {rep.name}</h3>
        <p className="muted small">Tick the beats worked on each day. Customers are put on a beat by their area (customer master).</p>
        <div className="report-scroll">
          <table className="grid">
            <thead><tr><th>Beat</th>{[1, 2, 3, 4, 5, 6, 7].map((d) => <th key={d} className="center">{DAYS[d]}</th>)}</tr></thead>
            <tbody>
              {beats.map((a) => (
                <tr key={a.id}>
                  <td>{a.name} <span className="muted small">{a.type === 'SALES_BEAT' ? 'beat' : a.type.toLowerCase()}</span></td>
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => <td key={d} className="center"><input type="checkbox" aria-label={`${a.name} on ${DAYS[d]}`} checked={plan.has(`${d}:${a.id}`)} onChange={() => toggle(`${d}:${a.id}`)} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row"><button type="button" onClick={onClose}>Cancel</button><span className="grow" /><button className="primary" onClick={save}>Save plan</button></div>
      </div>
    </div>
  );
}

// ───────────── activity ─────────────

interface Visit { at: string; customer: string; code: string; area: string | null; outcome: string; reason: string | null; remarks: string | null; order: { docNo: string; amount: string; status: string } | null; lat: number | null; lng: number | null; distanceM: number | null; accuracyM: number | null }
interface RepDayRow {
  repId: number; code: string; name: string; beats: string[]; dayStart: string | null; dayEnd: string | null; calls: number; productive: number; orders: number; ordersValue: number; collected: number; km: number;
  route: { at: string; lat: number; lng: number; label: string }[]; visits: Visit[]; notCalled: { code: string; name: string; area: string | null }[];
}
interface Collection { id: number; at: string; docDate: string; mode: string; amount: number; chequeNo: string | null; chequeDate: string | null; bankName: string | null; reference: string | null; remarks: string | null; status: string; rejectReason: string | null; receiptNo: string | null; rep: { name: string }; party: { code: string; name: string } }
interface Perf { from: string; to: string; rows: { repId: number; code: string; name: string; days: number; calls: number; productive: number; productivePct: number; noOrder: number; orders: number; ordersValue: number; bills: number; billed: number; target: number; achievementPct: number | null; collected: number; collectionsWaiting: number; km: number }[]; reasons: { reason: string; count: number }[] }

export function RepActivityPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as 'day' | 'collections' | 'performance') || 'day';
  const setTab = (t: string) => setParams(t === 'day' ? {} : { tab: t });
  return (
    <div className="page">
      <div className="form-head">
        <h2>Rep activity &amp; collections</h2>
        <div className="seg" role="tablist">
          {([['day', 'Day'], ['collections', 'Collections'], ['performance', 'Performance']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>
      {tab === 'day' && <DayTab />}
      {tab === 'collections' && <CollectionsTab />}
      {tab === 'performance' && <PerformanceTab />}
    </div>
  );
}

function DayTab() {
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<{ date: string; weekday: string; reps: RepDayRow[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); api<typeof data>(`/rep-admin/activity?date=${date}`).then(setData).catch((e) => setError(e.message)); }, [date]);
  return (
    <>
      <div className="row"><label className="row small">Day <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>{data && <span className="muted">{data.weekday}</span>}</div>
      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="muted">Loading…</div>}
      {data?.reps.map((r) => <RepDayCard key={r.repId} r={r} />)}
      {data && !data.reps.length && <div className="empty">No active reps.</div>}
    </>
  );
}

function RepDayCard({ r }: { r: RepDayRow }) {
  const [open, setOpen] = useState(r.visits.length > 0);
  return (
    <section className="rep-day">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h3 style={{ margin: 0 }}>{r.name}</h3>
        <span className="muted small">{r.beats.length ? `Beat: ${r.beats.join(', ')}` : 'No beat planned'} · {r.dayStart ? `day ${time(r.dayStart)}–${r.dayEnd ? time(r.dayEnd) : 'not ended'}` : 'day not started'}</span>
        <span className="grow" />
        <button className="link" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} calls</button>
      </div>
      <div className="rep-kpis">
        <div><span>Calls</span><strong>{r.calls}</strong></div>
        <div><span>With order</span><strong>{r.productive}{r.calls ? <small> ({Math.round((r.productive / r.calls) * 100)}%)</small> : null}</strong></div>
        <div><span>Orders</span><strong>{money(r.ordersValue)}</strong></div>
        <div><span>Collected</span><strong>{money(r.collected)}</strong></div>
        <div><span>Travelled</span><strong>{r.km} km</strong></div>
        <div><span>Not called</span><strong className={r.notCalled.length ? 'warn-text' : ''}>{r.notCalled.length}</strong></div>
      </div>
      {open && (
        <div className="rep-day-body">
          {r.route.length > 1 && <RouteSketch points={r.route} />}
          <div className="grow">
            {r.visits.length > 0 && (
              <table className="grid">
                <thead><tr><th>Time</th><th>Customer</th><th>Outcome</th><th>Where</th></tr></thead>
                <tbody>
                  {r.visits.map((v, i) => (
                    <tr key={i}>
                      <td>{time(v.at)}</td>
                      <td>{v.customer} <span className="muted small">{v.area}</span></td>
                      <td>{OUTCOME[v.outcome]}{v.order ? ` ${v.order.docNo} · ${money(Number(v.order.amount))}${v.order.status === 'CANCELLED' ? ' (cancelled)' : ''}` : ''}{v.reason ? `: ${v.reason}` : ''}{v.remarks ? <div className="muted small">{v.remarks}</div> : null}</td>
                      <td className="small">
                        {v.lat == null ? <span className="warn-text">no GPS</span> : (
                          <a href={`https://www.openstreetmap.org/?mlat=${v.lat}&mlon=${v.lng}#map=17/${v.lat}/${v.lng}`} target="_blank" rel="noreferrer">
                            {v.distanceM == null ? 'map' : v.distanceM <= 300 ? 'at the shop' : `${(v.distanceM / 1000).toFixed(1)} km from the shop`}
                          </a>
                        )}
                        {v.distanceM != null && v.distanceM > 300 && <span className="bad-text"> !</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!r.visits.length && <div className="muted">No calls.</div>}
            {r.notCalled.length > 0 && <p className="small"><strong>On the beat, not called:</strong> {r.notCalled.map((n) => n.name).join(', ')}</p>}
          </div>
        </div>
      )}
    </section>
  );
}

/** The day's route as a sketch: positions in order (north up), start and end marked. Not to scale with a map. */
function RouteSketch({ points }: { points: { at: string; lat: number; lng: number; label: string }[] }) {
  const W = 260;
  const H = 200;
  const pad = 16;
  const { xs, ys } = useMemo(() => {
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const k = Math.cos((((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI) / 180);
    const spanX = Math.max(1e-5, (Math.max(...lngs) - Math.min(...lngs)) * k);
    const spanY = Math.max(1e-5, Math.max(...lats) - Math.min(...lats));
    const s = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
    return {
      xs: points.map((p) => pad + (p.lng - Math.min(...lngs)) * k * s),
      ys: points.map((p) => H - pad - (p.lat - Math.min(...lats)) * s),
    };
  }, [points]);
  return (
    <figure className="rep-route">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Route with ${points.length} positions`}>
        <polyline points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')} fill="none" stroke="var(--muted)" strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (
          <g key={i}>
            <title>{`${time(p.at)} ${p.label}`}</title>
            <circle cx={xs[i]} cy={ys[i]} r={i === 0 || i === points.length - 1 ? 6 : 4.5} fill={i === 0 ? 'var(--ok)' : i === points.length - 1 ? 'var(--ink)' : 'var(--accent)'} stroke="var(--panel)" strokeWidth={2} />
          </g>
        ))}
      </svg>
      <figcaption className="muted small">Route in order (north up): green start, dark end. Hover a dot for the time.</figcaption>
    </figure>
  );
}

function CollectionsTab() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('reports.repActivity')?.canEdit;
  const [all, setAll] = useState(false);
  const [rows, setRows] = useState<Collection[] | null>(null);
  const [accounts, setAccounts] = useState<{ id: number; name: string; type: string }[]>([]);
  const [bank, setBank] = useState<Record<number, number>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => { api<Collection[]>(`/rep-admin/collections${all ? '?show=all' : ''}`).then(setRows).catch((e) => setError(e.message)); }, [all]);
  useEffect(load, [load]);
  useEffect(() => { api<{ id: number; name: string; type: string }[]>('/vouchers/accounts').then(setAccounts).catch(() => setAccounts([])); }, []);
  const banks = accounts.filter((a) => a.type === 'BANK');
  const approve = async (c: Collection) => {
    setError(''); setNotice('');
    try {
      const r = await api<{ receiptNo: string }>(`/rep-admin/collections/${c.id}/approve`, { method: 'POST', json: { accountId: c.mode === 'CASH' ? undefined : bank[c.id] ?? banks[0]?.id } });
      setNotice(`${money(c.amount)} from ${c.party.name} is receipt ${r.receiptNo}.`);
      load();
    } catch (e) { setError((e as Error).message); }
  };
  const reject = async (c: Collection) => {
    const reason = window.prompt(`Reject ${money(c.amount)} from ${c.party.name} (collected by ${c.rep.name})? The rep sees the reason.`);
    if (!reason?.trim()) return;
    try { await api(`/rep-admin/collections/${c.id}/reject`, { method: 'POST', json: { reason } }); load(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <div className="row"><p className="muted grow">Approve when the money is handed over: it becomes a receipt settling the customer's oldest bills first.</p><label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show approved and rejected</label></div>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      {rows && !rows.length && <div className="empty">{all ? 'No collections yet.' : 'Nothing waiting for approval.'}</div>}
      {rows && rows.length > 0 && (
        <table className="grid">
          <thead><tr><th>When</th><th>Rep</th><th>Customer</th><th>Paid by</th><th className="right">Amount</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{when(c.at)}</td>
                <td>{c.rep.name}</td>
                <td>{c.party.name} <span className="muted small">{c.party.code}</span>{c.remarks ? <div className="muted small">{c.remarks}</div> : null}</td>
                <td>{c.mode === 'CASH' ? 'Cash' : c.mode === 'UPI' ? `UPI ${c.reference}` : `Cheque ${c.chequeNo} · ${dateFmt(c.chequeDate)}${c.bankName ? ` · ${c.bankName}` : ''}`}</td>
                <td className="right">{money(c.amount)}</td>
                <td>{c.status === 'PENDING' ? <span className="warn-text">Waiting</span> : c.status === 'APPROVED' ? <span className="ok-text">Receipt {c.receiptNo}</span> : <span className="bad-text">Rejected: {c.rejectReason}</span>}</td>
                <td className="nowrap">
                  {canEdit && c.status === 'PENDING' && (
                    <>
                      {c.mode !== 'CASH' && banks.length > 1 && (
                        <select aria-label="Bank account" value={bank[c.id] ?? banks[0]?.id} onChange={(e) => setBank({ ...bank, [c.id]: Number(e.target.value) })}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                      )}
                      <button className="primary" onClick={() => approve(c)}>Approve</button>
                      <button className="link danger" onClick={() => reject(c)}>Reject…</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function PerformanceTab() {
  const [from, setFrom] = useState(todayIso().slice(0, 8) + '01');
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState<Perf | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); setError(''); api<Perf>(`/rep-admin/performance?from=${from}&to=${to}`).then(setData).catch((e) => setError(e.message)); }, [from, to]);
  return (
    <>
      <div className="row">
        <label className="row small">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="row small">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <div className="error">{error}</div>}
      {data && (
        <>
          <table className="grid">
            <thead><tr><th>Rep</th><th className="right">Days</th><th className="right">Calls</th><th className="right">With order</th><th className="right">No order</th><th className="right">Orders</th><th className="right">Billed (before GST)</th><th className="right">Target</th><th className="right">Achieved</th><th className="right">Collected</th><th className="right">Waiting</th><th className="right">Km</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.repId}>
                  <td>{r.name} <span className="muted small">{r.code}</span></td>
                  <td className="right">{r.days}</td><td className="right">{r.calls}</td><td className="right">{r.productive} <span className="muted small">{r.productivePct}%</span></td><td className="right">{r.noOrder}</td>
                  <td className="right">{r.orders} · {money(r.ordersValue)}</td><td className="right">{money(r.billed)} <span className="muted small">{r.bills} bills</span></td>
                  <td className="right">{r.target ? money(r.target) : '—'}</td>
                  <td className={`right${r.achievementPct != null && r.achievementPct < 50 ? ' bad-text' : ''}`}>{r.achievementPct != null ? `${r.achievementPct}%` : '—'}</td>
                  <td className="right">{money(r.collected)}</td><td className={`right${r.collectionsWaiting ? ' warn-text' : ''}`}>{r.collectionsWaiting ? money(r.collectionsWaiting) : ''}</td><td className="right">{r.km}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Target is the monthly target (Master → Sales rep) times the months in the period. Billed counts bills with the rep on them.</p>
          {data.reasons.length > 0 && (
            <>
              <h3>Why there was no order</h3>
              <table className="grid" style={{ maxWidth: 480 }}>
                <tbody>{data.reasons.map((x) => <tr key={x.reason}><td>{x.reason}</td><td className="right">{x.count}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </>
      )}
    </>
  );
}
