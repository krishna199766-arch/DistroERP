import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { SCREENS, UiField } from './screens';
import { dateFmt } from '../format';

type Row = Record<string, any>;
type Mode = 'view' | 'new' | 'edit';
interface LookupItem { id: number; label: string; code: string | null }

const get = (row: Row, path: string) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), row as any);
/** List cell text: dates as dd/mm/yyyy, yes/no for flags. */
const showValue = (v: unknown) => {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T00:00:00/.test(v)) return dateFmt(v);
  return String(v);
};

/** Turn an API row into form values (dates → yyyy-mm-dd, decimals stay strings). */
function toForm(row: Row, fields: UiField[]): Row {
  const out: Row = { id: row.id };
  for (const f of fields) {
    const v = row[f.name];
    out[f.name] = f.type === 'date' && v ? String(v).slice(0, 10) : f.type === 'password' ? '' : f.type === 'slabs' ? (Array.isArray(v) ? v : []) : v ?? (f.type === 'check' ? false : '');
  }
  return out;
}

/**
 * One screen for every master: searchable list on the left, tabbed form on the right,
 * F3 New · F4 Modify · F5 Delete · F6 Save · F7 Cancel.
 */
export default function MasterScreen() {
  const { entity = '' } = useParams();
  const screen = SCREENS[entity];
  const { rightsFor } = useAuth();
  const rights = screen ? rightsFor(screen.menuKey) : null;
  const allFields = useMemo(() => screen?.tabs.flatMap((t) => t.fields) ?? [], [screen]);

  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState<Row>({});
  const [saved, setSaved] = useState<Row>({});
  const [mode, setMode] = useState<Mode>('view');
  const [tab, setTab] = useState(0);
  const [lookups, setLookups] = useState<Record<string, LookupItem[]>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const firstInput = useRef<HTMLInputElement | null>(null);

  const dirty = mode !== 'view' && JSON.stringify(form) !== JSON.stringify(saved);

  const load = useCallback(
    async (search = q) => {
      if (!screen) return;
      try {
        const res = await api<{ rows: Row[]; total: number }>(`/masters/${entity}?q=${encodeURIComponent(search)}`);
        setRows(res.rows);
        setTotal(res.total);
        return res.rows;
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [entity, screen, q],
  );

  // Reset when switching master
  useEffect(() => {
    setQ('');
    setSelectedId(null);
    setForm({});
    setSaved({});
    setMode('view');
    setTab(0);
    setError('');
    setNotice('');
    if (!screen) return;
    load('').then((r) => r?.[0] && select(r[0], true));
    const needed = [...new Set(allFields.filter((f) => f.lookup).map((f) => f.lookup!))];
    Promise.all(needed.map((l) => api<LookupItem[]>(`/masters/${l}/lookup`).then((items) => [l, items] as const))).then((pairs) =>
      setLookups(Object.fromEntries(pairs)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => load(q), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  function select(row: Row, force = false) {
    if (!force && dirty && !window.confirm('You have unsaved changes. Discard them?')) return;
    const f = toForm(row, allFields);
    setSelectedId(row.id);
    setForm(f);
    setSaved(f);
    setMode('view');
    setError('');
  }

  const startNew = () => {
    if (!rights?.canAdd) return;
    if (dirty && !window.confirm('You have unsaved changes. Discard them?')) return;
    const blank = toForm({ ...screen.defaults }, allFields);
    delete blank.id;
    setForm(blank);
    setSaved(blank);
    setSelectedId(null);
    setMode('new');
    setTab(0);
    setError('');
    setNotice('');
    setTimeout(() => firstInput.current?.focus(), 0);
  };

  const startEdit = () => {
    if (!rights?.canEdit || selectedId == null) return;
    setMode('edit');
    setNotice('');
    setTimeout(() => firstInput.current?.focus(), 0);
  };

  const cancel = () => {
    if (mode === 'view') return;
    if (dirty && !window.confirm('Discard your changes?')) return;
    const current = rows.find((r) => r.id === selectedId);
    if (current) select(current, true);
    else {
      setForm({});
      setMode('view');
    }
    setError('');
  };

  const save = async () => {
    if (mode === 'view' || busy) return;
    const missing = allFields.filter((f) => f.required && (form[f.name] === '' || form[f.name] == null) && !(f.type === 'password' && mode === 'edit'));
    if (missing.length) {
      // Jump to the tab holding the first missing field, unless the current tab already has one.
      const tabOf = (name: string) => screen.tabs.findIndex((t) => t.fields.some((f) => f.name === name));
      if (!missing.some((m) => tabOf(m.name) === tab)) setTab(tabOf(missing[0].name));
      const where = (m: UiField) => (screen.tabs.length > 1 ? ` (${screen.tabs[tabOf(m.name)].label} tab)` : '');
      return setError(`Please fill in: ${missing.map((m) => m.label + where(m)).join(', ')}`);
    }
    setBusy(true);
    setError('');
    try {
      const body: Row = {};
      for (const f of allFields) {
        if (f.type === 'password' && !form[f.name]) continue;
        body[f.name] = form[f.name];
      }
      const row = mode === 'new'
        ? await api<Row>(`/masters/${entity}`, { method: 'POST', json: body })
        : await api<Row>(`/masters/${entity}/${selectedId}`, { method: 'PUT', json: body });
      await load();
      select(row, true);
      setNotice(`${screen.title} ${mode === 'new' ? 'created' : 'saved'}: ${row.name ?? row.fullName ?? row.username ?? ''}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!rights?.canDelete || selectedId == null || mode !== 'view') return;
    const name = form.name ?? form.fullName ?? form.username ?? 'this record';
    if (!window.confirm(`Delete ${screen.title.toLowerCase()} "${name}"? This cannot be undone.`)) return;
    try {
      await api(`/masters/${entity}/${selectedId}`, { method: 'DELETE' });
      const list = await load();
      setNotice(`Deleted "${name}".`);
      if (list?.[0]) select(list[0], true);
      else {
        setForm({});
        setSelectedId(null);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // F-keys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, () => void> = { F3: startNew, F4: startEdit, F5: remove, F6: save, F7: cancel };
      const fn = map[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Warn before leaving the page with unsaved changes
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  if (!screen) return <div className="page">Unknown screen.</div>;
  if (!rights?.canView) return <div className="page">You don't have access to {screen.title.toLowerCase()}s.</div>;

  const readOnly = mode === 'view';
  const index = rows.findIndex((r) => r.id === selectedId);
  const set = (name: string, value: unknown) => setForm((f) => ({ ...f, [name]: value }));
  let firstAssigned = false;

  const renderField = (f: UiField) => {
    const id = `f-${f.name}`;
    const ref = !firstAssigned && !readOnly && f.type !== 'check' ? ((firstAssigned = true), firstInput) : undefined;
    const common = { id, disabled: readOnly, 'aria-required': f.required };
    let input;
    switch (f.type) {
      case 'check':
        return (
          <label key={f.name} className="check">
            <input type="checkbox" {...common} checked={!!form[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
            {f.label}
          </label>
        );
      case 'select':
        input = (
          <select {...common} value={form[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}>
            {!f.required && <option value="">—</option>}
            {f.options!.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        );
        break;
      case 'slabs': {
        // Scheme slabs: from N units, free quantity (free schemes) or discount % (discount schemes).
        const rowsOf: Row[] = Array.isArray(form[f.name]) ? form[f.name] : [];
        const free = form.type !== 'DISCOUNT';
        const put = (next: Row[]) => set(f.name, next);
        input = (
          <div className="slabs">
            {rowsOf.length > 0 && (
              <table className="grid inner">
                <thead><tr><th className="right">From qty</th><th className="right">{free ? 'Free qty' : 'Discount %'}</th><th /></tr></thead>
                <tbody>
                  {rowsOf.map((s, i) => (
                    <tr key={i}>
                      <td><input className="num" inputMode="decimal" disabled={readOnly} aria-label={`Slab ${i + 1} from quantity`} value={s.minQty ?? ''} onChange={(e) => put(rowsOf.map((x, j) => (j === i ? { ...x, minQty: e.target.value } : x)))} /></td>
                      <td>
                        <input className="num" inputMode="decimal" disabled={readOnly} aria-label={`Slab ${i + 1} ${free ? 'free quantity' : 'discount'}`}
                          value={(free ? s.freeQty : s.discPct) ?? ''}
                          onChange={(e) => put(rowsOf.map((x, j) => (j === i ? { ...x, [free ? 'freeQty' : 'discPct']: e.target.value } : x)))} />
                      </td>
                      <td>{!readOnly && <button type="button" className="link" aria-label={`Remove slab ${i + 1}`} onClick={() => put(rowsOf.filter((_, j) => j !== i))}>✕</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!readOnly && <button type="button" className="link" onClick={() => put([...rowsOf, { minQty: '', [free ? 'freeQty' : 'discPct']: '' }])}>+ Add slab</button>}
            {readOnly && !rowsOf.length && <span className="muted small">No slabs (single buy/free or discount above)</span>}
          </div>
        );
        break;
      }
      case 'lookup':
        input = (
          <select {...common} value={form[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">{f.required ? 'Select…' : '—'}</option>
            {(lookups[f.lookup!] ?? [])
              .filter((o) => !(entity === f.lookup && o.id === selectedId))
              .map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
          </select>
        );
        break;
      default:
        input = (
          <input
            {...common}
            ref={ref}
            type={f.type === 'date' ? 'date' : f.type === 'password' ? 'password' : 'text'}
            inputMode={f.type === 'number' ? 'numeric' : f.type === 'decimal' ? 'decimal' : undefined}
            className={f.type === 'number' || f.type === 'decimal' ? 'num' : undefined}
            placeholder={readOnly ? '' : f.placeholder}
            autoComplete={f.type === 'password' ? 'new-password' : 'off'}
            value={form[f.name] ?? ''}
            onChange={(e) => set(f.name, e.target.value)}
          />
        );
    }
    return (
      <div key={f.name} className={`field ${f.wide ? 'wide' : ''}`}>
        <label htmlFor={id}>
          {f.label}
          {f.required && <span className="req" aria-hidden> *</span>}
        </label>
        {input}
        {f.hint && !readOnly && <small className="muted">{f.hint}</small>}
      </div>
    );
  };

  return (
    <div className="master">
      <section className="master-list">
        <input className="search" placeholder={`Search ${screen.title.toLowerCase()}s…`} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="list-scroll">
          <table className="grid">
            <thead>
              <tr>{screen.list.map((c) => <th key={c.key} className={c.align}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.id === selectedId ? 'sel' : r.isActive === false ? 'inactive' : ''} onClick={() => select(r)}>
                  {screen.list.map((c) => (
                    <td key={c.key} className={c.align}>{c.format ? c.format(r) : showValue(get(r, c.path ?? c.key))}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <div className="empty">
              {q ? `No ${screen.title.toLowerCase()}s match "${q}".` : `No ${screen.title.toLowerCase()}s yet.`}
              {rights.canAdd && !q && <button className="link" onClick={startNew}>Create the first one (F3)</button>}
            </div>
          )}
        </div>
        <div className="list-foot muted small">{index >= 0 ? `Record ${index + 1} of ${total}` : `${total} records`}</div>
      </section>

      <section className="master-form">
        <div className="form-head">
          <h2>{mode === 'new' ? `New ${screen.title.toLowerCase()}` : form.name ?? form.fullName ?? screen.title}</h2>
          <span className={`mode mode-${mode}`}>{mode === 'view' ? 'View' : mode === 'new' ? 'New' : 'Editing'}</span>
        </div>
        <div className="tabs" role="tablist">
          {screen.tabs.map((t, i) => (
            <button key={t.label} role="tab" aria-selected={tab === i} className={tab === i ? 'on' : ''} onClick={() => setTab(i)}>
              {t.label}
            </button>
          ))}
        </div>
        {selectedId == null && mode === 'view' ? (
          <div className="empty">Select a {screen.title.toLowerCase()} on the left{rights.canAdd ? ', or press F3 to create one' : ''}.</div>
        ) : (
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {screen.tabs[tab].fields.map(renderField)}
            <button type="submit" hidden />
          </form>
        )}
        {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
        {notice && !error && <div className="notice" role="status">{notice}</div>}

        <div className="toolbar">
          <button onClick={startNew} disabled={!rights.canAdd || mode !== 'view'}><kbd>F3</kbd> New</button>
          <button onClick={startEdit} disabled={!rights.canEdit || mode !== 'view' || selectedId == null}><kbd>F4</kbd> Modify</button>
          <button onClick={remove} disabled={!rights.canDelete || mode !== 'view' || selectedId == null}><kbd>F5</kbd> Delete</button>
          <span className="grow" />
          <button className="primary" onClick={save} disabled={mode === 'view' || busy}><kbd>F6</kbd> {busy ? 'Saving…' : 'Save'}</button>
          <button onClick={cancel} disabled={mode === 'view'}><kbd>F7</kbd> Cancel</button>
        </div>
      </section>
    </div>
  );
}
