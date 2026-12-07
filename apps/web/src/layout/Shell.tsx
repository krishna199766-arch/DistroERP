import { useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { MenuItem, useAuth } from '../auth';
import { api } from '../api';

const RECENT_KEY = 'distro.recent';

/** Menu bar, menu search, recent menus and status bar around every screen. */
export default function Shell() {
  const { session, logout, switchCompany } = useAuth();
  const [pending, setPending] = useState(0);
  const [webWaiting, setWebWaiting] = useState(0);
  const [repWaiting, setRepWaiting] = useState(0);
  const [sisters, setSisters] = useState<{ id: number; name: string; current: boolean }[]>([]);
  // Owner approvals waiting (for users who may decide), and sister companies for the switcher.
  useEffect(() => {
    const load = () => api<{ canDecide: boolean; pending: number }>('/approvals/count').then((r) => setPending(r.canDecide ? r.pending : 0)).catch(() => {});
    // Web orders from customers that nobody has confirmed yet (module 34)
    const loadWeb = () => api<{ count: number }>('/portal-admin/orders/waiting').then((r) => setWebWaiting(r.count)).catch(() => {});
    // Collections from reps waiting for approval (module 33)
    const loadRep = () => api<{ count: number }>('/rep-admin/collections/waiting').then((r) => setRepWaiting(r.count)).catch(() => {});
    load();
    loadWeb();
    loadRep();
    const t = setInterval(() => { load(); loadWeb(); loadRep(); }, 30_000);
    api<{ id: number; name: string; current: boolean }[]>('/multi/group').then(setSisters).catch(() => setSisters([]));
    return () => clearInterval(t);
  }, [session?.company.id]);
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>(() => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'));
  const searchRef = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(new Date());

  const menus = session!.menus;
  const groups = menus.filter((m) => !m.parentKey);
  const items = (parent: string) => menus.filter((m) => m.parentKey === parent && m.route);
  const routable = useMemo(() => menus.filter((m) => m.route), [menus]);

  const go = (m: MenuItem) => {
    setOpen(null);
    setQuery('');
    navigate(m.route!);
    const next = [m.key, ...recent.filter((k) => k !== m.key)].slice(0, 8);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  // Global keys: menu shortcuts (e.g. Ctrl+D), Ctrl+M = menu search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === 'Escape') setOpen(null);
      const combo = `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key.length === 1 ? e.key.toUpperCase() : e.key}`;
      const hit = routable.find((m) => m.shortcut === combo);
      if (hit) {
        e.preventDefault();
        go(hit);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const found = query.trim() ? routable.filter((m) => m.label.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const current = routable.find((m) => m.route === location.pathname);

  return (
    <div className="shell">
      <header className="menubar" onMouseLeave={() => setOpen(null)}>
        <button className="brand" onClick={() => navigate('/')}>DistroERP</button>
        <nav>
          {groups.map((g) =>
            items(g.key).length ? (
              <div key={g.key} className="menu-group">
                <button className={open === g.key ? 'active' : ''} onClick={() => setOpen(open === g.key ? null : g.key)} onMouseEnter={() => open && setOpen(g.key)}>
                  {g.label}
                </button>
                {open === g.key && (
                  <div className="dropdown" role="menu">
                    {items(g.key).map((m) => (
                      <button key={m.key} role="menuitem" onClick={() => go(m)}>
                        <span>{m.label}</span>
                        {m.shortcut && <kbd>{m.shortcut}</kbd>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null,
          )}
        </nav>
        <div className="menu-search">
          <input
            ref={searchRef}
            placeholder="Search menus (Ctrl+M)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) go(found[0]);
              if (e.key === 'Escape') setQuery('');
            }}
          />
          {found.length > 0 && (
            <div className="dropdown right">
              {found.map((m) => (
                <button key={m.key} onClick={() => go(m)}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {webWaiting > 0 && <button className="approval-badge" onClick={() => navigate('/web-orders')} title="Web orders waiting to be confirmed">Web orders <strong>{webWaiting}</strong></button>}
        {repWaiting > 0 && <button className="approval-badge" onClick={() => navigate('/rep-activity?tab=collections')} title="Collections from reps waiting for approval">Rep collections <strong>{repWaiting}</strong></button>}
        {pending > 0 && <button className="approval-badge" onClick={() => navigate('/approvals')} title="Requests waiting for your approval">Approvals <strong>{pending}</strong></button>}
        <button className="link" onClick={logout}>Sign out</button>
      </header>

      <div className="body">
        <main>
          <Outlet />
        </main>
        <aside className="side">
          <h3>Recently viewed</h3>
          {recent
            .map((k) => routable.find((m) => m.key === k))
            .filter(Boolean)
            .map((m) => (
              <button key={m!.key} className={`side-link ${current?.key === m!.key ? 'here' : ''}`} onClick={() => go(m!)}>
                {m!.label}
              </button>
            ))}
          {!recent.length && <p className="muted small">Menus you open appear here.</p>}
        </aside>
      </div>

      <footer className="statusbar">
        <span>{current?.label ?? 'Home'}</span>
        <span className="grow" />
        {sisters.length > 1 ? (
          <select className="company-switch" aria-label="Company" value={session!.company.id} onChange={async (e) => { await switchCompany(Number(e.target.value)); navigate('/'); }}>
            {sisters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        ) : <span>{session!.company.name}</span>}
        <span>FY {session!.year.name}{session!.year.isClosed ? ' (closed)' : ''}</span>
        <span>{session!.user.fullName} · {session!.user.role}</span>
        <span>{now.toLocaleDateString('en-IN')} {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
      </footer>
    </div>
  );
}
