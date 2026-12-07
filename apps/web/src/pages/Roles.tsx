import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

interface Role { id: number; name: string; description: string | null; isSystem: boolean }
interface Right { menuId: number; key: string; label: string; parentKey: string | null; canView: boolean; canAdd: boolean; canEdit: boolean; canDelete: boolean; canPrint: boolean }
const OPS = ['canView', 'canAdd', 'canEdit', 'canDelete', 'canPrint'] as const;
const OP_LABEL = { canView: 'View', canAdd: 'Add', canEdit: 'Edit', canDelete: 'Delete', canPrint: 'Print' };

/** Roles on the left; a grid of menus × rights on the right. */
export default function RolesPage() {
  const { rightsFor } = useAuth();
  const my = rightsFor('security.roles');
  const [roles, setRoles] = useState<Role[]>([]);
  const [roleId, setRoleId] = useState<number | null>(null);
  const [rows, setRows] = useState<Right[]>([]);
  const [original, setOriginal] = useState('');
  const [newName, setNewName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadRoles = () =>
    api<{ rows: Role[] }>('/masters/roles').then((r) => {
      setRoles(r.rows);
      return r.rows;
    });

  useEffect(() => {
    loadRoles().then((r) => r[0] && setRoleId(r[0].id)).catch((e) => setErr(e.message));
  }, []);

  useEffect(() => {
    if (roleId == null) return;
    setMsg('');
    api<{ rows: Right[] }>(`/roles/${roleId}/rights`).then((r) => {
      setRows(r.rows);
      setOriginal(JSON.stringify(r.rows));
    });
  }, [roleId]);

  const role = roles.find((r) => r.id === roleId);
  const locked = !my?.canEdit || !!role?.isSystem;
  const dirty = JSON.stringify(rows) !== original;

  const toggle = (menuId: number, op: (typeof OPS)[number]) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.menuId !== menuId) return r;
        const next = { ...r, [op]: !r[op] };
        if (op !== 'canView' && next[op]) next.canView = true; // any right implies view
        if (op === 'canView' && !next.canView) OPS.forEach((o) => (next[o] = false));
        return next;
      }),
    );

  async function save() {
    setErr('');
    try {
      await api(`/roles/${roleId}/rights`, { method: 'PUT', json: { rows } });
      setOriginal(JSON.stringify(rows));
      setMsg('Rights saved. Users with this role see the change at their next sign-in.');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function addRole() {
    if (!newName.trim()) return;
    try {
      const r = await api<Role>('/masters/roles', { method: 'POST', json: { name: newName.trim() } });
      setNewName('');
      await loadRoles();
      setRoleId(r.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="master">
      <section className="master-list">
        <h3 className="pad">Roles</h3>
        <div className="list-scroll">
          {roles.map((r) => (
            <button key={r.id} className={`side-link ${r.id === roleId ? 'here' : ''}`} onClick={() => (!dirty || window.confirm('Discard unsaved rights?')) && setRoleId(r.id)}>
              {r.name}
              {r.isSystem && <span className="muted small"> · all rights</span>}
            </button>
          ))}
        </div>
        {my?.canAdd && (
          <div className="pad row">
            <input placeholder="New role name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addRole()} />
            <button onClick={addRole} disabled={!newName.trim()}>Add</button>
          </div>
        )}
      </section>
      <section className="master-form">
        <div className="form-head">
          <h2>{role?.name ?? 'Role'}</h2>
          {role?.isSystem && <span className="mode">System role: always has every right</span>}
        </div>
        <div className="list-scroll">
          <table className="grid">
            <thead>
              <tr>
                <th>Menu</th>
                {OPS.map((o) => <th key={o} className="center-col">{OP_LABEL[o]}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.menuId}>
                  <td>
                    <span className="muted small">{r.parentKey} · </span>
                    {r.label}
                  </td>
                  {OPS.map((o) => (
                    <td key={o} className="center-col">
                      <input
                        type="checkbox"
                        aria-label={`${OP_LABEL[o]} ${r.label}`}
                        disabled={locked}
                        checked={role?.isSystem ? true : r[o]}
                        onChange={() => toggle(r.menuId, o)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {err && <div className="error" role="alert">{err}</div>}
        {msg && !err && <div className="notice" role="status">{msg}</div>}
        <div className="toolbar">
          <span className="grow" />
          <button onClick={() => setRows(JSON.parse(original))} disabled={!dirty}>Discard</button>
          <button className="primary" onClick={save} disabled={locked || !dirty}>Save rights</button>
        </div>
      </section>
    </div>
  );
}
