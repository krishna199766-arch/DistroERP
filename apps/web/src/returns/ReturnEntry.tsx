import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { calculateBill, isInterState } from '@calc/purchase';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, money, qtyFmt, todayIso, isoDay } from '../format';
import TypeAhead from '../components/TypeAhead';
import { RETURN, RKind } from './ReturnList';

interface Party { id: number; code: string; name: string; city: string | null; mobile: string | null; stateCode: string | null; allowReturns: boolean }
interface BillLine {
  lineId: number; productId: number; productName: string; batchId: number; batchNo: string; expiryDate: string | null;
  qty: number; freeQty: number; rate: number; discPct: number; gstPct: number; returnedQty: number; returnedFree: number; returnableQty: number; returnableFree: number;
}
interface Bill { id: number; docNo: string; docDate: string; billType: string; netAmount: string; cashDiscPct: string; isInterState: boolean; lines: BillLine[] }
interface Product { id: number; code: string; name: string; saleRate: string; costRate: string; taxCode: { name: string; igst: string; cess: string } | null }
interface Batch { batchId: number; batchNo: string; expiryDate: string | null; mrp: string; saleRate: string; purchaseRate: string; qty: number }
interface FreeLine { key: number; productId: number | null; batchId: number | null; batches: Batch[]; qty: string; freeQty: string; rate: string; discPct: string; condition: string }

const CONDITION_LABEL: Record<string, string> = { SALEABLE: 'Saleable (back to stock)', EXPIRED: 'Expired (to damage godown)', DAMAGED: 'Damaged (to damage godown)' };
const n = (s: string | number | undefined | null) => (s === '' || s == null ? 0 : Number(s));
let keySeq = 1;
const blank = (): FreeLine => ({ key: keySeq++, productId: null, batchId: null, batches: [], qty: '', freeQty: '', rate: '', discPct: '', condition: 'SALEABLE' });

/** Sales or purchase return: pick the original bill (recommended) or enter items without one. F2 save · Esc back. */
export default function ReturnEntry({ kind }: { kind: RKind }) {
  const cfg = RETURN[kind];
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { session, rightsFor } = useAuth();
  const rights = rightsFor(cfg.menu);

  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [docDate, setDocDate] = useState(() => todayIso());
  const [partyId, setPartyId] = useState<number | null>(null);
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [billId, setBillId] = useState<number | 'none' | null>(null);
  const [qty, setQty] = useState<Record<number, { qty: string; free: string; condition: string }>>({});
  const [free, setFree] = useState<FreeLine[]>([blank()]);
  const [remarks, setRemarks] = useState('');
  const [godowns, setGodowns] = useState<{ id: number; name: string; kind: string; isSaleable: boolean; isActive: boolean; isDefault: boolean }[]>([]);
  const [godownId, setGodownId] = useState<number | null>(null);
  const [saved, setSaved] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string>(() => (location.state as { notice?: string } | null)?.notice ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isNew) return;
    api<Party[]>(`/returns/parties?kind=${kind}`).then(setParties).catch((e) => setError(e.message));
    api<Product[]>(`/returns/products?kind=${kind}`).then(setProducts).catch(() => {});
    api<typeof godowns>('/stock/godowns').then(setGodowns).catch(() => {});
  }, [kind, isNew]);

  useEffect(() => {
    if (isNew) return;
    api<any>(`/returns/${id}`).then(setSaved).catch((e) => setError(e.message));
  }, [id, isNew]);

  useEffect(() => {
    setBills(null);
    setBillId(null);
    setQty({});
    if (!partyId) return;
    api<Bill[]>(`/returns/bills?kind=${kind}&partyId=${partyId}`).then(setBills).catch((e) => setError(e.message));
  }, [partyId, kind]);

  const party = parties.find((p) => p.id === partyId);
  const bill = typeof billId === 'number' ? bills?.find((b) => b.id === billId) : undefined;
  const productOf = (pid: number | null) => products.find((p) => p.id === pid);

  // Lines that will be sent, in a common shape for the live total
  const lines = useMemo(() => {
    if (bill) {
      return bill.lines
        .filter((l) => n(qty[l.lineId]?.qty) + n(qty[l.lineId]?.free) > 0)
        .map((l) => ({
          payload: { refLineId: l.lineId, productId: l.productId, batchId: l.batchId, qty: n(qty[l.lineId]?.qty), freeQty: n(qty[l.lineId]?.free), condition: qty[l.lineId]?.condition ?? 'SALEABLE' },
          calc: { qty: n(qty[l.lineId]?.qty), freeQty: n(qty[l.lineId]?.free), rate: l.rate, discPct: l.discPct, gstPct: l.gstPct, cessPct: 0 },
        }));
    }
    return free
      .filter((l) => l.productId && l.batchId && n(l.qty) + n(l.freeQty) > 0)
      .map((l) => {
        const p = productOf(l.productId);
        return {
          payload: { productId: l.productId, batchId: l.batchId, qty: n(l.qty), freeQty: n(l.freeQty), rate: n(l.rate), discPct: n(l.discPct), condition: l.condition },
          calc: { qty: n(l.qty), freeQty: n(l.freeQty), rate: n(l.rate), discPct: n(l.discPct), gstPct: n(p?.taxCode?.igst), cessPct: n(p?.taxCode?.cess) },
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill, qty, free, products]);

  const calc = calculateBill({
    lines: lines.map((l) => l.calc),
    cashDiscPct: n(bill?.cashDiscPct),
    isInterState: bill ? bill.isInterState : isInterState(session!.company.stateCode, party?.stateCode),
    freightAmount: 0,
    otherCharges: 0,
  });

  const over = bill?.lines.filter((l) => n(qty[l.lineId]?.qty) > l.returnableQty + 1e-9 || n(qty[l.lineId]?.free) > l.returnableFree + 1e-9) ?? [];

  const save = async () => {
    if (busy || saved) return;
    setError('');
    if (!partyId) return setError(`Select a ${cfg.party.toLowerCase()}.`);
    if (billId === null) return setError('Pick the original bill, or choose "Without a bill".');
    if (!lines.length) return setError('Enter the quantity returned for at least one item.');
    if (over.length) return setError(`${over[0].productName}: more than can still be returned.`);
    setBusy(true);
    try {
      const res = await api<any>(`/returns?kind=${kind}`, {
        method: 'POST',
        json: { docDate, partyId, refBillId: bill?.id ?? null, remarks, godownId, lines: lines.map((l) => l.payload) },
      });
      const settled = res.note?.allocations?.length ? `, adjusted against ${res.refBillNo}` : ', kept on account';
      navigate(`${cfg.path}/${res.id}`, { replace: true, state: { notice: `${res.docNo} saved · ₹ ${money(res.netAmount)} · ${cfg.note.toLowerCase()} ${res.note?.docNo}${settled}.` } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancelReturn = async () => {
    if (!saved || saved.status === 'CANCELLED') return;
    if (!window.confirm(`Cancel ${saved.docNo}? Its ${cfg.note.toLowerCase()} is cancelled and stock is reversed. This cannot be undone.`)) return;
    try {
      setSaved(await api<any>(`/returns/${saved.id}/cancel`, { method: 'POST' }));
      setNotice(`${saved.docNo} cancelled.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); save(); }
      else if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.picker')) { e.preventDefault(); navigate(cfg.path); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!rights?.canView) return <div className="page">You don't have access to {cfg.title.toLowerCase()}.</div>;

  // ───────── Saved return (read-only) ─────────
  if (!isNew) {
    if (!saved) return <div className="page">{error || 'Loading…'}</div>;
    return (
      <div className="txn">
        <div className="txn-head">
          <div className="form-head">
            <button className="link" onClick={() => navigate(cfg.path)}>← {cfg.title}</button>
            <h2>{cfg.one[0].toUpperCase() + cfg.one.slice(1)} {saved.docNo}</h2>
            <span className={`mode ${saved.status === 'CANCELLED' ? 'mode-cancel' : ''}`}>{saved.status === 'CANCELLED' ? 'Cancelled' : 'Saved'}</span>
          </div>
          <div className="muted">
            {dateFmt(saved.docDate)} · {saved.partyName}{saved.partyGstin ? ` (${saved.partyGstin})` : ''} ·{' '}
            {saved.refBillNo ? `against ${saved.refBillNo} of ${dateFmt(saved.refBillDate)}` : 'without a bill'} · {saved.isInterState ? 'IGST' : 'CGST + SGST'}
          </div>
        </div>
        <div className="txn-grid">
          <table className="grid">
            <thead><tr><th>#</th><th>Product</th><th>Batch</th><th>Expiry</th>{kind === 'SALES' && <th>Condition</th>}<th className="right">Qty</th><th className="right">Free</th><th className="right">Rate</th><th className="right">Disc %</th><th className="right">Taxable</th><th className="right">GST %</th><th className="right">Total</th></tr></thead>
            <tbody>
              {saved.lines.map((l: any) => (
                <tr key={l.id}>
                  <td>{l.lineNo}</td><td>{l.product.name}</td><td>{l.batchNo}</td><td>{dateFmt(l.expiryDate)}</td>
                  {kind === 'SALES' && <td>{CONDITION_LABEL[l.condition]}</td>}
                  <td className="right">{qtyFmt(l.qty)}</td><td className="right">{n(l.freeQty) ? qtyFmt(l.freeQty) : ''}</td>
                  <td className="right">{money(l.rate)}</td><td className="right">{n(l.discPct) || ''}</td>
                  <td className="right">{money(l.taxableAmount)}</td><td className="right">{n(l.gstPct)}</td><td className="right"><strong>{money(l.lineTotal)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="voucher-foot">
          <dl className="totals">
            <dt>Taxable</dt><dd>{money(saved.taxableAmount)}</dd>
            {saved.isInterState ? (<><dt>IGST</dt><dd>{money(saved.igstAmount)}</dd></>) : (<><dt>CGST</dt><dd>{money(saved.cgstAmount)}</dd><dt>SGST</dt><dd>{money(saved.sgstAmount)}</dd></>)}
            <dt>Round off</dt><dd>{money(saved.roundOff)}</dd>
            <dt className="net">Return value</dt><dd className="net">₹ {money(saved.netAmount)}</dd>
            {saved.note && (
              <>
                <dt>{cfg.note}</dt>
                <dd>{saved.note.docNo}{saved.note.status === 'CANCELLED' ? ' (cancelled)' : ''}</dd>
                <dt>Adjusted against bill</dt>
                <dd>{money(saved.note.allocations.reduce((s: number, a: any) => s + n(a.amount), 0))}</dd>
              </>
            )}
          </dl>
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        {notice && !error && <div className="notice" role="status">{notice}</div>}
        <div className="toolbar">
          <button onClick={() => navigate(cfg.path)}><kbd>Esc</kbd> Back</button>
          {rights.canPrint && <button onClick={() => navigate(`/print/${kind === 'SALES' ? 'SALES_RETURN' : 'PURCHASE_RETURN'}/${saved.id}`)}>Print</button>}
          {saved.status !== 'CANCELLED' && rights.canDelete && <button className="danger-btn" onClick={cancelReturn}>Cancel return</button>}
          {rights.canAdd && <button onClick={() => navigate(`${cfg.path}/new`)}>New {cfg.one}</button>}
        </div>
      </div>
    );
  }

  // ───────── New return ─────────
  if (!rights.canAdd) return <div className="page">You can't enter {cfg.title.toLowerCase()}.</div>;
  const setFreeLine = (i: number, patch: Partial<FreeLine>) => setFree((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="txn">
      <div className="txn-head">
        <div className="form-head">
          <button className="link" onClick={() => navigate(cfg.path)}>← {cfg.title}</button>
          <h2>New {cfg.one}</h2>
          <span className="mode mode-edit">New</span>
        </div>
        <div className="sale-head">
          <label className="field">
            <span className="flabel">Date <span className="req">*</span></span>
            <input type="date" value={docDate} min={isoDay(session!.year.startDate)} max={isoDay(session!.year.endDate)} onChange={(e) => setDocDate(e.target.value)} />
          </label>
          <div className="field wide2">
            <span className="flabel">{cfg.party} <span className="req">*</span></span>
            <TypeAhead
              items={parties}
              value={partyId}
              getId={(p) => p.id}
              getLabel={(p) => p.name}
              getSearch={(p) => `${p.code} ${p.mobile ?? ''} ${p.city ?? ''}`}
              renderItem={(p) => (<><span>{p.name}{kind === 'SALES' && !p.allowReturns && <span className="bad-text"> · returns not allowed</span>}</span><span className="muted small">{p.code}{p.city ? ` · ${p.city}` : ''}</span></>)}
              placeholder="Type name, code or mobile"
              autoFocus
              inputProps={{ 'aria-label': cfg.party }}
              onPick={(p) => setPartyId(p.id)}
            />
          </div>
          <label className="field">
            <span className="flabel">Original bill <span className="req">*</span></span>
            <select
              aria-label="Original bill"
              disabled={!bills}
              value={billId ?? ''}
              onChange={(e) => {
                setQty({});
                setBillId(e.target.value === 'none' ? 'none' : e.target.value ? Number(e.target.value) : null);
              }}
            >
              <option value="">{!partyId ? 'Pick the party first' : bills ? 'Choose the bill…' : 'Loading bills…'}</option>
              {bills?.map((b) => (
                <option key={b.id} value={b.id}>{b.docNo} · {dateFmt(b.docDate)} · ₹ {money(b.netAmount)}{b.billType === 'CASH' ? ' (cash)' : ''}</option>
              ))}
              <option value="none">Without a bill (enter items)</option>
            </select>
          </label>
          {(() => {
            // Sales return: saleable goods go back into a saleable godown (expired / damaged always go to the damage godown).
            // Purchase return: the godown the goods are sent from, e.g. the damage godown.
            const list = godowns.filter((g) => g.isActive && (kind === 'PURCHASE' || g.isSaleable));
            if (list.length < 2) return null;
            return (
              <label className="field">
                <span className="flabel">{kind === 'SALES' ? 'Saleable goods into' : 'Send from'}</span>
                <select aria-label="Godown" value={godownId ?? list.find((g) => g.isDefault)?.id ?? ''} onChange={(e) => { setGodownId(Number(e.target.value)); setFree([blank()]); }}>
                  {list.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </label>
            );
          })()}
          <label className="field"><span className="flabel">Remarks</span><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        </div>
      </div>

      {bill && (
        <div className="txn-grid">
          <table className="grid entry">
            <thead>
              <tr>
                <th>Product</th><th>Batch</th><th>Expiry</th><th className="right">Billed</th><th className="right">Returned before</th>
                <th className="right">Can return</th><th className="right" style={{ width: 110 }}>Return qty</th><th className="right" style={{ width: 90 }}>Free</th>
                {kind === 'SALES' && <th style={{ width: 200 }}>Condition</th>}
                <th className="right">Rate</th><th className="right">Disc %</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((l) => {
                const v = qty[l.lineId] ?? { qty: '', free: '', condition: 'SALEABLE' };
                const tooMany = n(v.qty) > l.returnableQty + 1e-9 || n(v.free) > l.returnableFree + 1e-9;
                const set = (patch: Partial<typeof v>) => setQty((q) => ({ ...q, [l.lineId]: { ...v, ...patch } }));
                return (
                  <tr key={l.lineId} className={l.returnableQty + l.returnableFree <= 0 ? 'inactive' : ''}>
                    <td>{l.productName}</td>
                    <td>{l.batchNo}</td>
                    <td>{dateFmt(l.expiryDate)}</td>
                    <td className="right">{qtyFmt(l.qty)}{l.freeQty ? ` + ${qtyFmt(l.freeQty)}` : ''}</td>
                    <td className="right muted">{l.returnedQty || l.returnedFree ? `${qtyFmt(l.returnedQty)}${l.returnedFree ? ` + ${qtyFmt(l.returnedFree)}` : ''}` : ''}</td>
                    <td className="right">{qtyFmt(l.returnableQty)}{l.returnableFree ? ` + ${qtyFmt(l.returnableFree)}` : ''}</td>
                    <td className={tooMany ? 'warn-cell' : ''}>
                      <input className="num" inputMode="decimal" aria-label={`Return qty of ${l.productName}`} disabled={l.returnableQty <= 0} value={v.qty} onChange={(e) => set({ qty: e.target.value })} />
                    </td>
                    <td><input className="num" inputMode="decimal" aria-label={`Free qty returned of ${l.productName}`} disabled={l.returnableFree <= 0} value={v.free} onChange={(e) => set({ free: e.target.value })} /></td>
                    {kind === 'SALES' && (
                      <td>
                        <select aria-label={`Condition of ${l.productName}`} value={v.condition} onChange={(e) => set({ condition: e.target.value })}>
                          {Object.entries(CONDITION_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                      </td>
                    )}
                    <td className="right">{money(l.rate)}</td>
                    <td className="right">{l.discPct || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small pad">Rate, discount and GST are taken from the original bill.</p>
        </div>
      )}

      {billId === 'none' && (
        <div className="txn-grid">
          <table className="grid entry">
            <thead>
              <tr><th style={{ minWidth: 220 }}>Product</th><th>Batch</th><th className="right">Qty</th><th className="right">Free</th><th className="right">Rate</th><th className="right">Disc %</th>{kind === 'SALES' && <th>Condition</th>}<th /></tr>
            </thead>
            <tbody>
              {free.map((l, i) => (
                <tr key={l.key}>
                  <td>
                    <TypeAhead
                      items={products}
                      value={l.productId}
                      getId={(p) => p.id}
                      getLabel={(p) => p.name}
                      getSearch={(p) => p.code}
                      placeholder="Type product"
                      inputProps={{ 'aria-label': `Product, row ${i + 1}` }}
                      onPick={async (p) => {
                        setFreeLine(i, { productId: p.id, batchId: null, batches: [], rate: String(n(kind === 'SALES' ? p.saleRate : p.costRate) || '') });
                        const bs = await api<Batch[]>(`/returns/batches?kind=${kind}&productId=${p.id}${godownId ? `&godownId=${godownId}` : ''}`);
                        setFreeLine(i, { batches: bs, batchId: bs[0]?.batchId ?? null });
                      }}
                    />
                  </td>
                  <td>
                    <select aria-label={`Batch, row ${i + 1}`} value={l.batchId ?? ''} onChange={(e) => setFreeLine(i, { batchId: Number(e.target.value) })}>
                      {!l.batches.length && <option value="">{l.productId ? (kind === 'PURCHASE' ? 'no stock' : 'no batches') : '—'}</option>}
                      {l.batches.map((b) => <option key={b.batchId} value={b.batchId}>{b.batchNo} · exp {dateFmt(b.expiryDate)} · stock {qtyFmt(b.qty)}</option>)}
                    </select>
                  </td>
                  <td><input className="num" aria-label={`Qty, row ${i + 1}`} value={l.qty} onChange={(e) => setFreeLine(i, { qty: e.target.value })} /></td>
                  <td><input className="num" aria-label={`Free qty, row ${i + 1}`} value={l.freeQty} onChange={(e) => setFreeLine(i, { freeQty: e.target.value })} /></td>
                  <td><input className="num" aria-label={`Rate, row ${i + 1}`} value={l.rate} onChange={(e) => setFreeLine(i, { rate: e.target.value })} /></td>
                  <td><input className="num" aria-label={`Discount %, row ${i + 1}`} value={l.discPct} onChange={(e) => setFreeLine(i, { discPct: e.target.value })} /></td>
                  {kind === 'SALES' && (
                    <td>
                      <select aria-label={`Condition, row ${i + 1}`} value={l.condition} onChange={(e) => setFreeLine(i, { condition: e.target.value })}>
                        {Object.entries(CONDITION_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                      </select>
                    </td>
                  )}
                  <td><button className="link danger" aria-label={`Remove row ${i + 1}`} onClick={() => setFree((ls) => (ls.length === 1 ? [blank()] : ls.filter((_, j) => j !== i)))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="link" onClick={() => setFree((ls) => [...ls, blank()])}>+ Add row</button>
        </div>
      )}

      <div className="voucher-foot">
        <dl className="totals">
          <dt>Items</dt><dd>{lines.length}</dd>
          <dt>Taxable</dt><dd>{money(calc.taxableAmount)}</dd>
          <dt>GST + cess</dt><dd>{money(calc.cgstAmount + calc.sgstAmount + calc.igstAmount + calc.cessAmount)}</dd>
          <dt>Round off</dt><dd>{money(calc.roundOff)}</dd>
          <dt className="net">{cfg.note} value</dt><dd className="net">₹ {money(calc.netAmount)}</dd>
          <dd className="muted small" style={{ gridColumn: '1 / -1', textAlign: 'right' }}>
            {bill ? `Settles ${bill.docNo} first; any excess stays on account.` : 'Kept on account for the party.'}
          </dd>
        </dl>
      </div>

      {error && <div className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
      <div className="toolbar">
        <button onClick={() => navigate(cfg.path)}><kbd>Esc</kbd> Back</button>
        <span className="grow" />
        <button className="primary" onClick={save} disabled={busy}><kbd>F2</kbd> {busy ? 'Saving…' : 'Save return'}</button>
      </div>
    </div>
  );
}
