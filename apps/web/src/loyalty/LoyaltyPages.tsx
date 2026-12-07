import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';

interface Slab { from: string; pointsPer100: string }

/** Loyalty programme settings: point slabs on the bill amount, value of a point, minimum to redeem, expiry. */
export function LoyaltyProgramPage() {
  const rights = useAuth().rightsFor('master.loyalty');
  const [p, setP] = useState({ name: '', pointValue: '', minRedeemPoints: '', expiryDays: '', isActive: false });
  const [slabs, setSlabs] = useState<Slab[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => api<any>('/loyalty/program').then((r) => {
    setP({ name: r.name, pointValue: String(Number(r.pointValue)), minRedeemPoints: String(r.minRedeemPoints), expiryDays: String(r.expiryDays), isActive: !!r.isActive && !r.isNew });
    setSlabs((r.slabs as { from: number; pointsPer100: number }[]).map((s) => ({ from: String(s.from), pointsPer100: String(s.pointsPer100) })));
  }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    setError(''); setNotice('');
    try {
      await api('/loyalty/program', { method: 'PUT', json: { ...p, slabs: slabs.filter((s) => s.from !== '' || s.pointsPer100 !== '') } });
      setNotice(`Saved. ${p.isActive ? 'Customers with a card earn points on every bill from now on.' : 'The programme is switched off: no points are earned.'}`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const act = async (path: string, body: unknown, msg: (r: any) => string) => {
    setError('');
    try { setNotice(msg(await api<any>(path, { method: 'POST', json: body }))); } catch (e) { setError((e as Error).message); }
  };
  if (!rights?.canView) return <div className="page">You don't have access to the loyalty programme.</div>;
  const example = (amt: number) => {
    const s = [...slabs].map((x) => ({ from: Number(x.from) || 0, per: Number(x.pointsPer100) || 0 })).sort((a, b) => b.from - a.from).find((x) => amt >= x.from);
    return s ? Math.round((amt / 100) * s.per * 100) / 100 : 0;
  };
  return (
    <div className="page">
      <div className="form-head"><h2>Loyalty programme</h2><span className="grow" /><Link to="/loyalty/members">Members &amp; redemption →</Link></div>
      <div className="voucher-head">
        <label className="field wide2"><span className="flabel">Name</span><input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label>
        <label className="field"><span className="flabel">₹ per point (when redeemed)</span><input className="num" value={p.pointValue} onChange={(e) => setP({ ...p, pointValue: e.target.value })} /></label>
        <label className="field"><span className="flabel">Minimum points to redeem</span><input className="num" value={p.minRedeemPoints} onChange={(e) => setP({ ...p, minRedeemPoints: e.target.value })} /></label>
        <label className="field"><span className="flabel">Points lapse after (days)</span><input className="num" value={p.expiryDays} onChange={(e) => setP({ ...p, expiryDays: e.target.value })} placeholder="0 = never" /></label>
        <label className="check"><input type="checkbox" checked={p.isActive} onChange={(e) => setP({ ...p, isActive: e.target.checked })} /> Programme on</label>
      </div>
      <h3>Points on the bill amount</h3>
      <table className="grid compact" style={{ maxWidth: 520 }}>
        <thead><tr><th>Bill amount from (₹)</th><th>Points per ₹ 100</th><th /></tr></thead>
        <tbody>
          {slabs.map((s, i) => (
            <tr key={i}>
              <td><input className="num" aria-label={`Slab ${i + 1} from`} value={s.from} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} /></td>
              <td><input className="num" aria-label={`Slab ${i + 1} points`} value={s.pointsPer100} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, pointsPer100: e.target.value } : x)))} /></td>
              <td><button className="link" aria-label={`Remove slab ${i + 1}`} onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="link" onClick={() => setSlabs([...slabs, { from: '', pointsPer100: '' }])}>+ Add slab</button>
      <p className="muted small">Example: a ₹ 1,000 bill earns {example(1000)} points (worth ₹ {money(example(1000) * (Number(p.pointValue) || 0))}); a ₹ 10,000 bill earns {example(10000)}.</p>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="toolbar">
        <Link className="button" to="/masters/loyaltyGifts">Gifts…</Link>
        {rights.canEdit && <button onClick={() => window.confirm('Work out points for bills already saved since each card was given?') && act('/loyalty/recalc', {}, (r) => `Points worked out for ${r.bills} bill(s) of ${r.cards} member(s).`)}>Points for past bills</button>}
        {rights.canEdit && <button onClick={() => window.confirm('Lapse points older than the expiry period now?') && act('/loyalty/expire', {}, (r) => `${r.expired} points lapsed for ${r.members} member(s).`)}>Lapse old points</button>}
        <span className="grow" />
        {rights.canEdit && <button className="primary" onClick={save}>Save</button>}
      </div>
    </div>
  );
}

interface Member { id: number; partyId: number; cardNo: string; partyName: string; partyCode: string; mobile: string | null; city: string | null; enrolledOn: string; isActive: boolean; earned: number; redeemed: number; expired: number; balance: number; worth: number }

/** Members: cards, points balance, statement, enrolment and redemption (discount as a credit note, or a gift). */
export function LoyaltyMembersPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('master.loyalty');
  const canRedeem = !!rightsFor('accounts.loyalty')?.canAdd;
  const [rows, setRows] = useState<Member[] | null>(null);
  const [q, setQ] = useState('');
  const [customers, setCustomers] = useState<{ id: number; code: string; name: string }[]>([]);
  const [enrollId, setEnrollId] = useState<number | null>(null);
  const [sel, setSel] = useState<any>(null);
  const [gifts, setGifts] = useState<{ id: number; label: string }[]>([]);
  const [redeem, setRedeem] = useState({ mode: 'DISCOUNT', points: '', giftId: '', note: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => api<Member[]>(`/loyalty/members?q=${encodeURIComponent(q)}`).then(setRows).catch((e) => setError(e.message)), [q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    api<any[]>('/sales/customers').then(setCustomers).catch(() => {});
    api<any[]>('/masters/loyaltyGifts/lookup').then((g) => setGifts(g.map((x) => ({ id: x.id, label: x.label })))).catch(() => {});
  }, []);
  const open = async (partyId: number) => {
    setError('');
    try { setSel(await api(`/loyalty/statement/${partyId}`)); } catch (e) { setError((e as Error).message); }
  };
  const enroll = async () => {
    if (!enrollId) return;
    setError('');
    try {
      const c = await api<any>('/loyalty/members', { method: 'POST', json: { partyId: enrollId, enrolledOn: todayIso() } });
      setNotice(`Card ${c.cardNo} given.`);
      setEnrollId(null);
      load();
      open(c.partyId);
    } catch (e) { setError((e as Error).message); }
  };
  const doRedeem = async () => {
    setError('');
    try {
      const r = await api<any>('/loyalty/redeem', { method: 'POST', json: { partyId: sel.party.id, mode: redeem.mode, points: redeem.points, giftId: Number(redeem.giftId) || undefined, note: redeem.note } });
      setNotice(r.value ? `${r.points} points redeemed: credit note of ₹ ${money(r.value)} on the account. Balance ${r.balance}.` : `${r.points} points redeemed for the gift. Balance ${r.balance}.`);
      setRedeem({ mode: 'DISCOUNT', points: '', giftId: '', note: '' });
      open(sel.party.id);
      load();
    } catch (e) { setError((e as Error).message); }
  };
  const undo = async (entryId: number) => {
    if (!window.confirm('Cancel this redemption? Its credit note is cancelled and the points come back.')) return;
    try { await api(`/loyalty/redemptions/${entryId}/cancel`, { method: 'POST' }); open(sel.party.id); load(); } catch (e) { setError((e as Error).message); }
  };

  if (!rights?.canView) return <div className="page">You don't have access to loyalty.</div>;
  const KIND: Record<string, string> = { EARN: 'Earned', REDEEM: 'Redeemed', EXPIRE: 'Lapsed', ADJUST: 'Adjusted' };
  return (
    <div className="page">
      <div className="form-head"><h2>Loyalty members</h2><span className="grow" /><Link to="/loyalty">Programme settings</Link></div>
      <div className="filters">
        <input className="search" placeholder="Search card, name or mobile" value={q} onChange={(e) => setQ(e.target.value)} />
        {rights.canAdd && (<>
          <div style={{ minWidth: 260 }}>
            <TypeAhead items={customers.filter((c) => !rows?.some((m) => m.partyId === c.id))} value={enrollId} getId={(c) => c.id} getLabel={(c) => c.name} getSearch={(c) => c.code} placeholder="Give a card to customer…" inputProps={{ 'aria-label': 'Customer to enrol' }} onPick={(c) => setEnrollId(c.id)} />
          </div>
          <button disabled={!enrollId} onClick={enroll}>Give card</button>
        </>)}
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      <div className="day-end">
        <table className="grid">
          <thead><tr><th>Card</th><th>Customer</th><th className="right">Earned</th><th className="right">Used</th><th className="right">Balance</th><th className="right">Worth</th></tr></thead>
          <tbody>
            {(rows ?? []).map((m) => (
              <tr key={m.id} className={`${m.isActive ? '' : 'inactive'} ${sel?.party.id === m.partyId ? 'sel' : ''}`} onClick={() => open(m.partyId)}>
                <td>{m.cardNo}</td><td>{m.partyName}<div className="muted small">{[m.mobile, m.city].filter(Boolean).join(' · ')}</div></td>
                <td className="right">{m.earned}</td><td className="right muted">{m.redeemed + m.expired ? m.redeemed + m.expired : ''}</td>
                <td className="right"><strong>{m.balance}</strong></td><td className="right">₹ {money(m.worth)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {sel && (
          <div className="panel">
            <h3>{sel.party.name} · card {sel.card.cardNo}{!sel.card.isActive && <span className="bad-text"> (blocked)</span>}</h3>
            <p><strong>{sel.balance} points</strong> · worth ₹ {money(sel.worth)} · minimum to redeem {sel.minRedeemPoints}</p>
            {canRedeem && sel.card.isActive && (
              <div className="voucher-head">
                <label className="field"><span className="flabel">Redeem as</span><select value={redeem.mode} onChange={(e) => setRedeem({ ...redeem, mode: e.target.value })}><option value="DISCOUNT">Discount (credit note)</option><option value="GIFT">Gift</option></select></label>
                {redeem.mode === 'DISCOUNT'
                  ? <label className="field"><span className="flabel">Points</span><input className="num" value={redeem.points} onChange={(e) => setRedeem({ ...redeem, points: e.target.value })} placeholder={`= ₹ ${money((Number(redeem.points) || 0) * sel.pointValue)}`} /></label>
                  : <label className="field"><span className="flabel">Gift</span><select value={redeem.giftId} onChange={(e) => setRedeem({ ...redeem, giftId: e.target.value })}><option value="">Choose…</option>{gifts.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>}
                <label className="field"><span className="flabel">Note</span><input value={redeem.note} onChange={(e) => setRedeem({ ...redeem, note: e.target.value })} /></label>
                <div className="field"><span className="flabel">&nbsp;</span><button className="primary" onClick={doRedeem}>Redeem</button></div>
              </div>
            )}
            <table className="grid compact">
              <thead><tr><th>Date</th><th>What</th><th>Document</th><th className="right">Points</th><th className="right">Balance</th><th /></tr></thead>
              <tbody>
                {sel.rows.map((r: any) => (
                  <tr key={r.id}>
                    <td>{dateFmt(r.date)}</td><td>{KIND[r.kind] ?? r.kind}{r.gift ? `: ${r.gift}` : ''}{r.amount ? <span className="muted small"> · ₹ {money(r.amount)}</span> : ''}</td>
                    <td>{r.docNo ? (r.sourceType === 'SALE' ? <Link to={`/sales/${r.sourceId}`}>{r.docNo}</Link> : <Link to={`/credit-notes/${r.sourceId}`}>{r.docNo}</Link>) : <span className="muted small">{r.note ?? ''}</span>}</td>
                    <td className={`right ${r.points < 0 ? 'bad-text' : 'ok-text'}`}>{r.points > 0 ? '+' : ''}{r.points}</td><td className="right">{r.balance}</td>
                    <td>{r.kind === 'REDEEM' && rightsFor('accounts.loyalty')?.canDelete && <button className="link" onClick={() => undo(r.id)}>Cancel</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!sel.rows.length && <div className="empty">No points yet. Bills from {dateFmt(sel.card.enrolledOn)} earn points.</div>}
          </div>
        )}
      </div>
      {rows && !rows.length && <div className="empty">No members yet. Give a card to a customer above.</div>}
    </div>
  );
}
