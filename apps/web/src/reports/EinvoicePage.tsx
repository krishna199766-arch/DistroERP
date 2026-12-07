import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money } from '../format';
import { downloadText } from '../io/csv';

interface Row {
  id: number; docNo: string; docDate: string; customerName: string; gstin: string | null; status: string; netAmount: number; b2b: boolean; needsIrn: boolean; needsEwb: boolean;
  irn: string | null; ackNo: string | null; ackDate: string | null; irnStatus: string | null; ewbNo: string | null; ewbDate: string | null; ewbValidUpto: string | null;
  vehicleNo: string | null; distanceKm: number | null; problems: string[]; todo: string[]; warn: string | null;
}
interface List { enabled: boolean; ewbThreshold: number; companyReady: boolean; companyProblems: string[]; rows: Row[] }
type Dialog =
  | { kind: 'irn'; row: Row; irn: string; ackNo: string; ackDate: string; signedQr: string }
  | { kind: 'transport'; row: Row; vehicleNo: string; distanceKm: string; transMode: string; transporterId: string; transporterName: string; transDocNo: string; transDocDate: string }
  | { kind: 'ewb'; row: Row; ewbNo: string; ewbDate: string; validUpto: string }
  | { kind: 'cancel'; row: Row; reason: string };

const MODES: [string, string][] = [['1', 'Road'], ['2', 'Rail'], ['3', 'Air'], ['4', 'Ship']];

/**
 * E-invoice & e-way bill: bills that need an IRN or an e-way bill, their JSON for the government portals
 * (or the offline tools), and recording what the portal returns — typed in, or by uploading its response file.
 */
export default function EinvoicePage() {
  const { session, rightsFor } = useAuth();
  const rights = rightsFor('reports.einvoice');
  const [params] = useSearchParams();
  const focus = Number(params.get('sale')) || null;
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(isoDay(session!.year.endDate));
  const [show, setShow] = useState<'todo' | 'all'>(focus ? 'all' : 'todo');
  const [data, setData] = useState<List | null>(null);
  const [picked, setPicked] = useState<number[]>(focus ? [focus] : []);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [problems, setProblems] = useState<{ docNo: string; problems: string[] }[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(() => {
    api<List>(`/einvoice?${new URLSearchParams({ from, to, show })}`).then(setData).catch((e) => setError(e.message));
  }, [from, to, show]);
  useEffect(load, [load]);

  const rows = data?.rows ?? [];
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const download = async (what: 'json' | 'ewb-json') => {
    setError(''); setNotice(''); setProblems([]);
    if (!picked.length) return setError('Tick the bills first.');
    try {
      if (what === 'json') {
        const r = await api<{ documents: unknown[]; errors: { docNo: string; problems: string[] }[] }>(`/einvoice/json?ids=${picked.join(',')}`);
        setProblems(r.errors);
        if (r.documents.length) {
          downloadText(`einvoice-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(r.documents, null, 2));
          setNotice(`${r.documents.length} invoice(s) in the e-invoice JSON. Upload it on the IRP (or the bulk generation tool), then upload the response file here.`);
        }
      } else {
        const r = await api<{ json: { billLists: unknown[] }; errors: { docNo: string; problems: string[] }[] }>(`/einvoice/ewb-json?ids=${picked.join(',')}`);
        setProblems(r.errors);
        if (r.json.billLists.length) {
          downloadText(`ewaybill-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(r.json, null, 2));
          setNotice(`${r.json.billLists.length} e-way bill(s) in the JSON for the e-way bill portal (Bulk generation). Then enter each EWB number here.`);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const upload = async (file: File) => {
    setError(''); setNotice('');
    try {
      const json = JSON.parse(await file.text());
      const r = await api<{ recorded: string[]; failed: { docNo: string; error: string }[] }>('/einvoice/response', { method: 'POST', json });
      setNotice(`IRN recorded for ${r.recorded.length} invoice(s)${r.recorded.length ? `: ${r.recorded.join(', ')}` : ''}.`);
      setProblems(r.failed.map((f) => ({ docNo: f.docNo, problems: [f.error] })));
      load();
    } catch (e) {
      setError(e instanceof SyntaxError ? 'That file is not JSON.' : (e as Error).message);
    }
  };
  const submit = async () => {
    if (!dialog) return;
    setError('');
    try {
      const id = dialog.row.id;
      if (dialog.kind === 'irn') await api(`/einvoice/${id}/irn`, { method: 'POST', json: { irn: dialog.irn, ackNo: dialog.ackNo, ackDate: dialog.ackDate, signedQr: dialog.signedQr } });
      if (dialog.kind === 'transport') await api(`/einvoice/${id}/transport`, { method: 'POST', json: dialog });
      if (dialog.kind === 'ewb') await api(`/einvoice/${id}/ewb`, { method: 'POST', json: { ewbNo: dialog.ewbNo, ewbDate: dialog.ewbDate, validUpto: dialog.validUpto } });
      if (dialog.kind === 'cancel') await api(`/einvoice/${id}/irn/cancel`, { method: 'POST', json: { reason: dialog.reason } });
      setNotice(`${dialog.row.docNo}: ${dialog.kind === 'irn' ? 'IRN recorded; the bill is now locked' : dialog.kind === 'transport' ? 'transport details saved' : dialog.kind === 'ewb' ? 'e-way bill number recorded' : 'IRN cancelled; the bill can now be cancelled'}.`);
      setDialog(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const openTransport = async (row: Row) => {
    const s = await api<any>(`/einvoice/${row.id}`);
    const t = s.transport;
    setDialog({ kind: 'transport', row, vehicleNo: t.vehicleNo ?? '', distanceKm: t.distanceKm == null ? '' : String(t.distanceKm), transMode: t.transMode ?? '1', transporterId: t.transporterId ?? '', transporterName: t.transporterName ?? '', transDocNo: t.transDocNo ?? '', transDocDate: isoDay(t.transDocDate) });
  };

  if (!rights?.canView) return <div className="page">You don't have access to e-invoice and e-way bills.</div>;
  const set = (patch: Record<string, string>) => setDialog((d) => (d ? ({ ...d, ...patch } as Dialog) : d));

  return (
    <div className="page">
      <div className="form-head">
        <h2>E-invoice &amp; e-way bill</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={show === 'todo'} className={show === 'todo' ? 'on' : ''} onClick={() => setShow('todo')}>To do</button>
          <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All bills</button>
        </div>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {data && !data.enabled && <p className="warn-text small">E-invoicing is off (Settings → GST → E-invoice &amp; e-way bill). Only e-way bills (invoices of ₹ {money(data.ewbThreshold)} or more) are listed as to do.</p>}
      {data && !data.companyReady && <div className="error">Company details needed first: {data.companyProblems.join(' ')}</div>}
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}
      {problems.length > 0 && (
        <div className="error">
          <strong>Left out:</strong>
          <ul className="small">{problems.map((p) => <li key={p.docNo}>{p.docNo}: {p.problems.join(' ')}</li>)}</ul>
        </div>
      )}
      <div className="toolbar">
        <span className="muted small">{picked.length} ticked</span>
        <button disabled={!picked.length} onClick={() => download('json')}>Download e-invoice JSON</button>
        <button disabled={!picked.length} onClick={() => download('ewb-json')}>Download e-way bill JSON</button>
        {rights.canEdit && (
          <label className="file-btn">
            <input type="file" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
            <span>Upload portal response…</span>
          </label>
        )}
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th style={{ width: 32 }}><input type="checkbox" aria-label="Tick all" checked={!!rows.length && rows.every((r) => picked.includes(r.id))} onChange={(e) => setPicked(e.target.checked ? rows.filter((r) => r.status === 'SAVED').map((r) => r.id) : [])} /></th>
            <th>Date</th><th>Invoice</th><th>Customer</th><th>GSTIN</th><th className="right">Amount</th><th>E-invoice (IRN)</th><th>E-way bill</th><th>To do</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`${r.status === 'CANCELLED' ? 'inactive' : ''} ${r.id === focus ? 'sel' : ''}`}>
              <td>{r.status === 'SAVED' && <input type="checkbox" aria-label={`Tick ${r.docNo}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />}</td>
              <td className="nowrap">{dateFmt(r.docDate)}</td>
              <td className="nowrap"><Link to={`/sales/${r.id}`}>{r.docNo}</Link></td>
              <td>{r.customerName}</td>
              <td className="muted">{r.gstin ?? 'B2C'}</td>
              <td className="right">{money(r.netAmount)}</td>
              <td>
                {r.irnStatus === 'GENERATED' ? <span className="ok-text small" title={r.irn ?? ''}>Ack {r.ackNo} · {dateFmt(r.ackDate)}</span>
                  : r.irnStatus === 'CANCELLED' ? <span className="muted small">IRN cancelled</span>
                    : r.needsIrn ? <span className="warn-text small">needed</span> : <span className="muted small">{r.b2b ? 'off' : 'not needed (B2C)'}</span>}
              </td>
              <td>
                {r.ewbNo ? <span className="ok-text small">{r.ewbNo}{r.ewbValidUpto ? ` · till ${dateFmt(r.ewbValidUpto)}` : ''}</span>
                  : r.needsEwb ? <span className="warn-text small">needed{r.vehicleNo ? ` · ${r.vehicleNo}, ${r.distanceKm ?? '?'} km` : ''}</span> : <span className="muted small">under ₹ {money(data?.ewbThreshold)}</span>}
              </td>
              <td className="small">
                {r.warn && <div className="bad-text">{r.warn}</div>}
                {r.problems.length > 0 && (r.needsIrn || r.needsEwb) && <div className="bad-text" title={r.problems.join('\n')}>⚠ {r.problems[0]}{r.problems.length > 1 ? ` (+${r.problems.length - 1})` : ''}</div>}
                {r.todo.join(', ')}
              </td>
              <td className="nowrap">
                {rights.canEdit && r.status === 'SAVED' && r.irnStatus !== 'GENERATED' && r.b2b && <button className="link" onClick={() => setDialog({ kind: 'irn', row: r, irn: '', ackNo: '', ackDate: '', signedQr: '' })}>IRN…</button>}
                {rights.canEdit && r.status === 'SAVED' && <button className="link" onClick={() => openTransport(r)}>Transport…</button>}
                {rights.canEdit && r.status === 'SAVED' && !r.ewbNo && <button className="link" onClick={() => setDialog({ kind: 'ewb', row: r, ewbNo: '', ewbDate: '', validUpto: '' })}>EWB no…</button>}
                {rights.canEdit && r.irnStatus === 'GENERATED' && <button className="link danger" onClick={() => setDialog({ kind: 'cancel', row: r, reason: '' })}>Cancel IRN…</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !rows.length && <div className="empty">{show === 'todo' ? 'Nothing to do: every bill that needs an IRN or an e-way bill has one.' : 'No bills in this period.'}</div>}
      <p className="muted small">
        Sending to the portals directly needs a GSP / API account; until then download the JSON, upload it on einvoice1.gst.gov.in (or the bulk
        tool) and ewaybillgst.gov.in, and bring the results back here. A bill with an IRN cannot be changed; cancel the IRN on the portal within
        24 hours, record it here, then cancel the bill.
      </p>

      {dialog && (
        <div className="modal-back" onMouseDown={() => setDialog(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={dialog.row.docNo} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setDialog(null); }}>
            <h3>{dialog.row.docNo} · {dialog.row.customerName}</h3>
            {dialog.kind === 'irn' && (<>
              <label className="field"><span className="flabel">IRN (64 characters) <span className="req">*</span></span><input value={dialog.irn} onChange={(e) => set({ irn: e.target.value.trim() })} autoFocus /></label>
              <label className="field"><span className="flabel">Ack no. <span className="req">*</span></span><input value={dialog.ackNo} onChange={(e) => set({ ackNo: e.target.value.trim() })} /></label>
              <label className="field"><span className="flabel">Ack date &amp; time</span><input type="datetime-local" value={dialog.ackDate} onChange={(e) => set({ ackDate: e.target.value })} /></label>
              <label className="field"><span className="flabel">Signed QR code (for the printed QR)</span><textarea rows={3} value={dialog.signedQr} onChange={(e) => set({ signedQr: e.target.value.trim() })} /></label>
            </>)}
            {dialog.kind === 'transport' && (<>
              <label className="field"><span className="flabel">Mode</span><select value={dialog.transMode} onChange={(e) => set({ transMode: e.target.value })}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label className="field"><span className="flabel">Vehicle no.</span><input value={dialog.vehicleNo} onChange={(e) => set({ vehicleNo: e.target.value.toUpperCase() })} placeholder="TN01AB1234" autoFocus /></label>
              <label className="field"><span className="flabel">Distance (km)</span><input inputMode="numeric" value={dialog.distanceKm} onChange={(e) => set({ distanceKm: e.target.value })} placeholder="0 = portal works it out" /></label>
              <label className="field"><span className="flabel">Transporter ID (GSTIN)</span><input value={dialog.transporterId} onChange={(e) => set({ transporterId: e.target.value.toUpperCase() })} /></label>
              <label className="field"><span className="flabel">Transporter name</span><input value={dialog.transporterName} onChange={(e) => set({ transporterName: e.target.value })} /></label>
              <label className="field"><span className="flabel">LR / RR / AWB no.</span><input value={dialog.transDocNo} onChange={(e) => set({ transDocNo: e.target.value })} /></label>
              <label className="field"><span className="flabel">Its date</span><input type="date" value={dialog.transDocDate} onChange={(e) => set({ transDocDate: e.target.value })} /></label>
            </>)}
            {dialog.kind === 'ewb' && (<>
              <label className="field"><span className="flabel">E-way bill no. (12 digits) <span className="req">*</span></span><input inputMode="numeric" value={dialog.ewbNo} onChange={(e) => set({ ewbNo: e.target.value })} autoFocus /></label>
              <label className="field"><span className="flabel">Generated on</span><input type="datetime-local" value={dialog.ewbDate} onChange={(e) => set({ ewbDate: e.target.value })} /></label>
              <label className="field"><span className="flabel">Valid up to</span><input type="datetime-local" value={dialog.validUpto} onChange={(e) => set({ validUpto: e.target.value })} /></label>
            </>)}
            {dialog.kind === 'cancel' && (<>
              <p className="small">Cancel the IRN on the portal first (allowed within 24 hours of generation), then record it here.</p>
              <label className="field"><span className="flabel">Reason <span className="req">*</span></span>
                <select value={dialog.reason} onChange={(e) => set({ reason: e.target.value })} autoFocus>
                  <option value="">Choose…</option>{['Duplicate', 'Data entry mistake', 'Order cancelled', 'Other'].map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
            </>)}
            <div className="toolbar">
              <button onClick={() => setDialog(null)}>Close</button>
              <span className="grow" />
              <button className={dialog.kind === 'cancel' ? 'danger-btn' : 'primary'} onClick={submit}>{dialog.kind === 'cancel' ? 'Record IRN cancelled' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
