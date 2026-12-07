import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

interface CompanyOption {
  id: number;
  code: string;
  name: string;
  city: string | null;
  years: { id: number; name: string; isClosed: boolean }[];
}

export default function Login() {
  const { login } = useAuth();
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [fyId, setFyId] = useState<number | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<CompanyOption[]>('/auth/companies')
      .then((rows) => {
        setCompanies(rows);
        if (rows[0]) {
          setCompanyId(rows[0].id);
          setFyId(rows[0].years[0]?.id ?? null);
        }
      })
      .catch((e) => setError(`Can't reach the server: ${e.message}`));
  }, []);

  const company = companies.find((c) => c.id === companyId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!companyId || !fyId) return setError('Select a company and a financial year.');
    setBusy(true);
    setError('');
    try {
      await login({ username, password, companyId, fyId });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <h1>DistroERP</h1>
        <p className="muted">Distribution & wholesale management</p>

        <div className="login-cols">
          <div>
            <label className="lbl">Company</label>
            <div className="pick-list" role="listbox" aria-label="Company">
              {companies.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  role="option"
                  aria-selected={c.id === companyId}
                  className={c.id === companyId ? 'picked' : ''}
                  onClick={() => {
                    setCompanyId(c.id);
                    setFyId(c.years[0]?.id ?? null);
                  }}
                >
                  {c.name}
                  {c.city ? <span className="muted"> · {c.city}</span> : null}
                </button>
              ))}
              {!companies.length && <div className="muted pad">No companies yet</div>}
            </div>
            <label className="lbl">Financial year</label>
            <select value={fyId ?? ''} onChange={(e) => setFyId(Number(e.target.value))}>
              {company?.years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                  {y.isClosed ? ' (closed)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="lbl" htmlFor="u">Username</label>
            <input id="u" autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            <label className="lbl" htmlFor="p">Password</label>
            <input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && <div className="error" role="alert">{error}</div>}
            <button className="primary wide" disabled={busy || !username || !password}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
