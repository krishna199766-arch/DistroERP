import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { isoDay, money } from '../format';
import { Col, downloadCsv, parseTable, toRows } from './csv';

type Kind = 'products' | 'customers' | 'suppliers' | 'opening-stock' | 'sales-orders' | 'purchase-invoice';
const KINDS: { key: Kind; label: string; help: string }[] = [
  { key: 'products', label: 'Products', help: 'New products and changes to existing ones (matched by code). New categories and manufacturers are created.' },
  { key: 'customers', label: 'Customers', help: 'Matched by code, or by name when the code is blank. State comes from the GSTIN.' },
  { key: 'suppliers', label: 'Suppliers', help: 'Matched by code, or by name when the code is blank.' },
  { key: 'opening-stock', label: 'Opening stock', help: 'Batch-wise opening stock at cost, added to (or replacing) what is entered in Inventory → Opening stock.' },
  { key: 'sales-orders', label: 'Sales orders', help: 'Orders from reps or customers: rows with the same customer and reference become one order.' },
  { key: 'purchase-invoice', label: 'Supplier invoice', help: "The supplier's invoice file (CSV / Excel): opens a new purchase with every line filled in, ready to check and save." },
];
interface Result { row: number; action: 'CREATE' | 'UPDATE' | 'ERROR'; key: string; errors: string[] }
interface Outcome { dryRun: boolean; imported: boolean; summary: { creates: number; updates: number; errors: number }; results: Result[]; orders?: { customer: string; reference: string; items: number; value: number }[]; made?: string[]; total?: number }

/**
 * Import / export: masters, opening stock, sales orders and supplier invoices from Excel (CSV or copied cells),
 * always checked first; exports of masters (same layout, for a round trip) and to Tally.
 */
export default function ImportExportPage() {
  const navigate = useNavigate();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor('tools.importExport');
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [kind, setKind] = useState<Kind>('products');
  const [cols, setCols] = useState<Col[]>([]);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(isoDay(session!.year.endDate));
  const [what, setWhat] = useState('all');

  useEffect(() => {
    setOutcome(null);
    setError('');
    api<Col[]>(`/io/columns/${kind}`).then(setCols).catch((e) => setError(e.message));
  }, [kind]);

  const parsed = text.trim() ? toRows(parseTable(text), cols) : null;
  const missing = parsed ? cols.filter((c) => c.required && !parsed.mapped.includes(c.key)).map((c) => c.label) : [];

  const run = async (dryRun: boolean) => {
    if (!parsed?.rows.length) return setError('Choose a file or paste the rows first (with the header row).');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (kind === 'purchase-invoice') {
        const r = await api<any>('/io/import/purchase-invoice', { method: 'POST', json: { rows: parsed.rows } });
        if (!r.lines.length) {
          setOutcome({ dryRun: true, imported: false, summary: r.summary, results: r.results });
          return setError('No line could be matched to a product.');
        }
        navigate('/purchases/new', { state: { import: r } });
        return;
      }
      const url = kind === 'opening-stock' ? '/io/import/opening-stock' : kind === 'sales-orders' ? '/io/import/sales-orders' : `/io/import/${kind}`;
      const r = await api<Outcome>(url, { method: 'POST', json: { rows: parsed.rows, dryRun, mode } });
      setOutcome(r);
      if (r.imported) {
        setNotice(
          kind === 'sales-orders' ? `${r.made?.length ?? 0} order(s) made: ${r.made?.join(', ')}.`
            : kind === 'opening-stock' ? `Opening stock saved: ₹ ${money(r.total)} at cost.`
              : `Imported: ${r.summary.creates} new, ${r.summary.updates} updated${r.summary.errors ? `, ${r.summary.errors} failed` : ''}.`,
        );
        setText('');
        setFileName('');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportMasters = async (entity: string) => {
    try {
      const r = await api<{ columns: Col[]; rows: Record<string, unknown>[] }>(`/io/export/${entity}`);
      downloadCsv(`${entity}-${new Date().toISOString().slice(0, 10)}.csv`, r.columns, r.rows);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const exportTally = async () => {
    setError('');
    try {
      const res = await fetch(`/api/io/tally?${new URLSearchParams({ from, to, what })}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? `Export failed (${res.status})`);
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'tally.xml';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = name;
      a.click();
      setNotice(`${name}: ${res.headers.get('X-Tally-Ledgers')} ledgers, ${res.headers.get('X-Tally-Vouchers')} vouchers. In Tally: Gateway → Import → Masters / Vouchers, choose this file.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!rights?.canView) return <div className="page">You don't have access to import / export.</div>;
  const k = KINDS.find((x) => x.key === kind)!;

  return (
    <div className="page">
      <div className="form-head">
        <h2>Import / export</h2>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'import'} className={tab === 'import' ? 'on' : ''} onClick={() => setTab('import')}>Import from Excel</button>
          <button role="tab" aria-selected={tab === 'export'} className={tab === 'export' ? 'on' : ''} onClick={() => setTab('export')}>Export</button>
        </div>
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      {tab === 'import' && (
        <>
          <div className="filters">
            <label>What <select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setText(''); setFileName(''); }}>{KINDS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
            <button onClick={() => downloadCsv(`${kind}-template.csv`, cols, [])}>Download template</button>
            {kind === 'opening-stock' && (
              <label>Existing opening stock <select value={mode} onChange={(e) => setMode(e.target.value as 'add' | 'replace')}><option value="add">keep, add these</option><option value="replace">replace with these</option></select></label>
            )}
          </div>
          <p className="muted small">{k.help} Fill the template in Excel and save it as CSV, or copy the cells (with the header row) and paste them below. Nothing is saved until the check is clean.</p>
          <details className="small"><summary>Columns</summary>
            <ul>{cols.map((c) => <li key={c.key}><strong>{c.label}</strong>{c.required ? ' (required)' : ''}{c.hint ? ` — ${c.hint}` : ''}</li>)}</ul>
          </details>
          <div className="row" style={{ margin: '8px 0' }}>
            <label className="file-btn">
              <input type="file" accept=".csv,.txt,.tsv" onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setFileName(f.name);
                setText(await f.text());
                setOutcome(null);
                e.target.value = '';
              }} />
              <span>Choose CSV file…</span>
            </label>
            {fileName && <span className="muted">{fileName}</span>}
          </div>
          <textarea rows={8} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} placeholder="…or paste rows from Excel here (first row = column headings)" value={text} onChange={(e) => { setText(e.target.value); setFileName(''); setOutcome(null); }} />
          {parsed && (
            <p className="small">
              {parsed.rows.length} row(s); columns used: {parsed.mapped.length ? parsed.mapped.join(', ') : 'none'}
              {parsed.unknown.length > 0 && <span className="warn-text"> · ignored: {parsed.unknown.join(', ')}</span>}
              {missing.length > 0 && <span className="bad-text"> · missing required: {missing.join(', ')}</span>}
            </p>
          )}
          <div className="toolbar">
            {kind === 'purchase-invoice' ? (
              <button className="primary" disabled={busy || !parsed?.rows.length || !rightsFor('inventory.purchase')?.canAdd} onClick={() => run(false)}>Open as a new purchase</button>
            ) : (<>
              <button disabled={busy || !parsed?.rows.length} onClick={() => run(true)}>{busy ? 'Checking…' : 'Check'}</button>
              <button className="primary" disabled={busy || !outcome?.dryRun || outcome.summary.errors > 0 || !rights.canAdd} onClick={() => run(false)} title={!outcome?.dryRun ? 'Check the rows first' : undefined}>
                Import {outcome?.dryRun && !outcome.summary.errors ? `${outcome.summary.creates + outcome.summary.updates} row(s)` : ''}
              </button>
            </>)}
          </div>
          {outcome && (
            <>
              <p>
                <strong>{outcome.dryRun ? 'Check:' : 'Result:'}</strong> {kind === 'sales-orders' ? `${outcome.orders?.length ?? 0} order(s)` : `${outcome.summary.creates} new`}
                {kind !== 'sales-orders' && kind !== 'opening-stock' ? `, ${outcome.summary.updates} to update` : ''}
                {outcome.summary.errors ? <span className="bad-text">, {outcome.summary.errors} with errors — fix them in the file and check again</span> : <span className="ok-text">, no errors</span>}
              </p>
              {outcome.orders && outcome.orders.length > 0 && (
                <table className="grid compact"><thead><tr><th>Customer</th><th>Reference</th><th className="right">Items</th><th className="right">Value</th></tr></thead>
                  <tbody>{outcome.orders.map((o, i) => <tr key={i}><td>{o.customer}</td><td>{o.reference}</td><td className="right">{o.items}</td><td className="right">{money(o.value)}</td></tr>)}</tbody></table>
              )}
              <table className="grid compact">
                <thead><tr><th>Row</th><th>Record</th><th>Action</th><th>Problems</th></tr></thead>
                <tbody>
                  {[...outcome.results].sort((a, b) => (a.action === 'ERROR' ? 0 : 1) - (b.action === 'ERROR' ? 0 : 1) || a.row - b.row).slice(0, 500).map((r) => (
                    <tr key={r.row}>
                      <td>{r.row}</td><td>{r.key}</td>
                      <td className={r.action === 'ERROR' ? 'bad-text' : r.action === 'UPDATE' ? 'warn-text' : 'ok-text'}>{r.action === 'ERROR' ? 'Error' : r.action === 'UPDATE' ? 'Update' : 'New'}</td>
                      <td>{r.errors.join('; ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}

      {tab === 'export' && (
        <>
          <h3>Masters (Excel)</h3>
          <p className="muted small">In the same columns as the import, so you can edit in Excel and import back.</p>
          <div className="row">
            <button onClick={() => exportMasters('products')}>Products</button>
            <button onClick={() => exportMasters('customers')}>Customers</button>
            <button onClick={() => exportMasters('suppliers')}>Suppliers</button>
          </div>
          <h3>Tally</h3>
          <p className="muted small">
            Ledgers (with their groups, GSTIN and opening balances) and every accounting voucher of the period — sales, purchases, returns,
            receipts, payments, journals — as Tally XML. Each voucher carries its ledger entries, so it always balances. Item details are not
            sent; vouchers import in “as voucher” (accounting) mode. Import masters before vouchers.
          </p>
          <div className="filters">
            <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <label>Include <select value={what} onChange={(e) => setWhat(e.target.value)}><option value="all">Masters and vouchers</option><option value="masters">Masters only</option><option value="vouchers">Vouchers only</option></select></label>
            <button className="primary" onClick={exportTally}>Download Tally XML</button>
          </div>
          <p className="muted small">Other exports: every report has an Excel (CSV) button; GST returns (GSTR-1 JSON) are under Reports → GST returns; e-invoice and e-way bill JSON under Reports → E-invoice &amp; e-way bill.</p>
        </>
      )}
    </div>
  );
}
