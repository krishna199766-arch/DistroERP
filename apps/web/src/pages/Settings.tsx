import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

interface SettingRow {
  key: string;
  section: string;
  page: string;
  label: string;
  type: 'BOOL' | 'INT' | 'DECIMAL' | 'TEXT' | 'LIST';
  options: string | null;
  defaultValue: string;
  help: string | null;
  example: string | null;
  sideEffects: string | null;
  value: string;
  source: string;
}

/** Business configuration: sections on the left, searchable settings grid, help panel underneath. */
export default function SettingsPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('tools.settings')?.canEdit;
  const [rows, setRows] = useState<SettingRow[]>([]);
  const [page, setPage] = useState<string>('');
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState<SettingRow | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () =>
    api<SettingRow[]>('/settings').then((r) => {
      setRows(r);
      setDraft({});
      if (!page && r[0]) setPage(`${r[0].section}|${r[0].page}`);
    });
  useEffect(() => {
    load().catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sections = useMemo(() => {
    const map = new Map<string, Set<string>>();
    rows.forEach((r) => map.set(r.section, (map.get(r.section) ?? new Set()).add(r.page)));
    return [...map.entries()].map(([s, pages]) => ({ section: s, pages: [...pages] }));
  }, [rows]);

  const visible = q.trim()
    ? rows.filter((r) => `${r.label} ${r.help ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    : rows.filter((r) => `${r.section}|${r.page}` === page);

  const changed = Object.entries(draft).filter(([k, v]) => rows.find((r) => r.key === k)?.value !== v);
  const valueOf = (r: SettingRow) => draft[r.key] ?? r.value;

  async function saveAll() {
    setErr('');
    try {
      for (const [key, value] of changed) await api(`/settings/${key}`, { method: 'PUT', json: { value } });
      setMsg(`${changed.length} setting${changed.length === 1 ? '' : 's'} saved.`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="settings">
      <aside className="settings-nav">
        {sections.map((s) => (
          <div key={s.section}>
            <h4>{s.section}</h4>
            {s.pages.map((p) => (
              <button
                key={p}
                className={!q && page === `${s.section}|${p}` ? 'on' : ''}
                onClick={() => {
                  setQ('');
                  setPage(`${s.section}|${p}`);
                }}
              >
                {p}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <section className="settings-main">
        <div className="form-head">
          <h2>{q ? `Search: "${q}"` : page.split('|')[1]}</h2>
          <input className="search narrow" placeholder="Search all settings" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <table className="grid settings-grid">
          <thead>
            <tr>
              <th style={{ width: 40 }}>#</th>
              <th>Setting</th>
              <th style={{ width: 200 }}>Value</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <tr key={r.key} className={focus?.key === r.key ? 'sel' : ''} onClick={() => setFocus(r)}>
                <td className="muted">{i + 1}</td>
                <td>
                  {r.label}
                  {draft[r.key] !== undefined && draft[r.key] !== r.value && <span className="changed"> • changed</span>}
                </td>
                <td>
                  {r.type === 'BOOL' ? (
                    <input
                      type="checkbox"
                      aria-label={r.label}
                      disabled={!canEdit}
                      checked={valueOf(r) === 'true'}
                      onFocus={() => setFocus(r)}
                      onChange={(e) => setDraft({ ...draft, [r.key]: String(e.target.checked) })}
                    />
                  ) : r.type === 'LIST' ? (
                    <select aria-label={r.label} disabled={!canEdit} value={valueOf(r)} onFocus={() => setFocus(r)} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}>
                      {r.options?.split(',').map((o) => <option key={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      aria-label={r.label}
                      className={r.type === 'TEXT' ? '' : 'num'}
                      disabled={!canEdit}
                      value={valueOf(r)}
                      onFocus={() => setFocus(r)}
                      onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && <div className="empty">No settings match.</div>}

        <div className="help-panel">
          {focus ? (
            <>
              <strong>{focus.label}</strong>
              <p>{focus.help ?? 'No help text yet.'}</p>
              {focus.example && <p><em>Example:</em> {focus.example}</p>}
              {focus.sideEffects && <p><em>Side effects:</em> {focus.sideEffects}</p>}
              <p className="muted small">Default: {focus.defaultValue} · Current value comes from: {focus.source.toLowerCase()}</p>
            </>
          ) : (
            <span className="muted">Select a setting to see what it does.</span>
          )}
        </div>
        {err && <div className="error" role="alert">{err}</div>}
        {msg && !err && <div className="notice" role="status">{msg}</div>}
        <div className="toolbar">
          <span className="muted small">{canEdit ? `${changed.length} unsaved change${changed.length === 1 ? '' : 's'}` : 'Read only: you cannot change settings.'}</span>
          <span className="grow" />
          <button onClick={() => setDraft({})} disabled={!changed.length}>Discard</button>
          <button className="primary" onClick={saveAll} disabled={!canEdit || !changed.length}>Save changes</button>
        </div>
      </section>
    </div>
  );
}
