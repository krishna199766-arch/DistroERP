import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { money } from '../format';

interface Gstr1 {
  month: string; fp: string; gstin: string | null; warnings: string[];
  summary: { section: string; label: string; count: number; taxable: number; tax: number }[];
  net: { taxable: number; tax: number }; json: unknown;
}
interface MatchRow { ctin: string; trdnm: string; inum: string; dt: string; val: number; txval: number; tax: number; purchaseId?: number; docNo?: string; supplier?: string; booksTax?: number; diffTax?: number; diffTxval?: number }
interface OurRow { id: number; docNo: string; supplier: string; ctin: string; inum: string; dt: string; val: number; txval: number; tax: number }
interface Match {
  totals: { portalInvoices: number; portalTax: number; matched: number; matchedTax: number; mismatched: number; notInBooks: number; notInBooksTax: number; notInPortal: number; notInPortalTax: number };
  matched: MatchRow[]; mismatched: MatchRow[]; notInBooks: MatchRow[]; notInPortal: OurRow[];
}

const thisMonth = () => new Date().toISOString().slice(0, 7);

/** GSTR-1: download the month's JSON for the GST portal. GSTR-2B: upload the portal's 2B JSON and match it with purchases. */
export default function GstReturnsPage() {
  const { rightsFor } = useAuth();
  const [tab, setTab] = useState<'1' | '2b'>('1');
  if (!rightsFor('reports.gst-returns')?.canView) return <div className="page">You don't have access to GST returns.</div>;
  return (
    <div className="page" style={{ maxWidth: 1150 }}>
      <div className="form-head">
        <h2>GST returns</h2>
        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === '1'} className={tab === '1' ? 'on' : ''} onClick={() => setTab('1')}>GSTR-1 file</button>
          <button type="button" role="tab" aria-selected={tab === '2b'} className={tab === '2b' ? 'on' : ''} onClick={() => setTab('2b')}>GSTR-2B match</button>
        </div>
        <span className="grow" />
        <Link to="/reports/gst-summary">GSTR-3B summary →</Link>
      </div>
      {tab === '1' ? <Gstr1Tab /> : <Gstr2bTab />}
    </div>
  );
}

function Gstr1Tab() {
  const [month, setMonth] = useState(thisMonth());
  const [g, setG] = useState<Gstr1 | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setG(null);
    setError('');
    api<Gstr1>(`/gst/gstr1?month=${month}`).then(setG).catch((e) => setError(e.message));
  }, [month]);
  const download = () => {
    const blob = new Blob([JSON.stringify(g!.json, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GSTR1_${g!.gstin ?? 'GSTIN'}_${g!.fp}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>
        The month's sales and sales returns as the JSON the GST portal accepts (Returns → GSTR-1 → Prepare offline → Upload).
        Check the summary against the <Link to="/reports/gst-outward">GST sales register</Link> before filing.
      </p>
      <div className="filters">
        <label>Return period <input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} /></label>
        {g && <button className="primary" onClick={download}>Download GSTR-1 JSON</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {g && (
        <>
          {g.warnings.length > 0 && (
            <div className="warn" role="status">
              <strong>Check before filing:</strong>
              <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{g.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          <table className="grid" style={{ marginTop: 10 }}>
            <thead><tr><th>Section</th><th>What it holds</th><th className="right">Entries</th><th className="right">Taxable</th><th className="right">Tax</th></tr></thead>
            <tbody>
              {g.summary.map((s) => (
                <tr key={s.section} style={{ cursor: 'default' }}>
                  <td><strong>{s.section}</strong></td><td>{s.label}</td><td className="right">{s.count}</td>
                  <td className={`right ${s.taxable < 0 ? 'bad-text' : ''}`}>{money(s.taxable)}</td><td className={`right ${s.tax < 0 ? 'bad-text' : ''}`}>{money(s.tax)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={3}><strong>Net outward supplies</strong> <span className="muted small">(B2B + B2CL + B2CS − credit notes)</span></td><td className="right"><strong>{money(g.net.taxable)}</strong></td><td className="right"><strong>{money(g.net.tax)}</strong></td></tr></tfoot>
          </table>
        </>
      )}
      {!g && !error && <div className="empty">Preparing…</div>}
    </>
  );
}

function Gstr2bTab() {
  const [month, setMonth] = useState(thisMonth());
  const [file, setFile] = useState<{ name: string; data: unknown } | null>(null);
  const [m, setM] = useState<Match | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const read = (f: File | undefined) => {
    setError('');
    setM(null);
    if (!f) return setFile(null);
    f.text().then((t) => {
      try { setFile({ name: f.name, data: JSON.parse(t) }); } catch { setError(`${f.name} is not a JSON file. Download GSTR-2B as JSON from the GST portal.`); }
    });
  };
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setError('');
    try { setM(await api<Match>('/gst/gstr2b-match', { method: 'POST', json: { month, data: file.data } })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const portalTable = (rows: MatchRow[], books: boolean) => (
    <table className="grid">
      <thead><tr><th>Supplier GSTIN</th><th>Name</th><th>Invoice</th><th>Date</th><th className="right">Taxable</th><th className="right">Tax (2B)</th>{books && <><th>Our purchase</th><th className="right">Tax (books)</th><th className="right">Difference</th></>}</tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} style={{ cursor: 'default' }}>
            <td className="muted">{r.ctin}</td><td>{r.supplier ?? r.trdnm}</td><td>{r.inum}</td><td>{r.dt}</td>
            <td className="right">{money(r.txval)}</td><td className="right">{money(r.tax)}</td>
            {books && <><td>{r.purchaseId ? <Link to={`/purchases/${r.purchaseId}`}>{r.docNo}</Link> : ''}</td><td className="right">{money(r.booksTax ?? 0)}</td><td className={`right ${Math.abs(r.diffTax ?? 0) > 1 ? 'bad-text' : ''}`}>{money(r.diffTax ?? 0)}</td></>}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>
        Download GSTR-2B for the month from the GST portal (Returns → GSTR-2B → Download JSON) and upload it here. Invoices are matched by supplier GSTIN and invoice number;
        amounts within ₹ 1 count as matched. Credit can be claimed only for invoices the supplier has filed.
      </p>
      <div className="filters">
        <label>Return period <input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} /></label>
        <label>GSTR-2B file <input type="file" accept=".json,application/json" onChange={(e) => read(e.target.files?.[0])} /></label>
        <button className="primary" disabled={!file || busy} onClick={run}>{busy ? 'Matching…' : 'Match with purchases'}</button>
      </div>
      {error && <div className="error" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {m && (
        <>
          <div className="stat-row" style={{ marginTop: 10 }}>
            <div className="stat"><span className="stat-label">On the portal (2B)</span><span className="stat-value">{m.totals.portalInvoices}</span><span className="muted small">ITC ₹ {money(m.totals.portalTax)}</span></div>
            <div className="stat"><span className="stat-label">✓ Matched</span><span className="stat-value">{m.totals.matched}</span><span className="muted small">ITC ₹ {money(m.totals.matchedTax)}</span></div>
            <div className="stat"><span className="stat-label">⚠ Amounts differ</span><span className="stat-value">{m.totals.mismatched}</span><span className="muted small">check with the supplier</span></div>
            <div className="stat"><span className="stat-label">⚠ Not in our books</span><span className="stat-value">{m.totals.notInBooks}</span><span className="muted small">ITC ₹ {money(m.totals.notInBooksTax)} not entered</span></div>
            <div className="stat"><span className="stat-label">⛔ Not filed by supplier</span><span className="stat-value">{m.totals.notInPortal}</span><span className="muted small">ITC ₹ {money(m.totals.notInPortalTax)} at risk</span></div>
          </div>
          {m.mismatched.length > 0 && <><h3>Amounts differ</h3>{portalTable(m.mismatched, true)}</>}
          {m.notInBooks.length > 0 && <><h3>On the portal but not entered as a purchase</h3>{portalTable(m.notInBooks, false)}</>}
          {m.notInPortal.length > 0 && (
            <>
              <h3>Our purchases the supplier has not filed</h3>
              <table className="grid">
                <thead><tr><th>Purchase</th><th>Supplier</th><th>GSTIN</th><th>Invoice</th><th className="right">Taxable</th><th className="right">Tax</th></tr></thead>
                <tbody>
                  {m.notInPortal.map((r) => (
                    <tr key={r.id} style={{ cursor: 'default' }}>
                      <td><Link to={`/purchases/${r.id}`}>{r.docNo}</Link></td><td>{r.supplier}</td><td className={r.ctin ? 'muted' : 'bad-text'}>{r.ctin || 'no GSTIN in master'}</td>
                      <td>{r.inum}</td><td className="right">{money(r.txval)}</td><td className="right">{money(r.tax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {m.matched.length > 0 && <><h3>Matched</h3>{portalTable(m.matched, true)}</>}
        </>
      )}
    </>
  );
}
