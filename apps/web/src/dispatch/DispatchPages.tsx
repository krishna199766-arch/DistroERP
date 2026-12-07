import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso } from '../format';

const MENU = 'inventory.dispatch';
interface Pending { sourceType: 'SALE' | 'DELIVERY_CHALLAN'; sourceId: number; docNo: string; docDate: string; partyName: string; address: string; area: string; rep: string; amount: number; items: number; units: number }
interface Trip { id: number; docNo: string; docDate: string; vehicleNo: string | null; driverName: string | null; deliveryBy: string | null; route: string | null; status: string; docs: number; amount: number; packages: number; delivered: number; notDelivered: number; collected: number }
export const TRIP_STATUS: Record<string, { label: string; cls: string }> = {
  PLANNED: { label: 'Planned', cls: 'warn-text' }, LOADED: { label: 'Loaded', cls: 'warn-text' }, OUT: { label: 'Out for delivery', cls: '' },
  CLOSED: { label: 'Closed', cls: 'muted' }, CANCELLED: { label: 'Cancelled', cls: 'muted' },
};
const key = (p: { sourceType: string; sourceId: number }) => `${p.sourceType === 'SALE' ? 'SALE' : 'DC'}:${p.sourceId}`;

/**
 * Dispatch: bills and challans waiting to go out (by area / rep), and delivery trips. Tick documents, then print a
 * pick slip or make a trip. F3 new trip from the ticked documents.
 */
export function DispatchHome() {
  const navigate = useNavigate();
  const rights = useAuth().rightsFor(MENU);
  const [tab, setTab] = useState<'pending' | 'trips'>('pending');
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [q, setQ] = useState('');
  const [tripShow, setTripShow] = useState<'OPEN' | ''>('OPEN');
  const [picked, setPicked] = useState<string[]>([]);
  const [groupBy, setGroupBy] = useState<'area' | 'rep' | 'none'>('area');
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      if (tab === 'pending') api<Pending[]>(`/dispatch/pending?${new URLSearchParams({ q })}`).then(setPending).catch((e) => setError(e.message));
      else api<Trip[]>(`/dispatch?${new URLSearchParams({ q, status: tripShow })}`).then(setTrips).catch((e) => setError(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [tab, q, tripShow]);

  const makeTrip = useCallback(() => {
    if (!picked.length) return;
    navigate(`/dispatch/new?docs=${picked.join(',')}`);
  }, [navigate, picked]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F3' && rights?.canAdd) { e.preventDefault(); picked.length ? makeTrip() : navigate('/dispatch/new'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, rights, picked, makeTrip]);

  if (!rights?.canView) return <div className="page">You don't have access to dispatch.</div>;
  const rows = pending ?? [];
  const groups = groupBy === 'none' ? [['', rows] as const] : [...rows.reduce((m, r) => m.set(groupBy === 'area' ? r.area || 'No area' : r.rep || 'No rep', [...(m.get(groupBy === 'area' ? r.area || 'No area' : r.rep || 'No rep') ?? []), r]), new Map<string, Pending[]>()).entries()];
  const pickedRows = rows.filter((r) => picked.includes(key(r)));
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  return (
    <div className="page">
      <div className="form-head">
        <h2>Dispatch &amp; delivery</h2>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'pending'} className={tab === 'pending' ? 'on' : ''} onClick={() => setTab('pending')}>To dispatch</button>
          <button role="tab" aria-selected={tab === 'trips'} className={tab === 'trips' ? 'on' : ''} onClick={() => setTab('trips')}>Trips</button>
        </div>
        <span className="grow" />
        {tab === 'pending' && <>
          <button disabled={!picked.length} onClick={() => navigate(`/dispatch/pick-slip?docs=${picked.join(',')}`)}>Pick slip{picked.length ? ` (${picked.length})` : ''}</button>
          {rights.canAdd && <button className="primary" disabled={!picked.length} onClick={makeTrip}><kbd>F3</kbd> Make trip{picked.length ? ` with ${picked.length}` : ''}</button>}
        </>}
      </div>
      <div className="filters">
        <input className="search" placeholder={tab === 'pending' ? 'Search bill / challan no. or customer' : 'Search trip, vehicle, driver or route'} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {tab === 'pending' && <label>Group by <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}><option value="area">Area</option><option value="rep">Sales rep</option><option value="none">Nothing</option></select></label>}
        {tab === 'trips' && <label>Show <select value={tripShow} onChange={(e) => setTripShow(e.target.value as 'OPEN' | '')}><option value="OPEN">Not yet closed</option><option value="">All trips</option></select></label>}
      </div>
      {error && <div className="error">{error}</div>}

      {tab === 'pending' && (
        <>
          <table className="grid">
            <thead><tr><th style={{ width: 32 }} /><th>Date</th><th>Document</th><th>Customer</th><th>Address</th><th>Rep</th><th className="right">Items</th><th className="right">Units</th><th className="right">Amount</th></tr></thead>
            <tbody>
              {groups.map(([g, list]) => (
                <Fragment key={g || 'all'}>
                  {g && (
                    <tr className="group-row">
                      <td><input type="checkbox" aria-label={`Tick all of ${g}`} checked={list.every((r) => picked.includes(key(r)))} onChange={(e) => setPicked((p) => (e.target.checked ? [...new Set([...p, ...list.map(key)])] : p.filter((x) => !list.some((r) => key(r) === x))))} /></td>
                      <td colSpan={7}><strong>{g}</strong> <span className="muted small">· {list.length} document{list.length === 1 ? '' : 's'}</span></td>
                      <td className="right"><strong>{money(list.reduce((s, r) => s + r.amount, 0))}</strong></td>
                    </tr>
                  )}
                  {list.map((r) => (
                    <tr key={key(r)} onClick={() => toggle(key(r))} className={picked.includes(key(r)) ? 'sel' : ''}>
                      <td><input type="checkbox" aria-label={`Tick ${r.docNo}`} checked={picked.includes(key(r))} onChange={() => toggle(key(r))} onClick={(e) => e.stopPropagation()} /></td>
                      <td className="nowrap">{dateFmt(r.docDate)}</td>
                      <td className="nowrap"><Link to={`${r.sourceType === 'SALE' ? '/sales' : '/delivery-challans'}/${r.sourceId}`} onClick={(e) => e.stopPropagation()}>{r.docNo}</Link>{r.sourceType !== 'SALE' && <span className="muted small"> challan</span>}</td>
                      <td>{r.partyName}</td>
                      <td className="muted small">{r.address}</td>
                      <td className="muted">{r.rep}</td>
                      <td className="right">{r.items}</td>
                      <td className="right">{qtyFmt(r.units)}</td>
                      <td className="right">{money(r.amount)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
            {pickedRows.length > 0 && (
              <tfoot><tr><td colSpan={8}>{pickedRows.length} ticked · {qtyFmt(pickedRows.reduce((s, r) => s + r.units, 0))} units</td><td className="right"><strong>{money(pickedRows.reduce((s, r) => s + r.amount, 0))}</strong></td></tr></tfoot>
            )}
          </table>
          {pending && !rows.length && <div className="empty">{q ? 'Nothing matches.' : 'Everything billed has been sent out.'}</div>}
          {!pending && !error && <div className="empty">Loading…</div>}
          <p className="muted small">Bills made from delivery challans are not listed: their goods went with the challan. A document not delivered comes back here when its trip is closed.</p>
        </>
      )}

      {tab === 'trips' && (
        <>
          <table className="grid">
            <thead><tr><th>Date</th><th>Trip</th><th>Vehicle</th><th>Driver / delivery by</th><th>Route</th><th className="right">Docs</th><th className="right">Pkgs</th><th className="right">Amount</th><th className="right">Delivered</th><th className="right">Collected</th><th>Status</th></tr></thead>
            <tbody>
              {(trips ?? []).map((t) => (
                <tr key={t.id} className={t.status === 'CANCELLED' ? 'inactive' : ''} onClick={() => navigate(`/dispatch/${t.id}`)}>
                  <td className="nowrap">{dateFmt(t.docDate)}</td><td className="nowrap">{t.docNo}</td><td>{t.vehicleNo ?? ''}</td>
                  <td>{[t.driverName, t.deliveryBy].filter(Boolean).join(' / ')}</td><td className="muted">{t.route ?? ''}</td>
                  <td className="right">{t.docs}</td><td className="right">{t.packages || ''}</td><td className="right">{money(t.amount)}</td>
                  <td className="right">{t.status === 'OUT' || t.status === 'CLOSED' ? `${t.delivered}/${t.docs}${t.notDelivered ? ` · ${t.notDelivered} not` : ''}` : ''}</td>
                  <td className="right">{t.collected ? money(t.collected) : ''}</td>
                  <td className={TRIP_STATUS[t.status]?.cls}>{TRIP_STATUS[t.status]?.label ?? t.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {trips && !trips.length && <div className="empty">No trips{tripShow ? ' on the road or being loaded' : ' yet'}.</div>}
        </>
      )}
    </div>
  );
}

interface Item { id: number; seq: number; sourceType: string; sourceId: number; docNo: string; partyName: string; address: string; mobile: string | null; area: string; amount: string; packages: number; checked: boolean; status: string; receivedBy: string | null; collected: string; reason: string | null }
interface TripFull { id: number; docNo: string; docDate: string; vehicleNo: string | null; driverName: string | null; driverMobile: string | null; deliveryBy: string | null; route: string | null; remarks: string | null; status: string; items: Item[]; totals: { amount: number; packages: number; collected: number } }
interface Edit { packages: string; checked: boolean; status: string; receivedBy: string; collected: string; reason: string }
const REASONS = ['Shop closed', 'Customer refused', 'Payment not ready (cash bill)', 'Wrong / short goods', 'Could not reach', 'Vehicle problem'];

/**
 * One trip through its stages: planned (documents and vehicle) → checked & loaded (each document ticked, packages)
 * → out for delivery → delivered / not delivered per document (received by, money collected) → closed.
 */
export function TripPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const rights = useAuth().rightsFor(MENU);
  const [trip, setTrip] = useState<TripFull | null>(null);
  const [head, setHead] = useState({ docDate: todayIso(), vehicleNo: '', driverName: '', driverMobile: '', deliveryBy: '', route: '', remarks: '' });
  const [docs, setDocs] = useState<Pending[]>([]);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(isNew);

  const load = useCallback(async () => {
    if (isNew) {
      const want = new URLSearchParams(location.search).get('docs')?.split(',') ?? [];
      const p = await api<Pending[]>('/dispatch/pending');
      setDocs(p.filter((x) => want.includes(key(x))));
      return;
    }
    const t = await api<TripFull>(`/dispatch/${id}`);
    setTrip(t);
    setHead({ docDate: t.docDate.slice(0, 10), vehicleNo: t.vehicleNo ?? '', driverName: t.driverName ?? '', driverMobile: t.driverMobile ?? '', deliveryBy: t.deliveryBy ?? '', route: t.route ?? '', remarks: t.remarks ?? '' });
    setEdits(Object.fromEntries(t.items.map((i) => [i.id, { packages: i.packages ? String(i.packages) : '', checked: i.checked, status: i.status, receivedBy: i.receivedBy ?? '', collected: Number(i.collected) ? String(Number(i.collected)) : '', reason: i.reason ?? '' }])));
    setEditing(false);
  }, [id, isNew, location.search]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
      setNotice(msg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const saveNew = async () => {
    setBusy(true);
    setError('');
    try {
      const t = await api<TripFull>('/dispatch', { method: 'POST', json: { ...head, items: docs.map((d) => ({ sourceType: d.sourceType, sourceId: d.sourceId })) } });
      navigate(`/dispatch/${t.id}`, { replace: true, state: { notice: `Trip ${t.docNo} planned with ${t.items.length} document(s). Print the pick slip, check and load.` } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ed = (itemId: number, patch: Partial<Edit>) => setEdits((x) => ({ ...x, [itemId]: { ...x[itemId], ...patch } }));

  if (!rights?.canView) return <div className="page">You don't have access to dispatch.</div>;
  const status = trip?.status ?? 'PLANNED';
  const steps = ['PLANNED', 'LOADED', 'OUT', 'CLOSED'];
  const stepIdx = steps.indexOf(status);
  const headField = (k: keyof typeof head, label: string, props: Record<string, unknown> = {}) => (
    <label className="field"><span className="flabel">{label}</span><input disabled={!editing} value={head[k]} onChange={(e) => setHead({ ...head, [k]: k === 'vehicleNo' ? e.target.value.toUpperCase() : e.target.value })} {...props} /></label>
  );

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={() => navigate('/dispatch')}>← Dispatch</button>
          <h2>{trip ? `Trip ${trip.docNo}` : 'New delivery trip'}</h2>
          {trip && <span className={`mode ${status === 'CANCELLED' ? 'mode-cancel' : ''}`}>{TRIP_STATUS[status]?.label}</span>}
        </div>
        {status !== 'CANCELLED' && (
          <div className="dispatch-steps" aria-label="Trip stages">
            {['Planned', 'Checked & loaded', 'Out for delivery', 'Closed'].map((s, i) => <span key={s} className={i < stepIdx ? 'done' : i === stepIdx ? 'now' : ''}>{i < stepIdx ? '✓ ' : ''}{s}</span>)}
          </div>
        )}
        <div className="voucher-head">
          <label className="field"><span className="flabel">Date</span><input type="date" disabled={!editing} value={head.docDate} onChange={(e) => setHead({ ...head, docDate: e.target.value })} /></label>
          {headField('vehicleNo', 'Vehicle no.', { placeholder: 'TN01AB1234', autoFocus: isNew })}
          {headField('driverName', 'Driver')}
          {headField('driverMobile', 'Driver mobile', { inputMode: 'tel' })}
          {headField('deliveryBy', 'Delivery person')}
          {headField('route', 'Route / beat')}
          {headField('remarks', 'Remarks')}
        </div>
      </div>

      <div className="txn-grid">
        {isNew ? (
          <table className="grid">
            <thead><tr><th>#</th><th>Document</th><th>Customer</th><th>Area</th><th className="right">Amount</th><th /></tr></thead>
            <tbody>
              {docs.map((d, i) => (
                <tr key={key(d)}>
                  <td>{i + 1}</td><td>{d.docNo}</td><td>{d.partyName}<div className="muted small">{d.address}</div></td><td>{d.area}</td><td className="right">{money(d.amount)}</td>
                  <td><button className="link" aria-label={`Remove ${d.docNo}`} onClick={() => setDocs((x) => x.filter((y) => key(y) !== key(d)))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : trip && (
          <table className="grid entry">
            <thead>
              <tr>
                <th>#</th><th>Document</th><th>Customer</th><th className="right">Amount</th>
                {status === 'PLANNED' || status === 'LOADED' ? <><th style={{ width: 80 }}>Checked</th><th className="right" style={{ width: 90 }}>Packages</th></> : <th className="right">Pkgs</th>}
                {(status === 'OUT' || status === 'CLOSED') && <><th style={{ width: 150 }}>Delivery</th><th style={{ width: 150 }}>Received by / reason</th><th className="right" style={{ width: 110 }}>Collected</th></>}
              </tr>
            </thead>
            <tbody>
              {trip.items.map((i) => {
                const e = edits[i.id] ?? { packages: '', checked: false, status: 'PENDING', receivedBy: '', collected: '', reason: '' };
                const canLoad = (status === 'PLANNED' || status === 'LOADED') && rights.canEdit;
                const canDeliver = status === 'OUT' && rights.canEdit;
                return (
                  <tr key={i.id}>
                    <td>{i.seq}</td>
                    <td className="nowrap"><Link to={`${i.sourceType === 'SALE' ? '/sales' : '/delivery-challans'}/${i.sourceId}`}>{i.docNo}</Link></td>
                    <td>{i.partyName}<div className="muted small">{[i.address, i.mobile].filter(Boolean).join(' · ')}</div></td>
                    <td className="right">{money(i.amount)}</td>
                    {status === 'PLANNED' || status === 'LOADED' ? (<>
                      <td><input type="checkbox" aria-label={`Checked ${i.docNo}`} disabled={!canLoad} checked={e.checked} onChange={(x) => ed(i.id, { checked: x.target.checked })} /></td>
                      <td><input className="num" inputMode="numeric" aria-label={`Packages ${i.docNo}`} disabled={!canLoad} value={e.packages} onChange={(x) => ed(i.id, { packages: x.target.value })} /></td>
                    </>) : <td className="right">{i.packages || ''}</td>}
                    {(status === 'OUT' || status === 'CLOSED') && (<>
                      <td>
                        <select aria-label={`Delivery of ${i.docNo}`} disabled={!canDeliver} value={e.status} onChange={(x) => ed(i.id, { status: x.target.value })} className={e.status === 'NOT_DELIVERED' ? 'bad-text' : e.status === 'DELIVERED' ? 'ok-text' : ''}>
                          <option value="PENDING">Not yet known</option><option value="DELIVERED">Delivered</option><option value="NOT_DELIVERED">Not delivered</option>
                        </select>
                      </td>
                      <td>
                        {e.status === 'NOT_DELIVERED' ? (
                          <input list="nd-reasons" aria-label={`Reason ${i.docNo}`} disabled={!canDeliver} value={e.reason} onChange={(x) => ed(i.id, { reason: x.target.value })} placeholder="Reason" />
                        ) : (
                          <input aria-label={`Received by ${i.docNo}`} disabled={!canDeliver || e.status !== 'DELIVERED'} value={e.receivedBy} onChange={(x) => ed(i.id, { receivedBy: x.target.value })} placeholder={e.status === 'DELIVERED' ? 'Name' : ''} />
                        )}
                      </td>
                      <td><input className="num" inputMode="decimal" aria-label={`Collected ${i.docNo}`} disabled={!canDeliver || e.status !== 'DELIVERED'} value={e.collected} onChange={(x) => ed(i.id, { collected: x.target.value })} /></td>
                    </>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <datalist id="nd-reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      </div>

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Documents</dt><dd>{isNew ? docs.length : trip?.items.length}</dd>
          {trip && <><dt>Packages</dt><dd>{trip.totals.packages}</dd></>}
          <dt className="net">Value</dt><dd className="net">₹ {money(isNew ? docs.reduce((s, d) => s + d.amount, 0) : trip?.totals.amount)}</dd>
          {trip && trip.totals.collected > 0 && <><dt>Collected</dt><dd>₹ {money(trip.totals.collected)}</dd></>}
        </dl>
        {trip && status === 'CLOSED' && trip.totals.collected > 0 && <p className="muted small">Enter the money collected as receipts (Accounts → Receipt) against these bills.</p>}
      </div>
      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      {notice && !error && <div className="notice" role="status">{notice}</div>}

      <div className="toolbar">
        <button onClick={() => navigate('/dispatch')}>Back</button>
        {trip && status !== 'CANCELLED' && <button onClick={() => navigate(`/dispatch/pick-slip?dispatchId=${trip.id}`)}>Pick slip</button>}
        {trip && status !== 'CANCELLED' && rights.canPrint && <button onClick={() => navigate(`/print/DISPATCH/${trip.id}`)}>Load sheet</button>}
        {trip && (status === 'PLANNED' || status === 'LOADED') && rights.canDelete && <button className="danger-btn" onClick={() => window.confirm(`Cancel trip ${trip.docNo}? Its documents go back to the "to dispatch" list.`) && run(() => api(`/dispatch/${trip.id}/cancel`, { method: 'POST' }), 'Trip cancelled.')}>Cancel trip</button>}
        <span className="grow" />
        {isNew && <button className="primary" disabled={busy || !docs.length} onClick={saveNew}>Save trip</button>}
        {trip && status === 'PLANNED' && !editing && rights.canEdit && <button onClick={() => setEditing(true)}>Change details</button>}
        {trip && status === 'PLANNED' && editing && <button disabled={busy} onClick={() => run(() => api(`/dispatch/${trip.id}`, { method: 'PUT', json: { ...head, items: trip.items.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId, packages: edits[i.id]?.packages })) } }), 'Trip details saved.')}>Save details</button>}
        {trip && (status === 'PLANNED' || status === 'LOADED') && rights.canEdit && (
          <button className={status === 'PLANNED' ? 'primary' : ''} disabled={busy} onClick={() => run(() => api(`/dispatch/${trip.id}/load`, { method: 'POST', json: { items: trip.items.map((i) => ({ id: i.id, checked: edits[i.id]?.checked, packages: edits[i.id]?.packages || 0 })) } }), 'Checked and loaded.')}>
            {status === 'PLANNED' ? 'Checked & loaded' : 'Update packages'}
          </button>
        )}
        {trip && status === 'LOADED' && rights.canEdit && <button className="primary" disabled={busy} onClick={() => run(() => api(`/dispatch/${trip.id}/send`, { method: 'POST' }), 'Trip is out for delivery.')}>Send out</button>}
        {trip && status === 'OUT' && rights.canEdit && <>
          <button disabled={busy} onClick={() => run(() => api(`/dispatch/${trip.id}/deliver`, { method: 'POST', json: { items: trip.items.map((i) => ({ id: i.id, ...edits[i.id] })) } }), 'Deliveries saved.')}>Save deliveries</button>
          <button className="primary" disabled={busy} onClick={() => run(async () => { await api(`/dispatch/${trip.id}/deliver`, { method: 'POST', json: { items: trip.items.map((i) => ({ id: i.id, ...edits[i.id] })) } }); await api(`/dispatch/${trip.id}/close`, { method: 'POST' }); }, 'Trip closed. Documents not delivered are back on the "to dispatch" list.')}>Close trip</button>
        </>}
      </div>
    </div>
  );
}

interface Slip { by: string; trip: { docNo: string; vehicleNo: string | null; docDate: string } | null; documents: number; rows: { group: string; rack: string; code: string; product: string; uom: string; batchNo: string; expiryDate: string | null; qty: number; free: number; total: number; docs: string }[] }

/** Pick slip: what to take from the shelves, by rack (default), product or document. Prints on its own. */
export function PickSlipPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [slip, setSlip] = useState<Slip | null>(null);
  const [error, setError] = useState('');
  const by = params.get('by') ?? 'rack';
  useEffect(() => {
    api<Slip>(`/dispatch/pick-slip?${params}`).then(setSlip).catch((e) => setError(e.message));
  }, [params]);
  const groups = slip ? [...slip.rows.reduce((m, r) => m.set(r.group, [...(m.get(r.group) ?? []), r]), new Map<string, Slip['rows']>()).entries()] : [];
  return (
    <div className="page">
      <div className="form-head no-print">
        <button className="link" onClick={() => navigate(-1)}>← Back</button>
        <h2>Pick slip</h2>
        <label>By <select value={by} onChange={(e) => { params.set('by', e.target.value); setParams(params); }}><option value="rack">Rack</option><option value="product">Product</option><option value="document">Bill / challan</option></select></label>
        <span className="grow" />
        <button className="primary" onClick={() => window.print()}>Print</button>
      </div>
      {error && <div className="error">{error}</div>}
      {slip && (
        <>
          <h3>Pick slip{slip.trip ? ` · trip ${slip.trip.docNo}${slip.trip.vehicleNo ? ` · ${slip.trip.vehicleNo}` : ''}` : ''} · {slip.documents} document(s) · {dateFmt(new Date().toISOString())}</h3>
          <table className="grid compact">
            <thead><tr><th>Rack</th><th>Code</th><th>Product</th><th>Batch</th><th>Expiry</th><th className="right">Qty</th><th className="right">Free</th><th className="right">Total</th><th>Unit</th>{by !== 'document' && <th>For</th>}<th>✓</th></tr></thead>
            <tbody>
              {groups.map(([g, rows]) => (
                <Fragment key={g}>
                  <tr className="group-row"><td colSpan={by !== 'document' ? 11 : 10}><strong>{g}</strong></td></tr>
                  {rows.map((r, i) => (
                    <tr key={`${g}-${i}`}>
                      <td>{r.rack}</td><td>{r.code}</td><td>{r.product}</td><td>{r.batchNo}</td><td>{dateFmt(r.expiryDate)}</td>
                      <td className="right">{qtyFmt(r.qty)}</td><td className="right">{r.free ? qtyFmt(r.free) : ''}</td><td className="right"><strong>{qtyFmt(r.total)}</strong></td><td>{r.uom}</td>
                      {by !== 'document' && <td className="small muted">{r.docs}</td>}<td>☐</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="small">Picked by: ____________ &nbsp;&nbsp; Checked by: ____________</p>
        </>
      )}
    </div>
  );
}
