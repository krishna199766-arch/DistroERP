import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { STATES } from '../masters/screens';

interface Year { id: number; name: string; startDate: string; endDate: string; isClosed: boolean }
type CompanyRow = Record<string, any> & { years: Year[] };

const FIELDS: [string, string][] = [
  ['name', 'Company name'],
  ['address1', 'Address line 1'],
  ['address2', 'Address line 2'],
  ['city', 'City'],
  ['pincode', 'PIN code'],
  ['gstin', 'GSTIN'],
  ['pan', 'PAN'],
  ['fssai', 'FSSAI no.'],
  ['phone', 'Phone'],
  ['email', 'E-mail'],
  ['billingGroup', 'Billing group (sister concerns)'],
];

export default function CompanyPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('master.company')?.canEdit;
  const [row, setRow] = useState<CompanyRow | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [sister, setSister] = useState<Record<string, string | boolean> | null>(null);

  const load = () =>
    api<CompanyRow>('/company').then((r) => {
      setRow(r);
      setForm(Object.fromEntries([...FIELDS.map(([k]) => k), 'stateCode', 'gstRegType'].map((k) => [k, r[k] ?? ''])));
    });
  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, []);

  async function save() {
    setErr('');
    try {
      await api('/company', { method: 'PUT', json: form });
      await load();
      setMsg('Company profile saved.');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function openNextYear() {
    if (!window.confirm('Open the next financial year (April to March)?')) return;
    try {
      await api('/company/years/next', { method: 'POST' });
      await load();
      setMsg('Next financial year opened. Choose it on the sign-in screen to work in it.');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function setupSister() {
    setErr('');
    try {
      const c = await api<any>('/multi/companies', { method: 'POST', json: sister });
      setSister(null);
      await load();
      setMsg(`Company ${c.name} (${c.code}) opened in billing group ${c.billingGroup}${c.copiedProducts ? ` with ${c.copiedProducts} products` : ''}. Switch to it from the company name in the status bar.`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (!row) return <div className="page">{err || 'Loading…'}</div>;
  return (
    <div className="page narrow-page">
      <h2>Company profile · {row.code}</h2>
      <div className="form-grid">
        {FIELDS.map(([k, label]) => (
          <div key={k} className={`field ${k.startsWith('address') ? 'wide' : ''}`}>
            <label htmlFor={`c-${k}`}>{label}</label>
            <input id={`c-${k}`} disabled={!canEdit} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          </div>
        ))}
        <div className="field">
          <label htmlFor="c-state">State</label>
          <select id="c-state" disabled={!canEdit} value={form.stateCode ?? ''} onChange={(e) => setForm({ ...form, stateCode: e.target.value })}>
            <option value="">—</option>
            {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="c-reg">GST registration</label>
          <select id="c-reg" disabled={!canEdit} value={form.gstRegType ?? ''} onChange={(e) => setForm({ ...form, gstRegType: e.target.value })}>
            <option value="REGULAR">Regular</option>
            <option value="COMPOSITION">Composition</option>
            <option value="UNREGISTERED">Unregistered</option>
          </select>
        </div>
      </div>
      {err && <div className="error" role="alert">{err}</div>}
      {msg && !err && <div className="notice" role="status">{msg}</div>}
      <div className="toolbar">
        <span className="grow" />
        <button className="primary" onClick={save} disabled={!canEdit}>Save profile</button>
      </div>

      <h3>Financial years</h3>
      <table className="grid">
        <thead>
          <tr><th>Year</th><th>From</th><th>To</th><th>Status</th></tr>
        </thead>
        <tbody>
          {row.years.map((y) => (
            <tr key={y.id}>
              <td>{y.name}</td>
              <td>{new Date(y.startDate).toLocaleDateString('en-IN')}</td>
              <td>{new Date(y.endDate).toLocaleDateString('en-IN')}</td>
              <td>{y.isClosed ? 'Closed' : 'Open'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <div className="toolbar">
          <span className="grow" />
          <button onClick={openNextYear}>Open next year</button>
        </div>
      )}

      <h3>Sister companies</h3>
      <p className="muted small">Companies with the same billing group are billed together from Inventory → Multi-company bill (one invoice per company) and switched from the status bar. A new sister company gets this company's tax codes, account groups, ledgers, godowns, areas, reps and price levels.</p>
      {canEdit && !sister && <button onClick={() => setSister({ code: '', name: '', gstin: '', address1: '', city: row.city ?? '', pincode: '', copyProducts: true })}>Set up a sister company…</button>}
      {sister && (
        <div className="panel">
          <div className="form-grid">
            {[['code', 'Code (2–12 letters / digits)'], ['name', 'Name'], ['gstin', 'GSTIN'], ['address1', 'Address'], ['city', 'City'], ['pincode', 'PIN code']].map(([k, label]) => (
              <div key={k} className="field"><label htmlFor={`s-${k}`}>{label}</label><input id={`s-${k}`} value={String(sister[k] ?? '')} onChange={(e) => setSister({ ...sister, [k]: k === 'code' || k === 'gstin' ? e.target.value.toUpperCase() : e.target.value })} /></div>
            ))}
          </div>
          <label className="check"><input type="checkbox" checked={!!sister.copyProducts} onChange={(e) => setSister({ ...sister, copyProducts: e.target.checked })} /> Copy the product master (no stock)</label>
          <div className="toolbar"><button onClick={() => setSister(null)}>Close</button><span className="grow" /><button className="primary" onClick={setupSister}>Open the company</button></div>
        </div>
      )}
    </div>
  );
}
