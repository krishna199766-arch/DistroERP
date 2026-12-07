import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { dateFmt, money } from '../format';

interface Tile { key: string; label: string; value: number; count?: number; previous?: number; link: string }
interface Dash {
  today: string; isToday: boolean;
  tiles: Tile[];
  cashBank?: { id: number; name: string; type: string; balance: number }[];
}

/** Today's sales, collections, purchases and cash & bank balance. */
export default function Dashboard() {
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState('');
  const [at, setAt] = useState<Date | null>(null);
  const load = () => api<Dash>('/reports/dashboard').then((x) => { setD(x); setAt(new Date()); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 5 * 60 * 1000); // keep a dashboard left open fresh
    return () => clearInterval(t);
  }, []);

  if (error) return <div className="error">Dashboard could not load: {error}</div>;
  if (!d) return <div className="empty">Loading dashboard…</div>;
  if (!d.tiles.length) return null;

  return (
    <div className="dash">
      <div className="dash-bar">
        <span className="muted small">{d.isToday ? 'Today' : 'Last day of the year'}, {dateFmt(d.today)}{at && ` · updated ${at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}</span>
        <button className="link small" onClick={load}>Refresh</button>
      </div>
      <div className="stat-row">
        {d.tiles.map((t) => (
          <Link key={t.key} to={t.link} className="stat">
            <span className="stat-label">{t.label}</span>
            <span className="stat-value">₹ {money(t.value)}</span>
            <span className="muted small">
              {[
                t.count != null ? `${t.count} ${t.key === 'collections' ? 'receipt' : 'bill'}${t.count === 1 ? '' : 's'}` : null,
                t.previous != null ? `yesterday ₹ ${money(t.previous)}` : null,
                t.key === 'cash' && d.cashBank ? d.cashBank.map((a) => `${a.type === 'CASH' ? 'cash' : 'bank'} ₹ ${money(a.balance)}`).join(' · ') : null,
              ].filter(Boolean).join(' · ')}
              {t.key === 'cash' && d.cashBank?.some((a) => a.balance < 0) && <span className="bad-text"><br />⚠ {d.cashBank.filter((a) => a.balance < 0).map((a) => a.name).join(', ')} below zero</span>}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
