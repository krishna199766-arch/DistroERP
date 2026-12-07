import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { DOC_LABEL } from '../books/common';
import { todayIso } from '../format';
import { code128Svg } from './code128';
import PrintDocument, { PrintBundle } from './PrintDocument';
import { PageSize } from './PrintPage';

interface SettingRow { key: string; section: string; page: string; label: string; type: string; options: string | null; help: string | null; value: string; defaultValue: string }

const PRINTABLE = ['SALE', 'PURCHASE', 'SALES_RETURN', 'PURCHASE_RETURN', 'RECEIPT', 'PAYMENT', 'CREDIT_NOTE', 'DEBIT_NOTE', 'JOURNAL', 'EXPENSE', 'SALES_ORDER', 'QUOTATION', 'PURCHASE_ORDER'];
const LABEL: Record<string, string> = { ...DOC_LABEL, SALE: 'Sales invoice', SALES_ORDER: 'Sales order', QUOTATION: 'Quotation', PURCHASE_ORDER: 'Purchase order' };
const PAPER: Record<string, string> = { A4: 'A4 sheet', A5: 'A5 sheet', THERMAL80: '80 mm roll' };

/**
 * Print settings with a live preview: paper, columns, copies and texts are changed on the left and the
 * latest document of the chosen type is redrawn on the right before anything is saved.
 */
export function PrintSettingsPage() {
  const { rightsFor } = useAuth();
  const canEdit = !!rightsFor('tools.settings')?.canEdit;
  const [rows, setRows] = useState<SettingRow[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [type, setType] = useState('SALE');
  const [sample, setSample] = useState<PrintBundle | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api<SettingRow[]>('/settings').then((r) => setRows(r.filter((x) => x.key.startsWith('print.')))).catch((e) => setError(e.message));
  }, []);
  // Latest saved document of the chosen type as the sample
  useEffect(() => {
    setSample(null);
    const to = todayIso();
    const from = `${Number(to.slice(0, 4)) - 2}${to.slice(4)}`;
    api<PrintBundle>(`/print/batch/${type}?from=${from}&to=${to}`)
      .then((b) => setSample({ ...b, docs: b.docs.slice(-1) }))
      .catch(() => setSample(null));
  }, [type]);

  const value = (r: SettingRow) => edits[r.key] ?? r.value ?? r.defaultValue;
  const settings = useMemo(() => Object.fromEntries(rows.map((r) => [r.key, value(r)])), [rows, edits]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = rows.filter((r) => edits[r.key] !== undefined && edits[r.key] !== (r.value ?? r.defaultValue));
  const ORDER = ['Layout', 'Columns', 'Text', 'Barcode labels'];
  const pages = [...new Set(rows.map((r) => r.page))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));

  const save = async () => {
    setError('');
    try {
      for (const r of changed) await api(`/settings/${r.key}`, { method: 'PUT', json: { value: edits[r.key] } });
      const fresh = await api<SettingRow[]>('/settings');
      setRows(fresh.filter((x) => x.key.startsWith('print.')));
      setEdits({});
      setNotice(`${changed.length} print setting${changed.length === 1 ? '' : 's'} saved.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="page print-settings">
      <div className="form-head">
        <h2>Print settings</h2>
        <span className="grow" />
        <label className="muted">Preview <select value={type} onChange={(e) => setType(e.target.value)}>{PRINTABLE.map((t) => <option key={t} value={t}>{LABEL[t] ?? t}</option>)}</select></label>
        {canEdit && <button className="primary" disabled={!changed.length} onClick={save}>Save{changed.length ? ` (${changed.length})` : ''}</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {notice && !error && <div className="notice">{notice}</div>}
      <div className="ps-grid">
        <div className="ps-form">
          {pages.map((p) => (
            <fieldset key={p}>
              <legend>{p}</legend>
              {rows.filter((r) => r.page === p).map((r) => (
                <label key={r.key} className={r.type === 'BOOL' ? 'check' : 'field'}>
                  {r.type === 'BOOL' ? (
                    <><input type="checkbox" disabled={!canEdit} checked={value(r) === 'true'} onChange={(e) => setEdits((m) => ({ ...m, [r.key]: e.target.checked ? 'true' : 'false' }))} /> {r.label}</>
                  ) : (
                    <>
                      <span className="flabel">{r.label}</span>
                      {r.type === 'LIST' ? (
                        <select disabled={!canEdit} value={value(r)} onChange={(e) => setEdits((m) => ({ ...m, [r.key]: e.target.value }))}>
                          {(r.options ?? '').split(',').map((o) => <option key={o} value={o}>{PAPER[o] ?? o}</option>)}
                        </select>
                      ) : (
                        <input disabled={!canEdit} value={value(r)} onChange={(e) => setEdits((m) => ({ ...m, [r.key]: e.target.value }))} />
                      )}
                      {r.help && <small className="muted">{r.help}</small>}
                    </>
                  )}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div className="ps-preview">
          {sample?.docs[0] ? (
            <div className="preview-sheet">
              <PrintDocument company={sample.company} settings={settings} doc={sample.docs[0]} copyLabel={sample.docs[0].isInvoice ? (settings['print.copyLabels'] || '').split(',')[0]?.trim() : undefined} />
            </div>
          ) : <div className="empty">No saved {(LABEL[type] ?? type).toLowerCase()} yet to preview.</div>}
        </div>
      </div>
    </div>
  );
}

/** Print every saved document of a type in a period, one after another. */
export function BatchPrintPage() {
  const navigate = useNavigate();
  const today = todayIso();
  const [type, setType] = useState('SALE');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  return (
    <div className="page narrow-page" style={{ maxWidth: 640 }}>
      <h2>Batch printing</h2>
      <p className="muted">Prints every saved document of one kind in a period (up to 200), each on its own page, with the current print settings.</p>
      <div className="voucher-head">
        <label className="field"><span className="flabel">Document</span><select value={type} onChange={(e) => setType(e.target.value)}>{PRINTABLE.map((t) => <option key={t} value={t}>{LABEL[t] ?? t}</option>)}</select></label>
        <label className="field"><span className="flabel">From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span className="flabel">To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="toolbar">
        <button onClick={() => navigate(`/print/batch/${type}?from=${from}&to=${to}&preview`)}>Preview</button>
        <button className="primary" onClick={() => navigate(`/print/batch/${type}?from=${from}&to=${to}`)}>Print</button>
      </div>
    </div>
  );
}

interface LabelItem { productId: number; code: string; name: string; barcode: string; mrp: number; batches: { id: number; batchNo: string; expiry: string; mrp: number; stock: number }[] }

function Barcode({ text }: { text: string }) {
  const b = code128Svg(text, 1.2);
  return (
    <svg viewBox={`0 0 ${b.width} 34`} width="100%" height="34" preserveAspectRatio="none" role="img" aria-label={`Barcode ${text}`}>
      {b.bars.map((x, i) => <rect key={i} x={x.x} y={0} width={x.w} height={34} fill="#000" />)}
    </svg>
  );
}

/** Barcode labels: pick products (or batches) and how many of each; prints an A4 sheet with Code 128 barcodes. */
export function LabelsPage() {
  const [data, setData] = useState<{ company: string; settings: Record<string, string>; items: LabelItem[] } | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api<typeof data>('/print/labels').then(setData).catch((e) => setError(e.message)); }, []);
  if (error) return <div className="page error">{error}</div>;
  if (!data) return <div className="page muted">Loading…</div>;

  const s = data.settings;
  const cols = Math.min(5, Math.max(2, Number(s['print.labelColumns']) || 3));
  const showMrp = s['print.labelShowMrp'] !== 'false';
  const showExp = s['print.labelShowExpiry'] !== 'false';
  // One entry per product (key p-id) or per batch (key b-id)
  const choices = data.items.flatMap((p) => [
    { key: `p-${p.productId}`, product: p, batch: null as LabelItem['batches'][number] | null },
    ...p.batches.map((b) => ({ key: `b-${b.id}`, product: p, batch: b })),
  ]);
  const term = q.trim().toLowerCase();
  const visible = choices.filter((c) => !term || `${c.product.name} ${c.product.code} ${c.batch?.batchNo ?? ''}`.toLowerCase().includes(term));
  const labels = choices.flatMap((c) => Array.from({ length: Math.min(500, Number(counts[c.key]) || 0) }, () => c));

  return (
    <div className="page labels-page">
      <PageSize paper="A4" />
      <div className="no-print">
        <div className="form-head">
          <h2>Barcode labels</h2>
          <span className="grow" />
          <span className="muted">{labels.length} label{labels.length === 1 ? '' : 's'} · {cols} per row</span>
          <button className="primary" disabled={!labels.length} onClick={() => window.print()}>Print labels</button>
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>
          The barcode is the product's barcode (or its code when none is set). Batch labels add batch and expiry. Labels per row and what they show are in Print settings.
        </p>
        <div className="filters">
          <input className="search" placeholder="Search product or batch" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <button className="link" onClick={() => setCounts(Object.fromEntries(choices.filter((c) => c.batch).map((c) => [c.key, String(Math.ceil(c.batch!.stock))])))}>One label per unit in stock</button>
          <button className="link" onClick={() => setCounts({})}>Clear</button>
        </div>
        <table className="grid">
          <thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th className="right">MRP</th><th className="right">Stock</th><th className="right" style={{ width: 100 }}>Labels</th></tr></thead>
          <tbody>
            {visible.map((c) => (
              <tr key={c.key} style={{ cursor: 'default' }}>
                <td className={c.batch ? 'muted' : ''} style={{ paddingLeft: c.batch ? 24 : undefined }}>{c.batch ? '' : <strong>{c.product.name}</strong>}{c.batch ? '' : <span className="muted small"> · {c.product.barcode}</span>}</td>
                <td>{c.batch?.batchNo ?? <span className="muted small">product label</span>}</td>
                <td>{c.batch?.expiry ?? ''}</td>
                <td className="right">{(c.batch?.mrp ?? c.product.mrp).toFixed(2)}</td>
                <td className="right muted">{c.batch ? c.batch.stock : ''}</td>
                <td><input className="num" inputMode="numeric" aria-label={`Labels for ${c.product.name} ${c.batch?.batchNo ?? ''}`} value={counts[c.key] ?? ''} onChange={(e) => setCounts((m) => ({ ...m, [c.key]: e.target.value }))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {labels.length > 0 && <h3>Preview</h3>}
      </div>
      <div className="label-sheet" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {labels.map((c, i) => (
          <div className="label" key={i}>
            <div className="label-co">{data.company}</div>
            <div className="label-name">{c.product.name}</div>
            <Barcode text={c.product.barcode} />
            <div className="label-code">{c.product.barcode}</div>
            <div className="label-foot">
              {showMrp && <span>MRP ₹ {(c.batch?.mrp ?? c.product.mrp).toFixed(2)}</span>}
              {showExp && c.batch && <span>B: {c.batch.batchNo} · Exp {c.batch.expiry}</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
