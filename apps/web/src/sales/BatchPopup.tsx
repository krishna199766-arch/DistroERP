import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import { dateFmt, money, qtyFmt } from '../format';

export interface BatchRow {
  batchId: number;
  batchNo: string;
  expiryDate: string | null;
  mrp: string;
  saleRate: string;
  purchaseRate: string;
  costRate: string;
  qty: number;
}

interface Props {
  productName: string;
  batches: BatchRow[];
  billDate: string;
  warnDays: number;
  onPick: (b: BatchRow) => void;
  onClose: () => void;
}

/** Batch selection: earliest expiry first (FEFO). ↑/↓ + Enter to pick, Esc to close. */
export default function BatchPopup({ productName, batches, billDate, warnDays, onPick, onClose }: Props) {
  const [hi, setHi] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.focus(), []);

  const daysLeft = (b: BatchRow) => (b.expiryDate ? Math.round((Date.parse(b.expiryDate) - Date.parse(billDate)) / 86400000) : null);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, batches.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (batches[hi]) onPick(batches[hi]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Choose batch for ${productName}`} tabIndex={-1} ref={boxRef} onKeyDown={onKey} onMouseDown={(e) => e.stopPropagation()}>
        <div className="form-head">
          <h3 style={{ margin: 0 }}>Batch · {productName}</h3>
          <span className="muted small">Earliest expiry first · ↑ ↓ Enter · Esc</span>
        </div>
        {batches.length ? (
          <table className="grid">
            <thead>
              <tr><th>Batch</th><th>Expiry</th><th className="right">Stock</th><th className="right">MRP</th><th className="right">Rate</th><th className="right">Cost</th></tr>
            </thead>
            <tbody>
              {batches.map((b, i) => {
                const d = daysLeft(b);
                const soon = d != null && d <= warnDays;
                return (
                  <tr key={b.batchId} className={i === hi ? 'sel' : ''} onMouseEnter={() => setHi(i)} onClick={() => onPick(b)}>
                    <td>{b.batchNo}</td>
                    <td className={soon ? 'bad-text' : ''}>{dateFmt(b.expiryDate)}{soon ? ` · ${d} days` : ''}</td>
                    <td className="right">{qtyFmt(b.qty)}</td>
                    <td className="right">{money(b.mrp)}</td>
                    <td className="right">{money(b.saleRate)}</td>
                    <td className="right muted">{money(b.costRate)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="empty">No stock of this product. Enter a purchase first, or choose another product.</div>
        )}
      </div>
    </div>
  );
}
