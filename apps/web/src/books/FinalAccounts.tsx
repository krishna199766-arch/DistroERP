import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { dateFmt, isoDay, money, todayIso } from '../format';
import { PeriodFilter } from './common';

interface Line { id: number | null; name: string; group: string | null; amount: number }
interface Section { group: string; amount: number; ledgers: Line[] }
interface Stock { value: number; products: { id: number; name: string; qty: number; value: number }[] }
interface PL {
  from: string; to: string; openingStock: Stock; closingStock: Stock;
  trading: { debit: Section[]; credit: Section[]; total: number };
  profitLoss: { debit: Section[]; credit: Section[]; total: number };
  grossProfit: number; netProfit: number;
}
interface BS {
  asOf: string; liabilities: Section[]; assets: Section[]; netProfit: number; profitFrom: string;
  openingDifference: number; closingStock: number; totalLiabilities: number; totalAssets: number; balanced: boolean;
}

/** Negative amounts in brackets, as on printed accounts. */
const amt = (v: number) => (v < -0.004 ? `(${money(-v)})` : money(v));

/** One row of a two-sided (T-format) statement. */
interface Row { key: string; label: ReactNode; amount?: number; sub?: number; kind: 'group' | 'ledger' | 'line'; onToggle?: () => void; open?: boolean }

function sectionRows(secs: Section[], collapsed: Record<string, boolean>, toggle: (k: string) => void): Row[] {
  const rows: Row[] = [];
  for (const s of secs) {
    rows.push({ key: `g-${s.group}`, label: s.group, amount: s.amount, kind: 'group', onToggle: () => toggle(s.group), open: !collapsed[s.group] });
    if (!collapsed[s.group]) {
      for (const l of s.ledgers) {
        rows.push({
          key: `l-${s.group}-${l.id ?? l.name}`,
          label: (<>{l.id ? <Link to={`/books/ledger?id=${l.id}`}>{l.name}</Link> : l.name}{l.group && <span className="muted small"> · {l.group}</span>}</>),
          sub: l.amount,
          kind: 'ledger',
        });
      }
    }
  }
  return rows;
}

function stockRows(key: string, label: string, s: Stock, collapsed: Record<string, boolean>, toggle: (k: string) => void): Row[] {
  const open = !collapsed[key];
  const rows: Row[] = [{ key, label, amount: s.value, kind: 'group', onToggle: s.products.length ? () => toggle(key) : undefined, open }];
  if (open) for (const p of s.products) rows.push({ key: `${key}-${p.id}`, label: <>{p.name} <span className="muted small">· {p.qty} units</span></>, sub: p.value, kind: 'ledger' });
  return rows;
}

/** Three cells (particulars, ledger amount, group amount); `split` draws the line between the two sides. */
function Cell({ r, split }: { r?: Row; split?: boolean }) {
  if (!r) return <><td className={split ? 'split' : ''} /><td /><td /></>;
  return (
    <>
      <td className={`${split ? 'split' : ''} ${r.kind === 'ledger' ? 'indent' : ''}`} onClick={r.onToggle} style={r.onToggle ? { cursor: 'pointer' } : undefined}>
        {r.onToggle && <span aria-hidden>{r.open ? '▾' : '▸'} </span>}
        {r.kind === 'ledger' ? r.label : <strong>{r.label}</strong>}
      </td>
      <td className="right muted">{r.sub != null ? amt(r.sub) : ''}</td>
      <td className="right">{r.amount != null ? <strong>{amt(r.amount)}</strong> : ''}</td>
    </>
  );
}

function TTable({ left, right, leftHead, rightHead, total }: { left: Row[]; right: Row[]; leftHead: string; rightHead: string; total: number }) {
  const n = Math.max(left.length, right.length);
  return (
    <table className="grid tb tform">
      <thead>
        <tr><th>{leftHead}</th><th /><th className="right">Amount</th><th className="split">{rightHead}</th><th /><th className="right">Amount</th></tr>
      </thead>
      <tbody>
        {Array.from({ length: n }, (_, i) => (
          <tr key={i}>
            <Cell r={left[i]} />
            <Cell r={right[i]} split />
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td><strong>Total</strong></td><td /><td className="right"><strong>{money(total)}</strong></td><td className="split"><strong>Total</strong></td><td /><td className="right"><strong>{money(total)}</strong></td></tr>
      </tfoot>
    </table>
  );
}

function useCollapse() {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggle = (k: string) => setCollapsed((c) => ({ ...c, [k]: !c[k] }));
  return { collapsed, setCollapsed, toggle };
}

/** Trading and profit & loss account for a period. */
export function ProfitLossPage() {
  const { session, rightsFor } = useAuth();
  const [from, setFrom] = useState(isoDay(session!.year.startDate));
  const [to, setTo] = useState(() => {
    const t = todayIso();
    return t > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : t;
  });
  const [pl, setPl] = useState<PL | null>(null);
  const [error, setError] = useState('');
  const { collapsed, setCollapsed, toggle } = useCollapse();

  useEffect(() => {
    setError('');
    api<PL>(`/books/profit-loss?${new URLSearchParams({ from, to })}`).then(setPl).catch((e) => setError(e.message));
  }, [from, to]);

  if (!rightsFor('accounts.profitLoss')?.canView) return <div className="page">You don't have access to the profit &amp; loss account.</div>;

  const allKeys = pl ? [...pl.trading.debit, ...pl.trading.credit, ...pl.profitLoss.debit, ...pl.profitLoss.credit].map((s) => s.group).concat('open-stock', 'close-stock') : [];
  const allCollapsed = allKeys.length > 0 && allKeys.every((k) => collapsed[k]);
  const gp = pl?.grossProfit ?? 0;
  const np = pl?.netProfit ?? 0;

  return (
    <div className="page" style={{ maxWidth: 1200 }}>
      <div className="form-head">
        <h2>Profit &amp; loss account</h2>
        <span className="grow" />
        <div className="filters" style={{ margin: 0 }}><PeriodFilter from={from} to={to} onFrom={setFrom} onTo={setTo} /></div>
        {pl && <button onClick={() => setCollapsed(allCollapsed ? {} : Object.fromEntries(allKeys.map((k) => [k, true])))}>{allCollapsed ? 'Show ledgers' : 'Groups only'}</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {pl && (
        <>
          <div className={np >= 0 ? 'notice' : 'error'} role="status">
            {np >= 0 ? 'Net profit' : 'Net loss'} ₹ {money(Math.abs(np))} for {dateFmt(pl.from)} to {dateFmt(pl.to)}
            {' · '}gross {gp >= 0 ? 'profit' : 'loss'} ₹ {money(Math.abs(gp))}
          </div>
          <h3>Trading account</h3>
          <TTable
            leftHead="Particulars (Dr)" rightHead="Particulars (Cr)" total={pl.trading.total}
            left={[
              ...stockRows('open-stock', 'Opening stock', pl.openingStock, collapsed, toggle),
              ...sectionRows(pl.trading.debit, collapsed, toggle),
              ...(gp > 0 ? [{ key: 'gp', label: 'Gross profit c/o', amount: gp, kind: 'line' as const }] : []),
            ]}
            right={[
              ...sectionRows(pl.trading.credit, collapsed, toggle),
              ...stockRows('close-stock', 'Closing stock (at cost)', pl.closingStock, collapsed, toggle),
              ...(gp < 0 ? [{ key: 'gl', label: 'Gross loss c/o', amount: -gp, kind: 'line' as const }] : []),
            ]}
          />
          <h3>Profit &amp; loss account</h3>
          <TTable
            leftHead="Particulars (Dr)" rightHead="Particulars (Cr)" total={pl.profitLoss.total}
            left={[
              ...(gp < 0 ? [{ key: 'glb', label: 'Gross loss b/f', amount: -gp, kind: 'line' as const }] : []),
              ...sectionRows(pl.profitLoss.debit, collapsed, toggle),
              ...(np > 0 ? [{ key: 'np', label: 'Net profit', amount: np, kind: 'line' as const }] : []),
            ]}
            right={[
              ...(gp > 0 ? [{ key: 'gpb', label: 'Gross profit b/f', amount: gp, kind: 'line' as const }] : []),
              ...sectionRows(pl.profitLoss.credit, collapsed, toggle),
              ...(np < 0 ? [{ key: 'nl', label: 'Net loss', amount: -np, kind: 'line' as const }] : []),
            ]}
          />
          <p className="muted small">
            Stock is valued at cost: quantity left in each batch × its cost rate. Click a group to show or hide its ledgers, a ledger to open its statement.
          </p>
        </>
      )}
    </div>
  );
}

/** Balance sheet as on a date. */
export function BalanceSheetPage() {
  const { session, rightsFor } = useAuth();
  const today = todayIso();
  const [asOf, setAsOf] = useState(today > isoDay(session!.year.endDate) ? isoDay(session!.year.endDate) : today);
  const [bs, setBs] = useState<BS | null>(null);
  const [error, setError] = useState('');
  const { collapsed, setCollapsed, toggle } = useCollapse();

  useEffect(() => {
    setError('');
    api<BS>(`/books/balance-sheet?asOf=${asOf}`).then(setBs).catch((e) => setError(e.message));
  }, [asOf]);

  if (!rightsFor('accounts.balanceSheet')?.canView) return <div className="page">You don't have access to the balance sheet.</div>;

  const allKeys = bs ? [...bs.liabilities, ...bs.assets].map((s) => s.group) : [];
  const allCollapsed = allKeys.length > 0 && allKeys.every((k) => collapsed[k]);
  const diff = bs?.openingDifference ?? 0;
  const diffRow = (v: number): Row => ({ key: 'diff', label: <>Difference in opening balances <span className="muted small">(openings not yet matched)</span></>, amount: v, kind: 'line' });

  return (
    <div className="page" style={{ maxWidth: 1200 }}>
      <div className="form-head">
        <h2>Balance sheet</h2>
        <span className="grow" />
        <label className="muted">As on <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} style={{ width: 160 }} /></label>
        {bs && <button onClick={() => setCollapsed(allCollapsed ? {} : Object.fromEntries(allKeys.map((k) => [k, true])))}>{allCollapsed ? 'Show ledgers' : 'Groups only'}</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {bs && (
        <>
          <div className={bs.balanced ? 'notice' : 'error'} role="status">
            {bs.balanced
              ? `Balanced: liabilities and assets both ₹ ${money(bs.totalAssets)} as on ${dateFmt(bs.asOf)}.`
              : `Does not balance: liabilities ₹ ${money(bs.totalLiabilities)}, assets ₹ ${money(bs.totalAssets)}. Use "Rebuild books" on the trial balance.`}
          </div>
          <TTable
            leftHead="Liabilities" rightHead="Assets" total={bs.totalAssets}
            left={[
              ...sectionRows(bs.liabilities, collapsed, toggle),
              {
                key: 'pl',
                label: <Link to="/books/profit-loss">Profit &amp; loss A/c <span className="muted small">({bs.netProfit >= 0 ? 'profit' : 'loss'} since {dateFmt(bs.profitFrom)})</span></Link>,
                amount: bs.netProfit, kind: 'line',
              },
              ...(diff > 0.004 ? [diffRow(diff)] : []),
            ]}
            right={[...sectionRows(bs.assets, collapsed, toggle), ...(diff < -0.004 ? [diffRow(-diff)] : [])]}
          />
          <p className="muted small">
            Closing stock is included under Current Assets at cost. Amounts in brackets are on the other side (e.g. input GST more than output GST).
          </p>
        </>
      )}
    </div>
  );
}
