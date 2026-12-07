import { createContext, FormEvent, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { dateFmt, money, qtyFmt, todayIso } from '../format';
import PrintDocument, { PrintBundle } from '../print/PrintDocument';
import { CatalogueItem, Delivery, DELIVERY_STATUS, ORDER_STATUS, PricedCart, setShopSignedOut, shopApi, ShopMe, shopToken } from './shopApi';

/**
 * Customer web ordering (module 34), at /shop. A customer signs in with the login id and password the distributor
 * gave them, orders from the catalogue at their own prices, follows the order to delivery, and sees bills and dues.
 */

type Cart = Record<number, number>;
interface ShopCtx {
  me: ShopMe;
  reload: () => void;
  cart: Cart;
  setQty: (productId: number, qty: number) => void;
  addMany: (lines: { productId: number; qty: number }[]) => void;
  clearCart: () => void;
  signOut: () => void;
}
const Ctx = createContext<ShopCtx>(null as unknown as ShopCtx);
const useShop = () => useContext(Ctx);

export default function ShopApp() {
  const [me, setMe] = useState<ShopMe | null>(null);
  const [loading, setLoading] = useState(true);
  const signOut = useCallback(() => {
    shopToken.clear();
    setMe(null);
  }, []);
  const reload = useCallback(() => {
    shopApi<ShopMe>('/portal/me').then(setMe).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    setShopSignedOut(() => setMe(null));
    if (!shopToken.get()) return setLoading(false);
    shopApi<ShopMe>('/portal/me').then(setMe).catch(signOut).finally(() => setLoading(false));
  }, [signOut]);

  if (loading) return <div className="center muted">Loading…</div>;
  if (!me) return <ShopLogin onIn={setMe} />;
  if (me.account.mustChangePassword) return <div className="shop"><div className="shop-main"><ChangePassword first onDone={reload} /></div></div>;
  return <ShopSession me={me} reload={reload} signOut={signOut} />;
}

function ShopSession({ me, reload, signOut }: { me: ShopMe; reload: () => void; signOut: () => void }) {
  const cartKey = `distro.shop.cart.${me.customer.code}`;
  const [cart, setCart] = useState<Cart>(() => JSON.parse(localStorage.getItem(cartKey) ?? '{}'));
  useEffect(() => localStorage.setItem(cartKey, JSON.stringify(cart)), [cart, cartKey]);
  const setQty = (productId: number, qty: number) =>
    setCart((c) => {
      const n = { ...c };
      if (qty > 0) n[productId] = qty;
      else delete n[productId];
      return n;
    });
  const addMany = (lines: { productId: number; qty: number }[]) =>
    setCart((c) => {
      const n = { ...c };
      for (const l of lines) n[l.productId] = (n[l.productId] ?? 0) + l.qty;
      return n;
    });
  const count = Object.keys(cart).length;
  return (
    <Ctx.Provider value={{ me, reload, cart, setQty, addMany, clearCart: () => setCart({}), signOut }}>
      <div className="shop">
        <header className="shop-bar">
          <div className="shop-brand">
            <strong>{me.company.name}</strong>
            <span>{me.customer.name}</span>
          </div>
          <nav>
            <NavLink to="/shop" end>Order</NavLink>
            <NavLink to="/shop/cart">Cart{count > 0 && <b className="shop-count">{count}</b>}</NavLink>
            <NavLink to="/shop/orders">My orders</NavLink>
            <NavLink to="/shop/bills">Bills</NavLink>
            <NavLink to="/shop/account">Account</NavLink>
            <button className="link" onClick={signOut}>Sign out</button>
          </nav>
        </header>
        <main className="shop-main">
          <Routes>
            <Route index element={<Catalogue />} />
            <Route path="cart" element={<CartPage />} />
            <Route path="orders" element={<Orders />} />
            <Route path="orders/:id" element={<OrderPage />} />
            <Route path="bills" element={<Bills />} />
            <Route path="account" element={<Account />} />
            <Route path="*" element={<Navigate to="/shop" replace />} />
          </Routes>
        </main>
      </div>
    </Ctx.Provider>
  );
}

// ───────────── sign in ─────────────

function ShopLogin({ onIn }: { onIn: (m: ShopMe) => void }) {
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
      const res = await shopApi<ShopMe & { token: string }>('/portal/login', { method: 'POST', json: { companyId, loginId, password } });
      shopToken.set(res.token);
      onIn(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <form className="login-card shop-login" onSubmit={submit}>
        <h1>Order online</h1>
        <p className="muted">Sign in with the login id and password your distributor gave you.</p>
        {companies.length > 1 && (
          <label className="field"><span className="lbl">Distributor</span>
            <select value={companyId ?? ''} onChange={(e) => setCompanyId(Number(e.target.value))}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}{c.city ? `, ${c.city}` : ''}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span className="lbl">Login id</span>
          <input autoFocus autoComplete="username" value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="Usually your mobile number" />
        </label>
        <label className="field"><span className="lbl">Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="primary shop-wide" disabled={busy || !loginId || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small">Forgot your password? Call your distributor to set a new one.</p>
      </form>
    </div>
  );
}

function ChangePassword({ first = false, onDone }: { first?: boolean; onDone: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (newPassword !== again) return setMsg({ ok: false, text: 'The two new passwords are not the same.' });
    try {
      await shopApi('/portal/change-password', { method: 'POST', json: { oldPassword, newPassword } });
      setMsg({ ok: true, text: 'Password changed.' });
      setOld(''); setNew(''); setAgain('');
      onDone();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  }
  return (
    <form className="shop-card shop-narrow" onSubmit={submit}>
      <h2>{first ? 'Choose your own password' : 'Change password'}</h2>
      {first && <p className="muted">You signed in with a temporary password. Choose one only you know (at least 8 characters).</p>}
      <label className="field"><span className="lbl">{first ? 'Temporary password' : 'Current password'}</span><input type="password" autoComplete="current-password" value={oldPassword} onChange={(e) => setOld(e.target.value)} /></label>
      <label className="field"><span className="lbl">New password</span><input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNew(e.target.value)} /></label>
      <label className="field"><span className="lbl">New password again</span><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      <button className="primary" disabled={!oldPassword || newPassword.length < 8}>Save password</button>
    </form>
  );
}

// ───────────── catalogue ─────────────

function DuesStrip() {
  const { me } = useShop();
  const p = me.position;
  return (
    <div className="shop-dues">
      <Link to="/shop/account">You owe <strong>Rs {money(p.outstanding)}</strong></Link>
      {p.overdueBills > 0 && <Link to="/shop/account" className="bad-text">Rs {money(p.overdueAmount)} overdue on {p.overdueBills} bill{p.overdueBills === 1 ? '' : 's'}</Link>}
      {p.openOrders > 0 && <Link to="/shop/orders">{p.openOrders} order{p.openOrders === 1 ? '' : 's'} in progress</Link>}
    </div>
  );
}

const STOCK_TEXT = { IN: 'In stock', LOW: 'Few left', OUT: 'Out of stock' };

function Catalogue() {
  const { me, cart, setQty } = useShop();
  const [data, setData] = useState<{ items: CatalogueItem[]; categories: string[]; allowOutOfStock: boolean } | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [only, setOnly] = useState<'' | 'usual' | 'offers'>('');
  useEffect(() => { shopApi<typeof data>('/portal/catalogue').then(setData).catch((e) => setError(e.message)); }, []);
  const items = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.items
      .filter((i) => (!cat || i.category === cat) && (!only || (only === 'usual' ? !!i.usual : i.offers.length > 0)))
      .filter((i) => !s || `${i.name} ${i.code} ${i.brand ?? ''}`.toLowerCase().includes(s))
      .sort((a, b) => (only === 'usual' ? (b.usual?.times ?? 0) - (a.usual?.times ?? 0) : 0) || a.name.localeCompare(b.name));
  }, [data, q, cat, only]);
  const inCart = Object.keys(cart).length;
  return (
    <>
      {me.welcome && <div className="shop-welcome">{me.welcome}</div>}
      <DuesStrip />
      {error && <div className="error">{error}</div>}
      <div className="shop-filters">
        <input type="search" placeholder="Search products, brands" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {data?.categories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <div className="seg">
          <button type="button" className={only === '' ? 'on' : ''} onClick={() => setOnly('')}>All</button>
          <button type="button" className={only === 'usual' ? 'on' : ''} onClick={() => setOnly('usual')}>My usual items</button>
          <button type="button" className={only === 'offers' ? 'on' : ''} onClick={() => setOnly('offers')}>Offers</button>
        </div>
      </div>
      {!data && !error && <div className="muted">Loading products…</div>}
      {data && !items.length && <div className="empty">No products match. {only === 'usual' && 'You have not ordered anything in the last four months.'}</div>}
      <div className="shop-list">
        {items.map((i) => (
          <ProductRow key={i.id} item={i} qty={cart[i.id] ?? 0} onQty={(n) => setQty(i.id, n)} blockOut={!data!.allowOutOfStock} />
        ))}
      </div>
      {inCart > 0 && (
        <Link to="/shop/cart" className="shop-cartbar">{inCart} item{inCart === 1 ? '' : 's'} in cart · Review & place order →</Link>
      )}
    </>
  );
}

function ProductRow({ item: i, qty, onQty, blockOut }: { item: CatalogueItem; qty: number; onQty: (n: number) => void; blockOut: boolean }) {
  const step = i.sellMultiples > 0 ? i.sellMultiples : 1;
  const out = i.stock === 'OUT' && blockOut;
  const [text, setText] = useState(qty ? String(qty) : '');
  useEffect(() => setText(qty ? String(qty) : ''), [qty]);
  const commit = (v: string) => {
    const n = Math.max(0, Number(v) || 0);
    onQty(n);
  };
  return (
    <div className={`shop-item${qty ? ' picked' : ''}`}>
      <div className="shop-item-main">
        <div className="shop-item-name">{i.name}</div>
        <div className="muted small">
          {[i.brand, i.category, i.uom, i.unitsPerCase ? `${i.unitsPerCase} per case` : null, step > 1 ? `in multiples of ${step}` : null].filter(Boolean).join(' · ')}
        </div>
        {i.offers.map((o) => <div key={o.name} className="shop-offer">Offer: {o.text}{o.validTo ? ` · till ${dateFmt(o.validTo)}` : ''}</div>)}
        {i.usual && <div className="muted small">You usually order about {qtyFmt(i.usual.avg)}</div>}
      </div>
      <div className="shop-item-price">
        <div><strong>Rs {money(i.rate)}</strong>{i.discPct > 0 && <span className="ok-text"> −{i.discPct}%</span>}</div>
        <div className="muted small">{i.yourPrice ? 'Your price · ' : ''}+ GST {i.gstPct}%{i.mrp > 0 ? ` · MRP ${money(i.mrp)}` : ''}</div>
        <div className={`shop-stock s-${i.stock}`}>{i.stockQty != null ? `${qtyFmt(i.stockQty)} in stock` : STOCK_TEXT[i.stock]}</div>
      </div>
      <div className="shop-qty">
        {out ? <span className="muted small">Not available</span> : (
          <>
            <button type="button" aria-label={`Less ${i.name}`} onClick={() => onQty(Math.max(0, qty - step))} disabled={!qty}>−</button>
            <input inputMode="decimal" aria-label={`Quantity of ${i.name}`} value={text} placeholder="0" onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }} />
            <button type="button" aria-label={`More ${i.name}`} onClick={() => onQty(qty + step)}>+</button>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────── cart ─────────────

function CartPage() {
  const { me, cart, setQty, clearCart, reload } = useShop();
  const navigate = useNavigate();
  const [priced, setPriced] = useState<PricedCart | null>(null);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const lines = useMemo(() => Object.entries(cart).map(([productId, qty]) => ({ productId: Number(productId), qty })), [cart]);
  useEffect(() => {
    if (!lines.length) return setPriced(null);
    const t = setTimeout(() => {
      shopApi<PricedCart>('/portal/price', { method: 'POST', json: { lines } }).then((p) => { setPriced(p); setError(''); }).catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [lines]);

  async function place() {
    setBusy(true);
    setError('');
    try {
      const res = await shopApi<{ id: number; docNo: string; warnings: string[] }>('/portal/orders', { method: 'POST', json: { lines, reference, remarks, deliveryDate: deliveryDate || null } });
      clearCart();
      reload();
      navigate(`/shop/orders/${res.id}?placed=1`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!lines.length) return <div className="empty">Your cart is empty. <Link to="/shop">Choose products</Link></div>;
  return (
    <div className="shop-card">
      <h2>Your order</h2>
      <table className="shop-table">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Free</th><th className="num">Rate</th><th className="num">Disc</th><th className="num">Amount</th><th /></tr></thead>
        <tbody>
          {(priced?.lines ?? []).map((l) => (
            <tr key={l.productId}>
              <td>{l.name}{l.offer && <div className="shop-offer">{l.offer}</div>}</td>
              <td className="num"><input className="shop-qty-in" inputMode="decimal" aria-label={`Quantity of ${l.name}`} defaultValue={l.qty} key={l.qty} onBlur={(e) => setQty(l.productId, Math.max(0, Number(e.target.value) || 0))} /></td>
              <td className="num">{l.freeQty ? qtyFmt(l.freeQty) : ''}</td>
              <td className="num">{money(l.rate)}</td>
              <td className="num">{l.discPct ? `${l.discPct}%` : ''}</td>
              <td className="num">{money(l.amount)}</td>
              <td><button className="link" onClick={() => setQty(l.productId, 0)}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {priced && (
        <dl className="totals shop-totals">
          <dt>Value</dt><dd>Rs {money(priced.value)}</dd>
          <dt>GST (approx.)</dt><dd>Rs {money(priced.gst)}</dd>
          <dt><strong>Total (approx.)</strong></dt><dd><strong>Rs {money(priced.total)}</strong></dd>
        </dl>
      )}
      <p className="muted small">The bill is made when the goods are packed: prices and offers are as on today, GST and round-off are worked out on the bill.{me.minOrderValue > 0 && ` Smallest order: Rs ${money(me.minOrderValue)} before GST.`}</p>
      {priced?.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
      {priced?.errors.map((w) => <div key={w} className="error">{w}</div>)}
      <div className="shop-form">
        <label className="field"><span className="lbl">Your order no. (optional)</span><input value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} /></label>
        <label className="field"><span className="lbl">Deliver by (optional)</span><input type="date" min={todayIso()} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></label>
        <label className="field shop-span"><span className="lbl">Note for us (optional)</span><input value={remarks} maxLength={300} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. deliver before 10 am" /></label>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="row">
        <Link to="/shop" className="button">Add more items</Link>
        <span className="grow" />
        <button className="primary" disabled={busy || !priced || priced.errors.length > 0} onClick={() => place()}>{busy ? 'Placing…' : 'Place order'}</button>
      </div>
    </div>
  );
}

// ───────────── orders ─────────────

interface OrderRow { id: number; docNo: string; docDate: string; deliveryDate: string | null; reference: string | null; amount: number; items: number; web: boolean; status: string }

function Orders() {
  const [rows, setRows] = useState<OrderRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { shopApi<OrderRow[]>('/portal/orders').then(setRows).catch((e) => setError(e.message)); }, []);
  return (
    <div className="shop-card">
      <h2>My orders</h2>
      {error && <div className="error">{error}</div>}
      {rows && !rows.length && <div className="empty">No orders yet. <Link to="/shop">Place your first order</Link></div>}
      {rows && rows.length > 0 && (
        <table className="shop-table">
          <thead><tr><th>Order</th><th>Date</th><th>Status</th><th className="num">Items</th><th className="num">Value</th></tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/shop/orders/${o.id}`}>{o.docNo}</Link>{!o.web && <span className="muted small"> · by phone / rep</span>}{o.reference && <div className="muted small">Your no. {o.reference}</div>}</td>
                <td>{dateFmt(o.docDate)}</td>
                <td><span className={`shop-status st-${o.status}`}>{ORDER_STATUS[o.status] ?? o.status}</span></td>
                <td className="num">{o.items}</td>
                <td className="num">{money(o.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

interface OrderDetail {
  id: number; docNo: string; docDate: string; deliveryDate: string | null; reference: string | null; remarks: string | null; amount: number;
  web: boolean; status: string; cancelReason: string | null; closeReason: string | null; canCancel: boolean;
  lines: { productId: number; name: string; uom: string; qty: number; freeQty: number; rate: number; discPct: number; amount: number; suppliedQty: number; pendingQty: number }[];
  bills: { id: number; docNo: string; docDate: string; netAmount: number; delivery: Delivery | null }[];
  challans: { id: number; docNo: string; docDate: string; delivery: Delivery | null }[];
}

const STEPS = ['PLACED', 'CONFIRMED', 'PART_SUPPLIED', 'SUPPLIED'];

function OrderPage() {
  const { id } = useParams();
  const { addMany, reload } = useShop();
  const navigate = useNavigate();
  const placed = new URLSearchParams(window.location.search).has('placed');
  const [o, setO] = useState<OrderDetail | null>(null);
  const [error, setError] = useState('');
  const [print, setPrint] = useState<number | null>(null);
  useEffect(() => { shopApi<OrderDetail>(`/portal/orders/${id}`).then(setO).catch((e) => setError(e.message)); }, [id]);
  async function cancel() {
    if (!o || !window.confirm(`Cancel order ${o.docNo}? It cannot be brought back; you can place a new one.`)) return;
    try {
      setO(await shopApi<OrderDetail>(`/portal/orders/${o.id}/cancel`, { method: 'POST' }));
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (error && !o) return <div className="error">{error}</div>;
  if (!o) return <div className="muted">Loading…</div>;
  const at = STEPS.indexOf(o.status);
  const delivered = o.bills.length > 0 && o.bills.every((b) => b.delivery?.status === 'DELIVERED');
  return (
    <div className="shop-card">
      {placed && o.status === 'PLACED' && <div className="notice">Thank you. Order {o.docNo} is placed; we will confirm it shortly.</div>}
      <div className="row shop-head">
        <h2>Order {o.docNo}</h2>
        <span className={`shop-status st-${o.status}`}>{ORDER_STATUS[o.status] ?? o.status}</span>
        <span className="grow" />
        <button onClick={() => { addMany(o.lines.map((l) => ({ productId: l.productId, qty: l.qty }))); navigate('/shop/cart'); }}>Order again</button>
        {o.canCancel && <button className="danger-btn" onClick={() => cancel()}>Cancel order</button>}
      </div>
      <div className="muted">
        Placed {dateFmt(o.docDate)}{o.deliveryDate ? ` · deliver by ${dateFmt(o.deliveryDate)}` : ''}{o.reference ? ` · your no. ${o.reference}` : ''}{!o.web ? ' · taken by phone / rep' : ''}
      </div>
      {o.remarks && <div className="muted small">Note: {o.remarks}</div>}
      {o.status === 'CANCELLED' && <div className="error">Cancelled{o.cancelReason ? `: ${o.cancelReason}` : ''}</div>}
      {o.status === 'CLOSED' && <div className="warn">Closed{o.closeReason ? `: ${o.closeReason}` : ''}. Items not supplied will not come on this order.</div>}
      {at >= 0 && (
        <ol className="shop-steps">
          {['Placed', 'Confirmed', 'Part supplied', 'Supplied', 'Delivered'].map((label, i) => {
            const done = i === 4 ? delivered : i <= at || (i === 2 && at === 3);
            return <li key={label} className={done ? 'done' : ''}>{label}</li>;
          })}
        </ol>
      )}
      {error && <div className="error">{error}</div>}
      <table className="shop-table">
        <thead><tr><th>Item</th><th className="num">Ordered</th><th className="num">Free</th><th className="num">Supplied</th><th className="num">Pending</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {o.lines.map((l) => (
            <tr key={l.productId}>
              <td>{l.name}</td>
              <td className="num">{qtyFmt(l.qty)} {l.uom}</td>
              <td className="num">{l.freeQty ? qtyFmt(l.freeQty) : ''}</td>
              <td className="num">{qtyFmt(l.suppliedQty)}</td>
              <td className="num">{l.pendingQty ? qtyFmt(l.pendingQty) : ''}</td>
              <td className="num">{money(l.rate)}{l.discPct ? ` −${l.discPct}%` : ''}</td>
              <td className="num">{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(o.bills.length > 0 || o.challans.length > 0) && (
        <>
          <h3>Bills & delivery</h3>
          <table className="shop-table">
            <tbody>
              {o.bills.map((b) => (
                <tr key={`b${b.id}`}>
                  <td>Bill {b.docNo}</td><td>{dateFmt(b.docDate)}</td><td className="num">Rs {money(b.netAmount)}</td>
                  <td><DeliveryText d={b.delivery} /></td>
                  <td><button className="link" onClick={() => setPrint(b.id)}>View bill</button></td>
                </tr>
              ))}
              {o.challans.map((c) => (
                <tr key={`c${c.id}`}><td>Delivery challan {c.docNo}</td><td>{dateFmt(c.docDate)}</td><td /><td><DeliveryText d={c.delivery} /></td><td /></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {print && <BillView id={print} onClose={() => setPrint(null)} />}
    </div>
  );
}

function DeliveryText({ d }: { d: Delivery | null }) {
  // No delivery trip: handed over at the counter, or not sent yet.
  if (!d) return <span className="muted" title="Not on a delivery trip">—</span>;
  return (
    <span className={d.status === 'DELIVERED' ? 'ok-text' : d.status === 'NOT_DELIVERED' ? 'bad-text' : ''}>
      {DELIVERY_STATUS[d.status]}{d.date ? ` · ${dateFmt(d.date)}` : ''}{d.receivedBy ? ` · received by ${d.receivedBy}` : ''}{d.reason ? ` · ${d.reason}` : ''}
    </span>
  );
}

// ───────────── bills & account ─────────────

interface BillRow { id: number; docNo: string; docDate: string; dueDate: string | null; billType: string; items: number; netAmount: number; balance: number; daysOverdue: number; delivery: Delivery | null }

function Bills() {
  const [rows, setRows] = useState<BillRow[] | null>(null);
  const [error, setError] = useState('');
  const [print, setPrint] = useState<number | null>(null);
  useEffect(() => { shopApi<BillRow[]>('/portal/bills').then(setRows).catch((e) => setError(e.message)); }, []);
  return (
    <div className="shop-card">
      <h2>Bills</h2>
      <DuesStrip />
      {error && <div className="error">{error}</div>}
      {rows && !rows.length && <div className="empty">No bills in the last year.</div>}
      {rows && rows.length > 0 && (
        <table className="shop-table">
          <thead><tr><th>Bill</th><th>Date</th><th className="num">Amount</th><th className="num">To pay</th><th>Due</th><th>Delivery</th><th /></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>{b.docNo}{b.billType === 'CASH' && <span className="muted small"> · cash</span>}</td>
                <td>{dateFmt(b.docDate)}</td>
                <td className="num">{money(b.netAmount)}</td>
                <td className="num">{b.balance > 0 ? money(b.balance) : <span className="ok-text">Paid</span>}</td>
                <td>{b.balance > 0 && b.dueDate ? <span className={b.daysOverdue > 0 ? 'bad-text' : ''}>{dateFmt(b.dueDate)}{b.daysOverdue > 0 ? ` (${b.daysOverdue} days late)` : ''}</span> : ''}</td>
                <td><DeliveryText d={b.delivery} /></td>
                <td><button className="link" onClick={() => setPrint(b.id)}>View</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {print && <BillView id={print} onClose={() => setPrint(null)} />}
    </div>
  );
}

/** The bill as it was printed, with a Print button (save as PDF from the print dialog). */
function BillView({ id, onClose }: { id: number; onClose: () => void }) {
  const [bundle, setBundle] = useState<PrintBundle | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { shopApi<PrintBundle>(`/portal/bills/${id}/print`).then(setBundle).catch((e) => setError(e.message)); }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="shop-billview">
      <div className="no-print print-bar">
        <button onClick={onClose}>Close</button>
        <button className="primary" disabled={!bundle} onClick={() => window.print()}>Print / save as PDF</button>
      </div>
      {error && <div className="error">{error}</div>}
      {!bundle && !error && <div className="muted">Loading the bill…</div>}
      {bundle?.docs.map((d) => <PrintDocument key={d.id} company={bundle.company} settings={bundle.settings} doc={d} />)}
    </div>
  );
}

interface AccountData {
  position: ShopMe['position'];
  bills: { billNo: string; billId: number | null; billDate: string; dueDate: string; amount: number; paid: number; balance: number; daysOverdue: number }[];
  receipts: { id: number; type: string; docNo: string; docDate: string; mode: string; amount: number; chequeNo: string | null; status: string; label: string }[];
}

function Account() {
  const { me, reload } = useShop();
  const [data, setData] = useState<AccountData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { shopApi<AccountData>('/portal/account').then(setData).catch((e) => setError(e.message)); }, []);
  const p = data?.position ?? me.position;
  return (
    <>
      <div className="shop-card">
        <h2>My account</h2>
        <div className="shop-stats">
          <Stat label="You owe" value={`Rs ${money(p.outstanding)}`} />
          <Stat label="Overdue" value={`Rs ${money(p.overdueAmount)}`} bad={p.overdueAmount > 0} note={p.overdueBills ? `${p.overdueBills} bill${p.overdueBills === 1 ? '' : 's'}` : 'Nothing overdue'} />
          <Stat label="Credit limit" value={p.creditLimit > 0 ? `Rs ${money(p.creditLimit)}` : 'Not set'} note={me.customer.creditDays ? `${me.customer.creditDays} days credit` : undefined} />
          {p.onAccount > 0 && <Stat label="Advance with us" value={`Rs ${money(p.onAccount)}`} />}
        </div>
        {error && <div className="error">{error}</div>}
        <h3>Unpaid bills</h3>
        {data && !data.bills.length && <div className="muted">Nothing to pay. Thank you.</div>}
        {data && data.bills.length > 0 && (
          <table className="shop-table">
            <thead><tr><th>Bill</th><th>Date</th><th>Due</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">To pay</th></tr></thead>
            <tbody>
              {data.bills.map((b) => (
                <tr key={b.billNo}>
                  <td>{b.billNo}</td><td>{dateFmt(b.billDate)}</td>
                  <td className={b.daysOverdue > 0 ? 'bad-text' : ''}>{dateFmt(b.dueDate)}{b.daysOverdue > 0 ? ` (${b.daysOverdue} days late)` : ''}</td>
                  <td className="num">{money(b.amount)}</td><td className="num">{money(b.paid)}</td><td className="num">{money(b.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h3>Payments we received</h3>
        {data && !data.receipts.length && <div className="muted">None yet.</div>}
        {data && data.receipts.length > 0 && (
          <table className="shop-table">
            <tbody>
              {data.receipts.map((r) => (
                <tr key={r.id}>
                  <td>{dateFmt(r.docDate)}</td>
                  <td className={r.status === 'BOUNCED' ? 'bad-text' : ''}>{r.label}</td>
                  <td>{r.docNo}</td>
                  <td>{r.mode === 'CHEQUE' && r.chequeNo ? `Cheque ${r.chequeNo}` : r.type === 'CREDIT_NOTE' ? '' : r.mode.toLowerCase()}</td>
                  <td className="num">Rs {money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">Questions about your account? Call {me.company.name}{me.company.phone ? ` on ${me.company.phone}` : ''}.</p>
      </div>
      <ChangePassword onDone={reload} />
    </>
  );
}

function Stat({ label, value, note, bad }: { label: string; value: ReactNode; note?: string; bad?: boolean }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value${bad ? ' bad-text' : ''}`}>{value}</span>
      {note && <span className="muted small">{note}</span>}
    </div>
  );
}
