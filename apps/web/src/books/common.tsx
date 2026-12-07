import { Link } from 'react-router-dom';
import { money } from '../format';

/** Where each posted document type opens. */
export const DOC_ROUTE: Record<string, string> = {
  SALE: '/sales', PURCHASE: '/purchases', RECEIPT: '/receipts', PAYMENT: '/payments',
  CREDIT_NOTE: '/credit-notes', DEBIT_NOTE: '/debit-notes', SALES_RETURN: '/sales-returns', PURCHASE_RETURN: '/purchase-returns',
  JOURNAL: '/journals', EXPENSE: '/expenses', SALES_ORDER: '/sales-orders', PURCHASE_ORDER: '/purchase-orders', QUOTATION: '/quotations',
  DELIVERY_CHALLAN: '/delivery-challans', TRANSFER: '/stock-transfers', STOCK_COUNT: '/stock-counts', PRODUCTION: '/production',
};
export const DOC_LABEL: Record<string, string> = {
  SALE: 'Sales', PURCHASE: 'Purchase', RECEIPT: 'Receipt', PAYMENT: 'Payment',
  CREDIT_NOTE: 'Credit note', DEBIT_NOTE: 'Debit note', SALES_RETURN: 'Sales return', PURCHASE_RETURN: 'Purchase return',
  JOURNAL: 'Journal', EXPENSE: 'Expense', SALES_ORDER: 'Sales order', YEAR_CLOSE: 'Year closing',
};

export function DocLink({ type, id, no }: { type: string; id: number; no: string }) {
  return DOC_ROUTE[type] ? <Link to={`${DOC_ROUTE[type]}/${id}`}>{no}</Link> : <>{no}</>;
}

/** 1,234.00 Dr / 567.00 Cr (debit balances are positive). */
export function DrCr({ value }: { value: number }) {
  if (Math.abs(value) < 0.005) return <span className="muted">0.00</span>;
  return <>{money(Math.abs(value))} <span className="muted small">{value > 0 ? 'Dr' : 'Cr'}</span></>;
}

export function PeriodFilter({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <>
      <label>From <input type="date" value={from} onChange={(e) => onFrom(e.target.value)} /></label>
      <label>To <input type="date" value={to} onChange={(e) => onTo(e.target.value)} /></label>
    </>
  );
}
