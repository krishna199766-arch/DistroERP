import { Fragment, useEffect, useState } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';

interface AuditRow { id: number; entity: string; entityId: string; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; at: string; user: string }
interface AuditDoc { total: number; skip: number; users: { id: number; name: string }[]; entities: string[]; rows: AuditRow[] }

const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const show = (v: unknown) => (v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** Fields whose value differs between before and after (all fields when only one side exists). */
function changes(r: AuditRow) {
  const keys = [...new Set([...Object.keys(r.before ?? {}), ...Object.keys(r.after ?? {})])].filter((k) => !['updatedAt', 'createdAt'].includes(k));
  return keys
    .map((k) => ({ k, b: r.before?.[k], a: r.after?.[k] }))
    .filter((x) => !r.before || !r.after || JSON.stringify(x.b) !== JSON.stringify(x.a));
}

/** Change log: who created, changed, cancelled or deleted what, and when, with the values before and after. */
export function AuditPage() {
  const { rightsFor } = useAuth();
  const [f, setF] = useState({ from: '', to: '', userId: '', entity: '', action: '', search: '' });
  const [doc, setDoc] = useState<AuditDoc | null>(null);
  const [skip, setSkip] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      api<AuditDoc>(`/admin/audit?${new URLSearchParams({ ...f, skip: String(skip) })}`).then(setDoc).catch((e) => setError(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [f, skip]);
  if (!rightsFor('security.audit')?.canView) return <div className="page">You don't have access to the change log.</div>;
  const set = (k: keyof typeof f, v: string) => { setSkip(0); setF((x) => ({ ...x, [k]: v })); };
  return (
    <div className="page">
      <div className="form-head"><h2>Change log</h2><span className="grow" />{doc && <span className="muted">{doc.total} entries</span>}</div>
      <div className="filters">
        <label>From <input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To <input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <select aria-label="User" value={f.userId} onChange={(e) => set('userId', e.target.value)}><option value="">All users</option>{doc?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <select aria-label="What" value={f.entity} onChange={(e) => set('entity', e.target.value)}><option value="">Everything</option>{doc?.entities.map((x) => <option key={x}>{x}</option>)}</select>
        <select aria-label="Action" value={f.action} onChange={(e) => set('action', e.target.value)}>
          <option value="">All actions</option>{['CREATE', 'UPDATE', 'CANCEL', 'DELETE', 'CLOSE', 'REOPEN', 'CONVERT', 'RESTORE', 'LOGIN', 'RUN'].map((a) => <option key={a}>{a}</option>)}
        </select>
        <input className="search" placeholder="Record id" value={f.search} onChange={(e) => set('search', e.target.value)} />
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th><th>Action</th><th>Changed</th></tr></thead>
        <tbody>
          {doc?.rows.map((r) => {
            const ch = changes(r);
            return (
              <Fragment key={r.id}>
                <tr onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td className="nowrap">{when(r.at)}</td><td>{r.user}</td><td>{r.entity}</td><td className="muted">{r.entityId}</td>
                  <td><span className={r.action === 'DELETE' || r.action === 'CANCEL' || r.action === 'RESTORE' ? 'bad-text' : ''}>{r.action}</span></td>
                  <td className="muted small">{ch.slice(0, 4).map((x) => x.k).join(', ')}{ch.length > 4 ? ` +${ch.length - 4}` : ''}</td>
                </tr>
                {open === r.id && (
                  <tr className="detail-row">
                    <td colSpan={6}>
                      {ch.length ? (
                        <table className="grid inner">
                          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
                          <tbody>{ch.map((x) => <tr key={x.k}><td>{x.k}</td><td className="muted">{show(x.b)}</td><td>{show(x.a)}</td></tr>)}</tbody>
                        </table>
                      ) : <span className="muted small">No field values recorded.</span>}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {doc && !doc.rows.length && <div className="empty">Nothing in the log for these filters.</div>}
      {doc && doc.total > 100 && (
        <div className="toolbar">
          <button disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - 100))}>← Newer</button>
          <span className="muted small">{skip + 1}–{Math.min(skip + 100, doc.total)} of {doc.total}</span>
          <button disabled={skip + 100 >= doc.total} onClick={() => setSkip(skip + 100)}>Older →</button>
        </div>
      )}
    </div>
  );
}

interface Verify { at: string; ok: boolean; checks: { name: string; ok: boolean; detail: string; items: string[] }[] }

/** Data check: proves the books, documents, stock and bills agree; lists what to fix when they don't. */
export function DataCheckPage() {
  const { rightsFor } = useAuth();
  const [v, setV] = useState<Verify | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = () => { setBusy(true); setError(''); api<Verify>('/admin/verify').then(setV).catch((e) => setError(e.message)).finally(() => setBusy(false)); };
  useEffect(run, []);
  if (!rightsFor('tools.verify')?.canView) return <div className="page">You don't have access to the data check.</div>;
  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <div className="form-head"><h2>Data check</h2><span className="grow" /><button onClick={run} disabled={busy}>{busy ? 'Checking…' : 'Check again'}</button></div>
      <p className="muted small" style={{ marginTop: 0 }}>Run it after importing data, after a restore, or before closing the year. Problems in the books are usually fixed by "Rebuild books" on the trial balance.</p>
      {error && <div className="error">{error}</div>}
      {v && <div className={v.ok ? 'notice' : 'error'} role="status">{v.ok ? '✓ Everything agrees.' : `⚠ ${v.checks.filter((c) => !c.ok).length} check(s) found problems.`}</div>}
      <ul className="checks">
        {v?.checks.map((c) => (
          <li key={c.name} className={c.ok ? 'ok' : 'bad'}>
            <span aria-hidden>{c.ok ? '✓' : '⚠'}</span>
            <div><strong>{c.name}</strong><div className="muted small">{c.detail}</div>{c.items.length > 0 && <ul>{c.items.map((x, i) => <li key={i}>{x}</li>)}</ul>}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Backups { dir: string; keep: number; auto: boolean; files: { name: string; size: number; at: string; auto: boolean }[] }

/** Backups: take one now, download, delete, or restore (system administrator, type RESTORE; a safety copy is taken first). */
export function BackupsPage() {
  const { rightsFor } = useAuth();
  const rights = rightsFor('tools.backup');
  const [b, setB] = useState<Backups | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = () => api<Backups>('/admin/backups').then(setB).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const act = async (label: string, fn: () => Promise<string>) => {
    setBusy(label); setError(''); setNotice('');
    try { setNotice(await fn()); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const download = async (name: string) => {
    const res = await fetch(`/api/admin/backups/${name}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
    if (!res.ok) return setError(`Download failed (${res.status}).`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  if (!rights?.canView) return <div className="page">You don't have access to backups.</div>;
  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <div className="form-head">
        <h2>Backup &amp; restore</h2><span className="grow" />
        {rights.canAdd && <button className="primary" disabled={!!busy} onClick={() => act('backup', async () => { const f = await api<{ name: string; size: number }>('/admin/backups', { method: 'POST', json: { note: 'manual' } }); return `Backup ${f.name} taken (${Math.round(f.size / 1024)} KB).`; })}>{busy === 'backup' ? 'Backing up…' : 'Back up now'}</button>}
      </div>
      {b && <p className="muted small" style={{ marginTop: 0 }}>Saved in <code>{b.dir}</code>. {b.auto ? `A backup is taken automatically once a day; the newest ${b.keep} automatic ones are kept.` : 'Automatic backups are off (BACKUP_AUTO=false).'} Copy them to another disk or cloud drive regularly.</p>}
      {error && <div className="error" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice">{notice}</div>}
      <table className="grid">
        <thead><tr><th>Backup</th><th>Taken</th><th className="right">Size</th><th>Kind</th><th /></tr></thead>
        <tbody>
          {b?.files.map((f) => (
            <tr key={f.name} style={{ cursor: 'default' }}>
              <td className="nowrap">{f.name}</td><td className="nowrap">{when(f.at)}</td><td className="right">{Math.round(f.size / 1024)} KB</td><td className="muted">{f.auto ? 'automatic' : f.name.includes('before-restore') ? 'safety copy' : 'manual'}</td>
              <td className="right nowrap">
                <button className="link" onClick={() => download(f.name)}>Download</button>
                {rights.canEdit && (
                  <button className="link danger" disabled={!!busy} onClick={() => {
                    const typed = window.prompt(`Restore ${f.name}?\n\nEverything entered after ${when(f.at)} will be replaced by this backup. A safety copy of the current data is taken first.\n\nType RESTORE to continue:`);
                    if (typed === null) return;
                    act('restore', async () => { const r = await api<{ safetyBackup: string }>(`/admin/backups/${f.name}/restore`, { method: 'POST', json: { confirm: typed } }); return `Restored ${f.name}. Current data before the restore was saved as ${r.safetyBackup}. Everyone should sign in again.`; });
                  }}>Restore</button>
                )}
                {rights.canDelete && <button className="link danger" disabled={!!busy} onClick={() => window.confirm(`Delete backup ${f.name}? This cannot be undone.`) && act('delete', async () => { await api(`/admin/backups/${f.name}`, { method: 'DELETE' }); return `Deleted ${f.name}.`; })}>Delete</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {b && !b.files.length && <div className="empty">No backups yet. Take one now.</div>}
    </div>
  );
}
