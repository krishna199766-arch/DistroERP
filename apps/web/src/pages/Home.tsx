import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import Dashboard from '../reports/Dashboard';

export default function Home() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const tiles = session!.menus.filter((m) => m.route);
  const [showAll, setShowAll] = useState(() => localStorage.getItem('home.showScreens') === '1');
  const toggle = () => {
    localStorage.setItem('home.showScreens', showAll ? '0' : '1');
    setShowAll(!showAll);
  };
  return (
    <div className="page">
      <h2>Welcome, {session!.user.fullName}</h2>
      <p className="muted">
        {session!.company.name} · Financial year {session!.year.name}. Use the menu bar, press <kbd>Ctrl+M</kbd> to search menus,
        or open a screen from the list below.
      </p>
      <Dashboard />
      <div className="form-head" style={{ marginTop: 18 }}>
        <h3 style={{ margin: 0 }}>All screens</h3>
        <button className="link" onClick={toggle} aria-expanded={showAll}>{showAll ? 'Hide' : `Show ${tiles.length}`}</button>
      </div>
      {showAll && (
        <div className="tiles">
          {tiles.map((m) => (
            <button key={m.key} className="tile" onClick={() => navigate(m.route!)}>
              <strong>{m.label}</strong>
              {m.shortcut && <kbd>{m.shortcut}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

