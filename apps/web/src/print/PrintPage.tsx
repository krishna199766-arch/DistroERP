import { Fragment, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { DOC_ROUTE } from '../books/common';
import PrintDocument, { paperOf, PrintBundle } from './PrintDocument';

/** @page size for the paper (the browser print dialog uses it). */
export function PageSize({ paper }: { paper: string }) {
  const size = paper === 'A5' ? 'A5' : paper === 'THERMAL80' ? '80mm auto' : 'A4';
  const margin = paper === 'THERMAL80' ? '3mm' : '8mm';
  return <style>{`@page { size: ${size}; margin: ${margin}; }`}</style>;
}

/**
 * Print any document (/print/SALE/12) or every document of a type in a period (/print/batch/SALE?from=…&to=…).
 * Opens the print dialog straight away unless the "open print dialog" setting is off or ?preview is given.
 */
export default function PrintPage({ batch = false }: { batch?: boolean }) {
  const { type = '', id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [bundle, setBundle] = useState<PrintBundle | null>(null);
  const [error, setError] = useState('');
  const preview = params.has('preview');

  useEffect(() => {
    const url = batch ? `/print/batch/${type}?${new URLSearchParams({ from: params.get('from') ?? '', to: params.get('to') ?? '' })}` : `/print/${type}/${id}`;
    api<PrintBundle>(url).then(setBundle).catch((e) => setError(e.message));
  }, [type, id, batch, params]);

  const back = () => (batch ? navigate('/print-batch') : DOC_ROUTE[type] ? navigate(`${DOC_ROUTE[type]}/${id}`) : navigate(-1));
  const doPrint = () => {
    window.print();
    // Sales invoices count their prints (a printed invoice can be locked against edits)
    if (type === 'SALE') for (const d of bundle?.docs ?? []) api(`/sales/${d.id}/printed`, { method: 'POST' }).catch(() => {});
  };
  useEffect(() => {
    if (!bundle || !bundle.docs.length) return;
    const t = setTimeout(() => { if (!preview && bundle.settings['print.autoPrint'] !== 'false') doPrint(); }, 300);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') back(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle]);

  if (error) return <div className="page"><div className="error">{error}</div><button onClick={back}>Back</button></div>;
  if (!bundle) return <div className="page muted">Preparing…</div>;
  const copies = (bundle.settings['print.copyLabels'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const paper = bundle.docs[0] ? paperOf(bundle.settings, bundle.docs[0]) : 'A4';

  return (
    <div className="print-page">
      <PageSize paper={paper} />
      <div className="no-print print-bar">
        <button onClick={back}><kbd>Esc</kbd> Back</button>
        <span className="muted">{bundle.docs.length} document{bundle.docs.length === 1 ? '' : 's'} · {paper === 'THERMAL80' ? '80 mm roll' : paper}</span>
        <button className="primary" onClick={doPrint}>Print</button>
      </div>
      {!bundle.docs.length && <div className="empty">Nothing to print for that period.</div>}
      {bundle.docs.map((d) => (
        <Fragment key={d.id}>
          {(d.isInvoice && copies.length ? copies : [undefined]).map((label, i) => (
            <div className="print-sheet" key={i}>
              <PrintDocument company={bundle.company} settings={bundle.settings} doc={d} copyLabel={label} />
            </div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}
