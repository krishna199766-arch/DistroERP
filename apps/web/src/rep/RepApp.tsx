import { createContext, FormEvent, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { dateFmt, money, qtyFmt, todayIso } from '../format';
import {
  ActionKind, DoneAction, newId, OfflineError, OUTCOME, position, RepAction, repApi, RepCustomer, RepMe, repToken, setRepSignedOut, store, Today,
} from './repApi';

/**
 * Sales rep app (module 33), at /rep — made for a phone. Today's beat and customers, orders at each customer's own
 * prices and offers, a reason when there is no order, collections, and the day's start and end, each with the GPS
 * position. Without network everything still works: actions wait on the phone and are sent when the network is back.
 */

interface RepCtx {
  me: RepMe;
  today: Today | null;
  outbox: RepAction[];
  done: DoneAction[];
  online: boolean;
  syncing: boolean;
  refresh: () => Promise<void>;
  flush: () => Promise<void>;
  act: (kind: ActionKind, data: Partial<RepAction>, label: string) => Promise<RepAction>;
  retry: (clientId: string) => void;
  discard: (clientId: string) => void;
  signOut: () => void;
}
const Ctx = createContext<RepCtx>(null as unknown as RepCtx);
const useRep = () => useContext(Ctx);
const CALL_KINDS = ['ORDER', 'NO_ORDER', 'COLLECTION'];
const time = (s: string | null | undefined) => (s ? new Date(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');

/** Marks the calls and day start that are still waiting on the phone, so the lists show them at once. */
function withPending(t: Today | null, outbox: RepAction[]): Today | null {
  if (!t) return t;
  const customers = t.customers.map((c) => {
    const mine = outbox.filter((a) => a.partyId === c.id && CALL_KINDS.includes(a.kind) && a.date === t.date).map((a) => a.kind);
    return mine.length ? { ...c, calls: [...c.calls, ...mine] } : c;
  });
  const start = outbox.find((a) => a.kind === 'DAY_START' && a.date === t.date);
  const end = outbox.find((a) => a.kind === 'DAY_END' && a.date === t.date);
  const day = t.day ?? (start ? { startAt: start.at, endAt: null } : null);
  return { ...t, customers, day: day && end ? { ...day, endAt: end.at } : day };
}

export default function RepApp() {
  const [me, setMe] = useState<RepMe | null>(null);
  const [loading, setLoading] = useState(true);
  const signOut = useCallback(() => {
    repToken.clear();
    setMe(null);
  }, []);
  const reload = useCallback(() => { repApi<RepMe>('/rep/me').then(setMe).catch(() => undefined); }, []);
  useEffect(() => {
    setRepSignedOut(() => setMe(null));
    if (!repToken.get()) return setLoading(false);
    repApi<RepMe>('/rep/me')
      .then(setMe)
      // Offline at start: carry on with the sign-in kept on the phone.
      .catch((e) => {
        const cached = localStorage.getItem('distro.rep.me');
        if (e instanceof OfflineError && cached) setMe(JSON.parse(cached));
        else signOut();
      })
      .finally(() => setLoading(false));
  }, [signOut]);
  useEffect(() => { if (me) localStorage.setItem('distro.rep.me', JSON.stringify(me)); }, [me]);

  if (loading) return <div className="center muted">Loading…</div>;
  if (!me) return <RepLogin onIn={setMe} />;
  if (me.account.mustChangePassword) return <div className="rep"><main className="rep-main"><ChangePassword first onDone={reload} /></main></div>;
  return <RepSession me={me} signOut={signOut} />;
}

function RepSession({ me, signOut }: { me: RepMe; signOut: () => void }) {
  const [raw, setRaw] = useState<Today | null>(() => store.today());
  const [outbox, setOutboxState] = useState<RepAction[]>(() => store.outbox());
  const [done, setDoneState] = useState<DoneAction[]>(() => store.done());
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const busy = useRef(false);
  const setOutbox = (a: RepAction[]) => { store.setOutbox(a); setOutboxState(a); };
  const addDone = (a: DoneAction[]) => { const all = [...a, ...store.done()]; store.setDone(all); setDoneState(store.done()); };

  const refresh = useCallback(async () => {
    try {
      const t = await repApi<Today>(`/rep/today?date=${todayIso()}`);
      store.setToday(t);
      setRaw(t);
      setOnline(true);
    } catch (e) {
      if (e instanceof OfflineError) setOnline(false);
      else throw e;
    }
  }, []);

  const flush = useCallback(async () => {
    if (busy.current) return;
    const queue = store.outbox();
    if (!queue.length) return;
    busy.current = true;
    setSyncing(true);
    try {
      const { results } = await repApi<{ results: { clientId: string; ok: boolean; docNo?: string; message?: string; warnings?: string[] }[] }>('/rep/sync', { method: 'POST', json: { actions: queue } });
      setOnline(true);
      const answered = new Set(results.map((r) => r.clientId));
      const now = new Date().toISOString();
      addDone(results.map((r) => ({ ...r, label: queue.find((q) => q.clientId === r.clientId)?.label ?? '', at: now, failed: !r.ok })));
      // Refused ones leave the queue (sending them again would be refused again); the rep can try them again.
      const failed = results.filter((r) => !r.ok).map((r) => r.clientId);
      localStorage.setItem('distro.rep.failed', JSON.stringify([...JSON.parse(localStorage.getItem('distro.rep.failed') ?? '[]'), ...queue.filter((q) => failed.includes(q.clientId))].slice(-30)));
      setOutbox(store.outbox().filter((q) => !answered.has(q.clientId)));
      await refresh();
    } catch (e) {
      if (e instanceof OfflineError) setOnline(false);
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, [refresh]);

  useEffect(() => {
    refresh().then(flush).catch(() => undefined);
    const t = setInterval(() => { flush(); }, 60_000);
    const on = () => { refresh().then(flush).catch(() => undefined); };
    window.addEventListener('online', on);
    return () => { clearInterval(t); window.removeEventListener('online', on); };
  }, [refresh, flush]);

  const act = async (kind: ActionKind, data: Partial<RepAction>, label: string) => {
    const pos = await position();
    if (!pos && raw?.gpsRequired) throw new Error('Your location is needed: switch on GPS (location) and allow it for this page, then try again.');
    const a: RepAction = {
      ...data, clientId: newId(), kind, label, date: raw?.date === todayIso() ? raw.date : todayIso(), at: new Date().toISOString(),
      lat: pos?.lat ?? null, lng: pos?.lng ?? null, accuracy: pos?.accuracy ?? null,
    };
    setOutbox([...store.outbox(), a]);
    flush();
    return a;
  };
  const failedList = (): RepAction[] => JSON.parse(localStorage.getItem('distro.rep.failed') ?? '[]');
  const retry = (clientId: string) => {
    const a = failedList().find((x) => x.clientId === clientId);
    if (!a) return;
    localStorage.setItem('distro.rep.failed', JSON.stringify(failedList().filter((x) => x.clientId !== clientId)));
    store.setDone(store.done().filter((d) => d.clientId !== clientId));
    setDoneState(store.done());
    // A fresh id: the refused one was never taken, so this cannot double an order.
    setOutbox([...store.outbox(), { ...a, clientId: newId() }]);
    flush();
  };
  const discard = (clientId: string) => {
    localStorage.setItem('distro.rep.failed', JSON.stringify(failedList().filter((x) => x.clientId !== clientId)));
    store.setDone(store.done().filter((d) => d.clientId !== clientId));
    setDoneState(store.done());
  };
  const out = () => {
    if (store.outbox().length && !window.confirm(`${store.outbox().length} action(s) are still waiting to be sent and will be lost. Sign out anyway?`)) return;
    store.clearAll();
    localStorage.removeItem('distro.rep.me');
    signOut();
  };
  const today = useMemo(() => withPending(raw, outbox), [raw, outbox]);
  const waiting = outbox.length;

  return (
    <Ctx.Provider value={{ me, today, outbox, done, online, syncing, refresh, flush, act, retry, discard, signOut: out }}>
      <div className="rep">
        <header className="rep-bar">
          <div className="rep-who"><strong>{me.rep.name}</strong><span>{me.company.name}</span></div>
          <button className={`rep-sync ${!online ? 'off' : waiting ? 'wait' : 'ok'}`} onClick={() => { refresh().then(flush).catch(() => undefined); }} title="Send now and refresh">
            {syncing ? 'Sending…' : !online ? `Offline${waiting ? ` · ${waiting} waiting` : ''}` : waiting ? `${waiting} waiting` : 'All sent'}
          </button>
        </header>
        <main className="rep-main">
          {!today && <div className="rep-card muted">{online ? 'Loading your day…' : 'No network, and nothing kept on this phone yet. Connect once to load your day.'}</div>}
          {today && (
            <Routes>
              <Route index element={<TodayPage />} />
              <Route path="c/:id" element={<CustomerPage />} />
              <Route path="c/:id/order" element={<OrderPage />} />
              <Route path="c/:id/no-order" element={<NoOrderPage />} />
              <Route path="c/:id/collect" element={<CollectPage />} />
              <Route path="work" element={<WorkPage />} />
              <Route path="me" element={<MePage />} />
              <Route path="*" element={<Navigate to="/rep" replace />} />
            </Routes>
          )}
        </main>
        <nav className="rep-tabs">
          <NavLink to="/rep" end>Today</NavLink>
          <NavLink to="/rep/work">My work{done.some((d) => d.failed) ? ' !' : ''}</NavLink>
          <NavLink to="/rep/me">Me</NavLink>
        </nav>
      </div>
    </Ctx.Provider>
  );
}

// ───────────── sign in ─────────────

function RepLogin({ onIn }: { onIn: (m: RepMe) => void }) {
  const [companies, setCompanies] = useState<{ id: number; name: string; city: string | null }[]>([]);
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ id: number; name: string; city: string | null }[]>('/auth/companies')
      .then((rows) => { setCompanies(rows); if (rows[0]) setCompanyId(rows[0].id); })
      .catch((e) => setError(`Can't reach the server: ${e.message}`));
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await repApi<RepMe & { token: string }>('/rep/login', { method: 'POST', json: { companyId, loginId, password } });
      repToken.set(res.token);
      store.clearAll();
      onIn(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rep rep-center">
      <form className="rep-card rep-login" onSubmit={submit}>
        <h1>Rep app</h1>
        <p className="muted small">Sign in with the login id and password the office gave you.</p>
        {companies.length > 1 && (
          <label className="field"><span className="lbl">Company</span>
            <select value={companyId ?? ''} onChange={(e) => setCompanyId(Number(e.target.value))}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </label>
        )}
        <label className="field"><span className="lbl">Login id</span><input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" inputMode="tel" autoFocus /></label>
        <label className="field"><span className="lbl">Password</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="primary rep-big" disabled={busy || !loginId || !password || !companyId}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}

function ChangePassword({ first, onDone }: { first?: boolean; onDone: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (newPassword !== again) return setError('The two new passwords are not the same.');
    try {
      await repApi('/rep/change-password', { method: 'POST', json: { oldPassword, newPassword } });
      setOk(true);
      onDone();
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <form className="rep-card rep-login" onSubmit={submit}>
      <h2>{first ? 'Choose your own password' : 'Change password'}</h2>
      {first && <p className="muted small">The office gave you a temporary password. Choose one only you know (at least 8 characters).</p>}
      <label className="field"><span className="lbl">{first ? 'Temporary password' : 'Current password'}</span><input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" /></label>
      <label className="field"><span className="lbl">New password</span><input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" /></label>
      <label className="field"><span className="lbl">New password again</span><input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></label>
      {error && <div className="error" role="alert">{error}</div>}
      {ok && !first && <div className="notice">Password changed.</div>}
      <button className="primary rep-big" disabled={!oldPassword || newPassword.length < 8 || !again}>Save password</button>
    </form>
  );
}

// ───────────── today ─────────────

function TodayPage() {
  const { today, act, online } = useRep();
  const t = today!;
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [error, setError] = useState('');
  const list = t.customers.filter((c) => (all || c.onBeatToday) && (!q || `${c.name} ${c.code} ${c.area ?? ''} ${c.city ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const onBeat = t.customers.filter((c) => c.onBeatToday);
  const called = onBeat.filter((c) => c.calls.length).length;
  const stale = t.date !== todayIso();
  const day = async (kind: 'DAY_START' | 'DAY_END') => {
    setError('');
    if (kind === 'DAY_END' && !window.confirm(`End the day? ${onBeat.length - called} customer(s) on today's beat not called yet.`)) return;
    try { await act(kind, {}, kind === 'DAY_START' ? 'Day started' : 'Day ended'); } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      {stale && <div className="warn">This is {t.weekday}'s list ({dateFmt(t.date)}), kept from the last connection. Connect to load today.</div>}
      {!online && !stale && <div className="rep-offline">Offline — you can keep working; everything is sent when the network is back. Data from {time(t.fetchedAt)}.</div>}
      <section className="rep-card">
        <div className="rep-row">
          <div>
            <div className="rep-title">{t.weekday}, {dateFmt(t.date)}</div>
            <div className="muted small">{t.beats.length ? `Beat: ${t.beats.join(', ')}` : t.plan.length ? 'No beat planned for today' : 'All your customers'} · {called} of {onBeat.length} called</div>
          </div>
          {!t.day && <button className="primary" onClick={() => day('DAY_START')}>Start day</button>}
          {t.day && !t.day.endAt && <span className="rep-chip ok">Started {time(t.day.startAt)}</span>}
          {t.day?.endAt && <span className="rep-chip">Ended {time(t.day.endAt)}</span>}
        </div>
        {error && <div className="error">{error}</div>}
      </section>
      <TargetCard />
      <div className="rep-search">
        <input type="search" placeholder="Search customer" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All my customers</label>
      </div>
      <div className="rep-list">
        {list.map((c) => <CustomerRow key={c.id} c={c} />)}
        {!list.length && <div className="rep-card muted">{q ? 'No customer matches.' : 'No customers on today\'s beat. Tick "All my customers".'}</div>}
      </div>
      {t.day && !t.day.endAt && <button className="rep-big rep-end" onClick={() => day('DAY_END')}>End day</button>}
    </>
  );
}

function TargetCard() {
  const t = useRep().today!.targets;
  const pct = t.achievementPct ?? 0;
  const behind = t.expectedByToday != null && t.billed < t.expectedByToday;
  return (
    <section className="rep-card">
      <div className="rep-row"><strong>{t.month}</strong><span className="muted small">Calls today {t.callsToday} · with order {t.productiveToday}</span></div>
      {t.target > 0 ? (
        <>
          <div className="rep-meter" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Target achieved">
            <span style={{ width: `${Math.min(100, pct)}%` }} />
            {t.expectedByToday != null && <i style={{ left: `${Math.min(100, (t.expectedByToday / t.target) * 100)}%` }} title="Where you should be by today" />}
          </div>
          <div className="rep-row small">
            <span>Billed <strong>{money(t.billed)}</strong> of {money(t.target)} ({pct}%)</span>
            <span className={behind ? 'warn-text' : 'ok-text'}>{behind ? `${money(t.expectedByToday! - t.billed)} behind plan` : 'On plan'}</span>
          </div>
        </>
      ) : <div className="muted small">No monthly target set.</div>}
      <div className="rep-row small muted"><span>Orders {t.orders} · {money(t.ordersValue)}</span><span>Collected {money(t.collected)}</span></div>
    </section>
  );
}

function CustomerRow({ c }: { c: RepCustomer }) {
  return (
    <Link to={`/rep/c/${c.id}`} className={`rep-cust${c.calls.length ? ' done' : ''}`}>
      <div>
        <div className="rep-cust-name">{c.name}</div>
        <div className="muted small">{[c.area, c.city].filter(Boolean).join(' · ')}{c.lastOrder ? ` · last order ${dateFmt(c.lastOrder)}` : ''}</div>
        {c.calls.length > 0 && <div className="rep-chips">{[...new Set(c.calls)].map((k) => <span key={k} className={`rep-chip k-${k}`}>{OUTCOME[k]}</span>)}</div>}
      </div>
      <div className="rep-cust-due">
        {c.outstanding > 0.004 && <div>{money(c.outstanding)}</div>}
        {c.overdue > 0.004 && <div className="bad-text small">{money(c.overdue)} overdue</div>}
      </div>
    </Link>
  );
}

// ───────────── one customer ─────────────

function useCustomer() {
  const { id } = useParams();
  const c = useRep().today!.customers.find((x) => x.id === Number(id));
  return c;
}

function CustomerPage() {
  const c = useCustomer();
  const { online } = useRep();
  const [more, setMore] = useState<{ orders: { id: number; docNo: string; docDate: string; amount: number; status: string; source: string }[]; visits: { at: string; outcome: string; reason: string | null; rep: string }[]; pendingCollections: { at: string; mode: string; amount: number }[] } | null>(null);
  useEffect(() => { if (c && online) repApi<typeof more>(`/rep/customers/${c.id}`).then(setMore).catch(() => setMore(null)); }, [c, online]);
  if (!c) return <Navigate to="/rep" replace />;
  return (
    <>
      <Link to="/rep" className="rep-back">‹ Today</Link>
      <section className="rep-card">
        <div className="rep-title">{c.name}</div>
        <div className="muted small">{c.code}{c.area ? ` · ${c.area}` : ''}</div>
        {c.address && <div className="small">{c.address}{c.city ? `, ${c.city}` : ''}</div>}
        <div className="rep-links">
          {c.mobile && <a href={`tel:${c.mobile}`}>Call {c.mobile}</a>}
          {c.lat != null && <a href={`https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=18/${c.lat}/${c.lng}`} target="_blank" rel="noreferrer">Map</a>}
        </div>
        <div className="rep-stats">
          <div><span className="muted small">Outstanding</span><strong>{money(c.outstanding)}</strong></div>
          <div><span className="muted small">Overdue</span><strong className={c.overdue > 0 ? 'bad-text' : ''}>{money(c.overdue)}</strong></div>
          <div><span className="muted small">Credit limit</span><strong>{c.creditLimit ? money(c.creditLimit) : '—'}</strong></div>
        </div>
        {!c.allowBilling && <div className="warn">Billing is on hold for this customer: an order will not be taken.</div>}
        {c.calls.length > 0 && <div className="rep-chips">Today: {[...new Set(c.calls)].map((k) => <span key={k} className={`rep-chip k-${k}`}>{OUTCOME[k]}</span>)}</div>}
      </section>
      <div className="rep-actions">
        <Link className="primary rep-big" to={`/rep/c/${c.id}/order`}>Take order</Link>
        <Link className="rep-big" to={`/rep/c/${c.id}/no-order`}>No order</Link>
        <Link className="rep-big" to={`/rep/c/${c.id}/collect`}>Collect payment</Link>
      </div>
      {c.bills.length > 0 && (
        <section className="rep-card">
          <h3>Unpaid bills</h3>
          <table className="shop-table"><tbody>
            {c.bills.map((b) => <tr key={b.billNo}><td>{b.billNo}<div className="muted small">{dateFmt(b.billDate)}</div></td><td className="num">{money(b.balance)}{b.daysOverdue > 0 && <div className="bad-text small">{b.daysOverdue} days overdue</div>}</td></tr>)}
          </tbody></table>
        </section>
      )}
      {more && (more.orders.length > 0 || more.visits.length > 0) && (
        <section className="rep-card">
          <h3>Recent</h3>
          {more.pendingCollections.map((p, i) => <div key={i} className="small warn-text">Collection {money(p.amount)} ({p.mode.toLowerCase()}) on {dateFmt(p.at)}: waiting for the office</div>)}
          <table className="shop-table"><tbody>
            {more.orders.map((o) => <tr key={o.id}><td>{o.docNo}<div className="muted small">{dateFmt(o.docDate)}{o.source === 'REP' ? ' · rep' : o.source === 'PORTAL' ? ' · web' : ''}</div></td><td className="num">{money(o.amount)}<div className="muted small">{o.status === 'CANCELLED' ? 'cancelled' : ''}</div></td></tr>)}
            {more.visits.filter((v) => v.outcome === 'NO_ORDER').slice(0, 3).map((v, i) => <tr key={`v${i}`}><td colSpan={2} className="small muted">{dateFmt(v.at)} no order: {v.reason} ({v.rep})</td></tr>)}
          </tbody></table>
        </section>
      )}
    </>
  );
}

interface Quote { lines: { productId: number; name: string; qty: number; freeQty: number; rate: number; discPct: number; amount: number; gst: number; offer: string | null }[]; value: number; gst: number; total: number; errors: string[]; warnings: string[] }

function OrderPage() {
  const c = useCustomer();
  const { today, act, online } = useRep();
  const nav = useNavigate();
  const key = `distro.rep.cart.${c?.id}`;
  const [cart, setCart] = useState<Record<number, number>>(() => JSON.parse(sessionStorage.getItem(key) ?? '{}'));
  const [q, setQ] = useState('');
  const [review, setReview] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => sessionStorage.setItem(key, JSON.stringify(cart)), [cart, key]);
  const own = useMemo(() => new Map((today!.prices[String(c?.id)] ?? []).map((p) => [p.productId, p])), [today, c]);
  const items = today!.products.map((p) => ({ ...p, rate: own.get(p.id)?.rate ?? p.rate, offers: own.get(p.id)?.offers ?? [] }));
  const picked = items.filter((p) => cart[p.id] > 0);
  const est = picked.reduce((a, p) => a + cart[p.id] * p.rate * (1 + p.gstPct / 100), 0);
  const lines = picked.map((p) => ({ productId: p.id, qty: cart[p.id] }));
  useEffect(() => {
    if (!review || !online || !c) return;
    setQuote(null);
    repApi<Quote>('/rep/price', { method: 'POST', json: { partyId: c.id, lines } }).then(setQuote).catch(() => setQuote(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review, online]);
  if (!c) return <Navigate to="/rep" replace />;
  const setQty = (id: number, n: number) => setCart((x) => { const y = { ...x }; if (n > 0) y[id] = n; else delete y[id]; return y; });
  const place = async () => {
    setError('');
    setBusy(true);
    try {
      await act('ORDER', { partyId: c.id, lines, remarks }, `Order · ${c.name} · ${picked.length} item${picked.length === 1 ? '' : 's'} · about ${money(quote?.total ?? est)}`);
      sessionStorage.removeItem(key);
      nav(`/rep/c/${c.id}`, { replace: true });
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  if (review) {
    return (
      <>
        <button className="link rep-back" onClick={() => setReview(false)}>‹ Change items</button>
        <section className="rep-card">
          <div className="rep-title">Order for {c.name}</div>
          {quote ? (
            <>
              <table className="shop-table">
                <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Amount</th></tr></thead>
                <tbody>{quote.lines.map((l) => <tr key={l.productId}><td>{l.name}<div className="muted small">@ {money(l.rate)}{l.discPct ? ` less ${l.discPct}%` : ''}{l.offer ? ` · ${l.offer}` : ''}</div></td><td className="num">{qtyFmt(l.qty)}{l.freeQty > 0 && <div className="ok-text small">+{qtyFmt(l.freeQty)} free</div>}</td><td className="num">{money(l.amount)}</td></tr>)}</tbody>
              </table>
              <div className="rep-row"><span>Value {money(quote.value)} + GST {money(quote.gst)}</span><strong>{money(quote.total)}</strong></div>
              {quote.warnings.map((w, i) => <div key={i} className="warn">{w}</div>)}
              {quote.errors.map((w, i) => <div key={i} className="error">{w}</div>)}
            </>
          ) : (
            <>
              <table className="shop-table"><tbody>{picked.map((p) => <tr key={p.id}><td>{p.name}</td><td className="num">{qtyFmt(cart[p.id])}</td><td className="num">{money(cart[p.id] * p.rate)}</td></tr>)}</tbody></table>
              <div className="rep-row"><span className="muted small">{online ? 'Working out prices…' : 'Offline: estimate with GST. Free goods and the exact price are worked out when the order is sent.'}</span><strong>{money(est)}</strong></div>
            </>
          )}
          <label className="field"><span className="lbl">Note for the office (optional)</span><input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. deliver before 10 am" /></label>
          {error && <div className="error">{error}</div>}
          <button className="primary rep-big" disabled={busy || !lines.length || !!quote?.errors.length} onClick={place}>{busy ? 'Saving…' : online ? 'Place order' : 'Save order (sent when online)'}</button>
        </section>
      </>
    );
  }
  const shown = items.filter((p) => !q || `${p.name} ${p.code} ${p.category ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Link to={`/rep/c/${c.id}`} className="rep-back">‹ {c.name}</Link>
      <div className="rep-search"><input type="search" placeholder="Search item" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="rep-list">
        {shown.map((p) => {
          const step = p.sellMultiples > 0 ? p.sellMultiples : 1;
          const n = cart[p.id] ?? 0;
          return (
            <div key={p.id} className={`rep-item${n ? ' picked' : ''}`}>
              <div>
                <div className="rep-cust-name">{p.name}</div>
                <div className="small">{money(p.rate)} <span className="muted">/ {p.uom} · MRP {money(p.mrp)} · stock {qtyFmt(p.stock)}</span></div>
                {p.offers.map((o) => <div key={o} className="shop-offer">{o}</div>)}
              </div>
              <div className="shop-qty">
                <button type="button" aria-label={`Less ${p.name}`} onClick={() => setQty(p.id, Math.max(0, n - step))} disabled={!n}>−</button>
                <input inputMode="decimal" aria-label={`Quantity of ${p.name}`} value={n || ''} onChange={(e) => setQty(p.id, Number(e.target.value) || 0)} />
                <button type="button" aria-label={`More ${p.name}`} onClick={() => setQty(p.id, n + step)}>+</button>
              </div>
            </div>
          );
        })}
      </div>
      {picked.length > 0 && <button className="shop-cartbar" onClick={() => setReview(true)}>{picked.length} item{picked.length === 1 ? '' : 's'} · about {money(est)} — Review</button>}
    </>
  );
}

function NoOrderPage() {
  const c = useCustomer();
  const { today, act } = useRep();
  const nav = useNavigate();
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  if (!c) return <Navigate to="/rep" replace />;
  const save = async () => {
    try { await act('NO_ORDER', { partyId: c.id, reason, remarks }, `No order · ${c.name} · ${reason}`); nav(`/rep/c/${c.id}`, { replace: true }); } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <Link to={`/rep/c/${c.id}`} className="rep-back">‹ {c.name}</Link>
      <section className="rep-card">
        <div className="rep-title">No order from {c.name}</div>
        <p className="muted small">Why?</p>
        <div className="rep-reasons">{today!.reasons.map((r) => <button key={r} type="button" className={reason === r ? 'on' : ''} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
        <label className="field"><span className="lbl">Note (optional)</span><input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. owner back on Friday" /></label>
        {error && <div className="error">{error}</div>}
        <button className="primary rep-big" disabled={!reason} onClick={save}>Save</button>
      </section>
    </>
  );
}

function CollectPage() {
  const c = useCustomer();
  const { act } = useRep();
  const nav = useNavigate();
  const [mode, setMode] = useState<'CASH' | 'CHEQUE' | 'UPI'>('CASH');
  const [amount, setAmount] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState(todayIso());
  const [bankName, setBank] = useState('');
  const [reference, setRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  if (!c) return <Navigate to="/rep" replace />;
  const amt = Number(amount);
  const ok = amt > 0 && (mode !== 'CHEQUE' || (chequeNo && chequeDate)) && (mode !== 'UPI' || reference);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (c.outstanding > 0 && amt > c.outstanding + 0.004 && !window.confirm(`${money(amt)} is more than the ${money(c.outstanding)} outstanding. The rest is kept as an advance. Save?`)) return;
    try {
      await act('COLLECTION', { partyId: c.id, mode, amount: amt, chequeNo, chequeDate, bankName, reference, remarks }, `Collected ${money(amt)} (${mode.toLowerCase()}) · ${c.name}`);
      nav(`/rep/c/${c.id}`, { replace: true });
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <>
      <Link to={`/rep/c/${c.id}`} className="rep-back">‹ {c.name}</Link>
      <form className="rep-card rep-form" onSubmit={save}>
        <div className="rep-title">Collect from {c.name}</div>
        <div className="muted small">Outstanding {money(c.outstanding)}{c.overdue > 0 ? ` · overdue ${money(c.overdue)}` : ''}. The office approves it into a receipt.</div>
        <div className="seg" role="radiogroup" aria-label="Paid by">
          {(['CASH', 'CHEQUE', 'UPI'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m === 'CASH' ? 'Cash' : m === 'CHEQUE' ? 'Cheque' : 'UPI'}</button>)}
        </div>
        <label className="field"><span className="lbl">Amount (Rs)</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></label>
        {c.overdue > 0 && !amount && <button type="button" className="link" onClick={() => setAmount(String(c.overdue))}>Overdue amount {money(c.overdue)}</button>}
        {mode === 'CHEQUE' && (
          <>
            <label className="field"><span className="lbl">Cheque number</span><input value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} inputMode="numeric" /></label>
            <label className="field"><span className="lbl">Cheque date</span><input type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} /></label>
            <label className="field"><span className="lbl">Bank</span><input value={bankName} onChange={(e) => setBank(e.target.value)} /></label>
          </>
        )}
        {mode === 'UPI' && <label className="field"><span className="lbl">UPI reference number</span><input value={reference} onChange={(e) => setRef(e.target.value)} /></label>}
        <label className="field"><span className="lbl">Note (optional)</span><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        {error && <div className="error">{error}</div>}
        <button className="primary rep-big" disabled={!ok}>Save collection</button>
      </form>
    </>
  );
}

// ───────────── my work ─────────────

function WorkPage() {
  const { outbox, done, online, retry, discard, flush } = useRep();
  const [day, setDay] = useState<{ calls: { at: string; customer: string; outcome: string; reason: string | null; order: { docNo?: string; amount: number; status?: string } | null; distanceM: number | null }[]; collections: { at: string; customer: string; mode: string; amount: number; status: string; rejectReason: string | null }[] } | null>(null);
  useEffect(() => { if (online) repApi<typeof day>(`/rep/my-day?date=${todayIso()}`).then(setDay).catch(() => setDay(null)); }, [online, outbox.length]);
  const failed = done.filter((d) => d.failed);
  return (
    <>
      {failed.length > 0 && (
        <section className="rep-card">
          <h3>Not taken by the office</h3>
          {failed.map((d) => (
            <div key={d.clientId} className="rep-done bad">
              <div>{d.label}<div className="error small">{d.message}</div></div>
              <div className="rep-row"><button onClick={() => retry(d.clientId)}>Try again</button><button className="link danger" onClick={() => discard(d.clientId)}>Drop</button></div>
            </div>
          ))}
        </section>
      )}
      <section className="rep-card">
        <div className="rep-row"><h3>Waiting to be sent</h3>{outbox.length > 0 && <button onClick={() => flush()}>Send now</button>}</div>
        {!outbox.length && <div className="muted small">Nothing waiting: the office has everything.</div>}
        {outbox.map((a) => <div key={a.clientId} className="rep-done"><span>{a.label}</span><span className="muted small">{time(a.at)}{a.lat == null ? ' · no GPS' : ''}</span></div>)}
      </section>
      <section className="rep-card">
        <h3>Today</h3>
        {!online && <div className="muted small">Offline: shown when the network is back.</div>}
        {day && !day.calls.length && !day.collections.length && <div className="muted small">No calls yet today.</div>}
        {day?.calls.map((v, i) => (
          <div key={i} className="rep-done">
            <span>{time(v.at)} · {v.customer}<div className="small muted">{OUTCOME[v.outcome]}{v.reason ? `: ${v.reason}` : ''}{v.order ? ` · ${v.order.docNo} ${money(v.order.amount)}${v.order.status === 'CANCELLED' ? ' (cancelled)' : ''}` : ''}{v.distanceM != null && v.distanceM > 300 ? ` · ${(v.distanceM / 1000).toFixed(1)} km from the shop` : ''}</div></span>
          </div>
        ))}
        {day?.collections.map((c, i) => (
          <div key={`c${i}`} className="rep-done">
            <span>{time(c.at)} · {c.customer}<div className="small muted">{money(c.amount)} {c.mode.toLowerCase()}</div></span>
            <span className={`small ${c.status === 'APPROVED' ? 'ok-text' : c.status === 'REJECTED' ? 'bad-text' : 'warn-text'}`}>{c.status === 'APPROVED' ? 'Approved' : c.status === 'REJECTED' ? `Rejected: ${c.rejectReason}` : 'With the office'}</span>
          </div>
        ))}
      </section>
      {done.filter((d) => !d.failed).length > 0 && (
        <section className="rep-card">
          <h3>Sent from this phone</h3>
          {done.filter((d) => !d.failed).slice(0, 15).map((d) => <div key={d.clientId} className="rep-done"><span>{d.label}{d.warnings?.map((w, i) => <div key={i} className="warn-text small">{w}</div>)}</span><span className="small ok-text">{d.docNo ?? 'Taken'}</span></div>)}
        </section>
      )}
    </>
  );
}

function MePage() {
  const { me, today, signOut } = useRep();
  const plan = today?.plan ?? [];
  const days = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return (
    <>
      <section className="rep-card">
        <div className="rep-title">{me.rep.name}</div>
        <div className="muted small">{me.rep.code} · signed in as {me.account.loginId} · {me.company.name}{me.company.phone ? ` · office ${me.company.phone}` : ''}</div>
        <h3>Beat plan</h3>
        {plan.length ? (
          <table className="shop-table"><tbody>{[1, 2, 3, 4, 5, 6, 7].filter((d) => plan.some((p) => p.weekday === d)).map((d) => <tr key={d}><td>{days[d]}</td><td>{plan.filter((p) => p.weekday === d).map((p) => p.area).join(', ')}</td></tr>)}</tbody></table>
        ) : <div className="muted small">No beat plan: all your customers show every day.</div>}
      </section>
      <ChangePassword onDone={() => undefined} />
      <button className="rep-big" onClick={signOut}>Sign out</button>
    </>
  );
}
