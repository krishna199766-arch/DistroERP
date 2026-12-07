import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, qtyFmt, todayIso } from '../format';
import TypeAhead from '../components/TypeAhead';
import { DOC_ROUTE } from '../books/common';

type ColType = 'text' | 'date' | 'qty' | 'money' | 'pct' | 'int';
interface Col { key: string; label: string; type: ColType; total?: boolean; hidden?: boolean; link?: { idKey: string; type?: string; typeKey?: string }; ratio?: { num: string; den: string } }
type Row = Record<string, string | number | null>;
export interface ReportMeta { key: string; title: string; section: string; description: string; filters: string[]; groupBy: { key: string; label: string }[]; defaultGroup?: string; menuKey: string }
interface ReportResult extends ReportMeta { columns: Col[]; rows: Row[] }
interface Pick { id: number; name: string; code?: string }
interface Lookups { customers: Pick[]; suppliers: Pick[]; products: Pick[]; categories: Pick[]; manufacturers: Pick[]; godowns: Pick[] }

let lookupCache: Promise<Lookups> | null = null;
const getLookups = () => (lookupCache ??= api<Lookups>('/reports/lookups').catch((e) => { lookupCache = null; throw e; }));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const isNum = (t: ColType) => t === 'money' || t === 'qty' || t === 'int' || t === 'pct';

function fmt(c: Col, v: unknown) {
  if (v == null || v === '') return '';
  switch (c.type) {
    case 'money': return money(v as number);
    case 'qty': return qtyFmt(v as number);
    case 'int': return String(v);
    case 'pct': return `${Number(v).toFixed(1)}%`;
    case 'date': return dateFmt(String(v));
    default: {
      const s = String(v);
      return /^\d{4}-\d{2}$/.test(s) ? `${MONTHS[Number(s.slice(5)) - 1]} ${s.slice(0, 4)}` : s;
    }
  }
}

/** Sum the total columns of some rows and work out ratio columns (e.g. margin %). */
function totalsOf(rows: Row[], cols: Col[]): Row {
  const t: Row = {};
  for (const c of cols) if (c.total) t[c.key] = Math.round(rows.reduce((s, r) => s + num(r[c.key]), 0) * 1000) / 1000;
  for (const c of cols) if (c.ratio) t[c.key] = num(t[c.ratio.den]) ? (num(t[c.ratio.num]) / num(t[c.ratio.den])) * 100 : null;
  return t;
}
const withRatios = (r: Row, cols: Col[]): Row => {
  const out = { ...r };
  for (const c of cols) if (c.ratio) out[c.key] = num(r[c.ratio.den]) ? (num(r[c.ratio.num]) / num(r[c.ratio.den])) * 100 : null;
  return out;
};

function linkFor(c: Col, r: Row): string | null {
  if (!c.link) return null;
  const id = r[c.link.idKey];
  const type = c.link.type ?? (c.link.typeKey ? String(r[c.link.typeKey] ?? '') : '');
  if (id == null || !type) return null;
  if (type === 'PRODUCT') return `/reports/stock-ledger?productId=${id}`;
  return DOC_ROUTE[type] ? `${DOC_ROUTE[type]}/${id}` : null;
}

/** Group heading: formatted like its column; blanks as "(blank)". */
const groupLabel = (c: Col, v: string) => (v === '(blank)' ? v : fmt(c, v));

function csvEscape(s: string) {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Any report from the report engine: filters (kept in the URL so links and refresh keep them), group-by with
 * subtotals, summary/detail view, totals, sort by column, links to documents, Excel (CSV) export and print.
 */
export default function ReportPage() {
  const { key = '' } = useParams();
  const { session, rightsFor } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [res, setRes] = useState<ReportResult | null>(null);
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const yearStart = isoDay(session!.year.startDate);
  const yearEnd = isoDay(session!.year.endDate);
  const today = todayIso() > yearEnd ? yearEnd : todayIso();
  const p = (k: string, d = '') => params.get(k) ?? d;
  const from = p('from', yearStart);
  const to = p('to', today);
  const asOf = p('asOf', today);
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v == null || v === '' ? next.delete(k) : next.set(k, v));
    setParams(next, { replace: true });
  };

  useEffect(() => { getLookups().then(setLookups).catch(() => {}); }, []);
  useEffect(() => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams(params);
    if (!qs.get('from')) qs.set('from', from);
    if (!qs.get('to')) qs.set('to', to);
    if (!qs.get('asOf')) qs.set('asOf', asOf);
    qs.delete('group');
    qs.delete('view');
    const t = setTimeout(() => {
      api<ReportResult>(`/reports/${key}?${qs}`)
        .then((r) => { setRes(r); setOpen({}); })
        .catch((e) => { setRes(null); setError(e.message); })
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, params.toString()]);
  useEffect(() => setSort(null), [key]);

  const cols = useMemo(() => (res?.columns ?? []).filter((c) => !c.hidden), [res]);
  const allCols = res?.columns ?? [];
  const group = res ? (params.has('group') ? p('group') : (res.defaultGroup ?? '')) : '';
  const groupCol = allCols.find((c) => c.key === group);
  const summary = group ? p('view', 'summary') === 'summary' : false;
  const rows = useMemo(() => (res?.rows ?? []).map((r) => withRatios(r, allCols)), [res, allCols]);
  const primary = allCols.find((c) => c.total && c.type === 'money')?.key;

  const sortRows = (rs: Row[]) => {
    if (!sort) return rs;
    return [...rs].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      const c = typeof x === 'number' || typeof y === 'number' ? num(x) - num(y) : String(x ?? '').localeCompare(String(y ?? ''));
      return c * sort.dir;
    });
  };

  const groups = useMemo(() => {
    if (!groupCol) return [];
    const m = new Map<string, Row[]>();
    for (const r of rows) {
      const g = String(r[groupCol.key] ?? '') || '(blank)';
      m.set(g, [...(m.get(g) ?? []), r]);
    }
    const list = [...m.entries()].map(([label, rs]) => ({ label, rows: rs, totals: totalsOf(rs, allCols) }));
    const chrono = groupCol.type === 'date' || groupCol.key.toLowerCase().includes('month');
    if (sort) {
      const sk = sort.key;
      list.sort((a, b) => (sk === groupCol.key ? a.label.localeCompare(b.label) : num(a.totals[sk]) - num(b.totals[sk])) * sort.dir);
    } else if (chrono) list.sort((a, b) => a.label.localeCompare(b.label));
    else if (primary) list.sort((a, b) => num(b.totals[primary]) - num(a.totals[primary]));
    return list;
  }, [rows, groupCol, allCols, sort, primary]);

  const grand = useMemo(() => totalsOf(rows, allCols), [rows, allCols]);

  const exportCsv = () => {
    if (!res) return;
    const head = [...(groupCol && !groupCol.hidden ? [] : groupCol ? [groupCol.label] : []), ...cols.map((c) => c.label)];
    const line = (r: Row) => [...(groupCol?.hidden ? [String(r[groupCol.key] ?? '')] : []), ...cols.map((c) => (isNum(c.type) ? (r[c.key] == null ? '' : String(c.type === 'pct' ? Number(r[c.key]).toFixed(1) : r[c.key])) : fmt(c, r[c.key])))];
    const body = (groupCol ? groups.flatMap((g) => sortRows(g.rows)) : sortRows(rows)).map(line);
    const tot = [...(groupCol?.hidden ? ['Total'] : []), ...cols.map((c, i) => (c.total || c.ratio ? (grand[c.key] == null ? '' : String(c.type === 'pct' ? Number(grand[c.key]).toFixed(1) : grand[c.key])) : i === 0 && !groupCol?.hidden ? 'Total' : ''))];
    const csv = [head, ...body, tot].map((r) => r.map((x) => csvEscape(x)).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${res.key}-${res.filters.includes('asOf') ? asOf : `${from}_to_${to}`}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!rightsFor(`reports.${key}`)?.canView) return <div className="page">You don't have access to this report.</div>;

  const has = (f: string) => !!res?.filters.includes(f);
  const pickFilter = (label: string, k: string, items: Pick[] | undefined) => (
    <div className="field" style={{ minWidth: 220 }}>
      <span className="flabel">{label}</span>
      <div style={{ display: 'flex', gap: 4 }}>
        <TypeAhead
          items={items ?? []}
          value={p(k) ? Number(p(k)) : null}
          getId={(x) => x.id}
          getLabel={(x) => x.name}
          getSearch={(x) => x.code ?? ''}
          placeholder="All"
          inputProps={{ 'aria-label': label }}
          onPick={(x) => set({ [k]: String(x.id) })}
        />
        {p(k) && <button className="link" aria-label={`Clear ${label}`} onClick={() => set({ [k]: null })}>✕</button>}
      </div>
    </div>
  );
  const selectFilter = (label: string, k: string, items: Pick[] | undefined) => (
    <label className="field">
      <span className="flabel">{label}</span>
      <select value={p(k)} onChange={(e) => set({ [k]: e.target.value || null })}>
        <option value="">All</option>
        {(items ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </label>
  );
  const headerCell = (c: Col) => (
    <th key={c.key} className={isNum(c.type) ? 'right' : ''} onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: isNum(c.type) ? -1 : 1 }))} style={{ cursor: 'pointer' }} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  );
  const cell = (c: Col, r: Row) => {
    const to2 = linkFor(c, r);
    const v = fmt(c, r[c.key]);
    const neg = isNum(c.type) && num(r[c.key]) < 0;
    return <td key={c.key} className={`${isNum(c.type) ? 'right' : ''} ${neg ? 'bad-text' : ''}`}>{to2 ? <Link to={to2}>{v}</Link> : v}</td>;
  };
  const totalCells = (t: Row, label: React.ReactNode) =>
    cols.map((c, i) => (
      <td key={c.key} className={isNum(c.type) ? 'right' : ''}>
        {i === 0 ? label : c.total || c.ratio ? <strong>{fmt(c, t[c.key])}</strong> : ''}
      </td>
    ));

  return (
    <div className="page report-page">
      <div className="form-head">
        <Link to="/reports" className="no-print">← Reports</Link>
        <h2>{res?.title ?? 'Report'}</h2>
        <span className="grow" />
        <span className="no-print" style={{ display: 'flex', gap: 6 }}>
          <button onClick={exportCsv} disabled={!res || !rows.length}>Excel (CSV)</button>
          <button onClick={() => window.print()} disabled={!res}>Print</button>
        </span>
      </div>
      {res && <p className="muted small no-print" style={{ margin: '0 0 8px' }}>{res.description}</p>}
      <p className="print-only small">
        {session!.company.name} · {has('asOf') ? `as on ${dateFmt(asOf)}` : `${dateFmt(from)} to ${dateFmt(to)}`}
      </p>

      {res && (
        <div className="report-filters no-print">
          {has('period') && (<>
            <label className="field"><span className="flabel">From</span><input type="date" value={from} onChange={(e) => set({ from: e.target.value })} /></label>
            <label className="field"><span className="flabel">To</span><input type="date" value={to} onChange={(e) => set({ to: e.target.value })} /></label>
          </>)}
          {has('asOf') && <label className="field"><span className="flabel">As on</span><input type="date" value={asOf} onChange={(e) => set({ asOf: e.target.value })} /></label>}
          {has('customer') && pickFilter('Customer', 'partyId', lookups?.customers)}
          {has('supplier') && pickFilter('Supplier', 'partyId', lookups?.suppliers)}
          {has('product') && pickFilter('Product', 'productId', lookups?.products)}
          {has('category') && selectFilter('Category', 'categoryId', lookups?.categories)}
          {has('manufacturer') && selectFilter('Manufacturer', 'manufacturerId', lookups?.manufacturers)}
          {has('godown') && selectFilter('Godown', 'godownId', lookups?.godowns)}
          {has('expiryDays') && (
            <label className="field">
              <span className="flabel">Expiring within</span>
              <select value={p('expiryDays')} onChange={(e) => set({ expiryDays: e.target.value || null })}>
                <option value="">Any time (all stock)</option>
                <option value="0">Already expired</option>
                <option value="30">30 days</option>
                <option value="60">60 days</option>
                <option value="90">90 days</option>
                <option value="180">180 days</option>
              </select>
            </label>
          )}
          {has('includeReturns') && <label className="check"><input type="checkbox" checked={p('includeReturns') !== 'false'} onChange={(e) => set({ includeReturns: e.target.checked ? null : 'false' })} /> Less returns</label>}
          {has('includeZero') && <label className="check"><input type="checkbox" checked={p('includeZero') === 'true'} onChange={(e) => set({ includeZero: e.target.checked ? 'true' : null })} /> Show products with no stock</label>}
          {res.groupBy.length > 0 && (
            <label className="field">
              <span className="flabel">Group by</span>
              <select value={group} onChange={(e) => set({ group: e.target.value })}>
                <option value="">No grouping</option>
                {res.groupBy.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
              </select>
            </label>
          )}
          {group && (
            <div className="field">
              <span className="flabel">Show</span>
              <div className="seg" role="radiogroup" aria-label="Show">
                <button type="button" role="radio" aria-checked={summary} className={summary ? 'on' : ''} onClick={() => set({ view: null })}>Summary</button>
                <button type="button" role="radio" aria-checked={!summary} className={!summary ? 'on' : ''} onClick={() => set({ view: 'detail' })}>Details</button>
              </div>
            </div>
          )}
          {[...params.keys()].some((k) => k !== 'group' && k !== 'view') && <button className="link" onClick={() => setParams(params.has('group') ? { group: p('group') } : {}, { replace: true })}>Reset filters</button>}
        </div>
      )}

      {error && <div className="error" role="alert">{error}</div>}
      {res && (
        <div className="report-scroll">
          <table className="grid report">
            <thead>
              <tr>
                {groupCol && summary ? (<>
                  <th onClick={() => setSort((s) => (s?.key === groupCol.key ? null : { key: groupCol.key, dir: 1 }))} style={{ cursor: 'pointer' }}>{groupCol.label}</th>
                  <th className="right">Rows</th>
                  {cols.filter((c) => c.total || c.ratio).map(headerCell)}
                </>) : cols.map(headerCell)}
              </tr>
            </thead>
            <tbody>
              {groupCol && summary && groups.map((g) => (
                <Fragment key={g.label}>
                  <tr className="group-row" onClick={() => setOpen((o) => ({ ...o, [g.label]: !o[g.label] }))}>
                    <td><span aria-hidden>{open[g.label] ? '▾' : '▸'}</span> <strong>{groupLabel(groupCol, g.label)}</strong></td>
                    <td className="right muted">{g.rows.length}</td>
                    {cols.filter((c) => c.total || c.ratio).map((c) => <td key={c.key} className={`right ${num(g.totals[c.key]) < 0 ? 'bad-text' : ''}`}><strong>{fmt(c, g.totals[c.key])}</strong></td>)}
                  </tr>
                  {open[g.label] && (
                    <tr className="detail-row">
                      <td colSpan={2 + cols.filter((c) => c.total || c.ratio).length}>
                        <table className="grid inner">
                          <thead><tr>{cols.map((c) => <th key={c.key} className={isNum(c.type) ? 'right' : ''}>{c.label}</th>)}</tr></thead>
                          <tbody>{sortRows(g.rows).map((r, i) => <tr key={i}>{cols.map((c) => cell(c, r))}</tr>)}</tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {groupCol && !summary && groups.map((g) => (
                <Fragment key={g.label}>
                  <tr className="group-row"><td colSpan={cols.length}><strong>{groupCol.label}: {groupLabel(groupCol, g.label)}</strong> <span className="muted small">· {g.rows.length} rows</span></td></tr>
                  {sortRows(g.rows).map((r, i) => <tr key={i}>{cols.map((c) => cell(c, r))}</tr>)}
                  <tr className="subtotal-row">{totalCells(g.totals, <span className="muted">Subtotal</span>)}</tr>
                </Fragment>
              ))}
              {!groupCol && sortRows(rows).map((r, i) => <tr key={i}>{cols.map((c) => cell(c, r))}</tr>)}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  {groupCol && summary ? (<>
                    <td><strong>Total</strong></td>
                    <td className="right">{rows.length}</td>
                    {cols.filter((c) => c.total || c.ratio).map((c) => <td key={c.key} className="right"><strong>{fmt(c, grand[c.key])}</strong></td>)}
                  </>) : totalCells(grand, <strong>Total · {rows.length} rows</strong>)}
                </tr>
              </tfoot>
            )}
          </table>
          {!rows.length && !loading && <div className="empty">Nothing to show for these filters.</div>}
        </div>
      )}
      {loading && !res && <div className="empty">Loading…</div>}
      {res && key === 'stock-ledger' && !p('productId') && <p className="muted small no-print">Tip: pick a product to follow one item; the balance runs per product.</p>}
      {res && <p className="muted small no-print">Click a column heading to sort{group ? ', a group to see its rows' : ''}. <button className="link" onClick={() => navigate('/reports')}>All reports</button></p>}
    </div>
  );
}

/** Reports by section, with what each one is for. */
export function ReportsHome() {
  const [list, setList] = useState<ReportMeta[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { api<ReportMeta[]>('/reports').then(setList).catch((e) => setError(e.message)); }, []);
  const sections = [...new Set(list.map((r) => r.section))];
  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="form-head"><h2>Reports</h2></div>
      {error && <div className="error">{error}</div>}
      {sections.map((s) => (
        <section key={s}>
          <h3>{s}</h3>
          <div className="report-cards">
            {list.filter((r) => r.section === s).map((r) => (
              <Link key={r.key} to={`/reports/${r.key}`} className="report-card">
                <strong>{r.title}</strong>
                <span className="muted small">{r.description}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <p className="muted small">Account reports (ledger, day book, outstanding, trial balance, P&amp;L, balance sheet) are on the Accounts menu.</p>
    </div>
  );
}
