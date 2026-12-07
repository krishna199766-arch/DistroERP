import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { PostingService } from './posting.service';
import { SALEABLE } from '../stock/stock.service';

const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Opening balance as a signed number: debit positive, credit negative. */
const openingOf = (p: { openingBalance: Prisma.Decimal; openingDrCr: string }) => Number(p.openingBalance) * (p.openingDrCr === 'CR' ? -1 : 1);

/** Account books built from LedgerEntry: ledger statement, day book, cash/bank book, trial balance. */
@Injectable()
export class BooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly posting: PostingService,
  ) {}

  private async range(user: SessionUser, from?: string, to?: string) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const f = day(from) ?? year.startDate;
    const t = day(to) ?? year.endDate;
    if (f > t) throw new BadRequestException('"From" date is after "To" date.');
    return { from: f, to: t };
  }

  /** Every ledger (customers, suppliers, cash, bank, system ledgers) for the ledger picker. */
  async ledgers(user: SessionUser) {
    await this.permissions.require(user, 'accounts.ledger', 'view');
    return this.prisma.party.findMany({
      where: { companyId: user.companyId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true, type: true, group: { select: { name: true } } },
    });
  }

  async ledgerStatement(user: SessionUser, ledgerId: number, from?: string, to?: string, menu = 'accounts.ledger') {
    await this.permissions.require(user, menu, 'view');
    const ledger = await this.prisma.party.findFirst({ where: { id: ledgerId, companyId: user.companyId }, include: { group: { select: { name: true } } } });
    if (!ledger) throw new NotFoundException('Ledger not found');
    const { from: f, to: t } = await this.range(user, from, to);

    const before = await this.prisma.ledgerEntry.aggregate({ where: { companyId: user.companyId, ledgerId, date: { lt: f } }, _sum: { debit: true, credit: true } });
    const opening = r2(openingOf(ledger) + Number(before._sum.debit ?? 0) - Number(before._sum.credit ?? 0));
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { companyId: user.companyId, ledgerId, date: { gte: f, lte: t } },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
    });
    // The "other side" of each entry: the other ledgers of the same document.
    const sources = [...new Set(rows.map((r) => `${r.sourceType}:${r.sourceId}`))];
    const others = sources.length
      ? await this.prisma.ledgerEntry.findMany({
          where: { OR: sources.map((s) => ({ sourceType: s.split(':')[0], sourceId: Number(s.split(':')[1]) })), ledgerId: { not: ledgerId } },
          include: { ledger: { select: { name: true } } },
        })
      : [];
    let running = opening;
    const entries = rows.map((r) => {
      const dr = Number(r.debit);
      const cr = Number(r.credit);
      running = r2(running + dr - cr);
      // Show the ledgers on the opposite side first (the ones this entry is "against").
      // Like a printed ledger: name the main account on the other side (the largest), not every tax line.
      const opp = others
        .filter((o) => o.sourceType === r.sourceType && o.sourceId === r.sourceId && (dr > 0 ? Number(o.credit) > 0 : Number(o.debit) > 0))
        .sort((a, b) => Number(b.debit) + Number(b.credit) - (Number(a.debit) + Number(a.credit)));
      const names = opp.length ? [opp[0].ledger.name] : [];
      return {
        id: r.id, date: r.date, docNo: r.docNo, sourceType: r.sourceType, sourceId: r.sourceId, narration: r.narration,
        against: names.length > 2 ? `${names[0]} + ${names.length - 1} more` : names.join(', '),
        debit: dr, credit: cr, balance: running,
      };
    });
    const totalDebit = r2(entries.reduce((s, e) => s + e.debit, 0));
    const totalCredit = r2(entries.reduce((s, e) => s + e.credit, 0));
    return {
      ledger: { id: ledger.id, code: ledger.code, name: ledger.name, type: ledger.type, group: ledger.group?.name ?? null },
      from: f, to: t, opening, entries, totalDebit, totalCredit, closing: r2(opening + totalDebit - totalCredit),
    };
  }

  /** Cash and bank books are ledger statements of a cash/bank account (own menu right). */
  async cashBook(user: SessionUser, accountId: number | undefined, from?: string, to?: string) {
    await this.permissions.require(user, 'accounts.cashbook', 'view');
    const accounts = await this.prisma.party.findMany({ where: { companyId: user.companyId, type: { in: ['CASH', 'BANK'] } }, orderBy: [{ type: 'desc' }, { name: 'asc' }], select: { id: true, name: true, type: true } });
    const id = accountId ?? accounts[0]?.id;
    if (!id || !accounts.some((a) => a.id === id)) throw new BadRequestException('Choose a cash or bank account.');
    return { accounts, ...(await this.ledgerStatement(user, id, from, to, 'accounts.cashbook')) };
  }

  /** All documents in a period with their debit/credit lines. */
  async dayBook(user: SessionUser, from?: string, to?: string) {
    await this.permissions.require(user, 'accounts.daybook', 'view');
    const { from: f, to: t } = await this.range(user, from, to);
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { companyId: user.companyId, date: { gte: f, lte: t } },
      orderBy: [{ date: 'asc' }, { sourceType: 'asc' }, { sourceId: 'asc' }, { debit: 'desc' }],
      include: { ledger: { select: { name: true } } },
    });
    const docs = new Map<string, { date: Date; docNo: string; sourceType: string; sourceId: number; narration: string | null; amount: number; lines: { ledger: string; debit: number; credit: number }[] }>();
    for (const r of rows) {
      const k = `${r.sourceType}:${r.sourceId}`;
      const d = docs.get(k) ?? { date: r.date, docNo: r.docNo, sourceType: r.sourceType, sourceId: r.sourceId, narration: r.narration, amount: 0, lines: [] };
      d.lines.push({ ledger: r.ledger.name, debit: Number(r.debit), credit: Number(r.credit) });
      d.amount = r2(d.amount + Number(r.debit));
      docs.set(k, d);
    }
    const list = [...docs.values()].sort((a, b) => a.date.getTime() - b.date.getTime() || a.docNo.localeCompare(b.docNo));
    return {
      from: f, to: t, documents: list,
      totalDebit: r2(rows.reduce((s, r) => s + Number(r.debit), 0)),
      totalCredit: r2(rows.reduce((s, r) => s + Number(r.credit), 0)),
    };
  }

  /** Closing balance of every ledger as of a date, grouped by account group; debits must equal credits. */
  async trialBalance(user: SessionUser, asOf?: string) {
    await this.permissions.require(user, 'accounts.trialBalance', 'view');
    const { to } = await this.range(user, undefined, asOf);
    const [ledgers, sums, groups] = await Promise.all([
      this.prisma.party.findMany({ where: { companyId: user.companyId }, select: { id: true, name: true, type: true, groupId: true, openingBalance: true, openingDrCr: true } }),
      this.prisma.ledgerEntry.groupBy({ by: ['ledgerId'], where: { companyId: user.companyId, date: { lte: to } }, _sum: { debit: true, credit: true } }),
      this.prisma.accountGroup.findMany({ where: { companyId: user.companyId } }),
    ]);
    const root = (gid: number | null): { id: number | null; name: string; nature: string; sequence: number } => {
      let g = groups.find((x) => x.id === gid);
      if (!g) return { id: null, name: 'Not grouped', nature: 'ASSET', sequence: 999 };
      while (g.parentId) {
        const p = groups.find((x) => x.id === g!.parentId);
        if (!p) break;
        g = p;
      }
      return { id: g.id, name: g.name, nature: g.nature, sequence: g.sequence };
    };
    const order: Record<string, number> = { LIABILITY: 1, ASSET: 2, INCOME: 3, EXPENSE: 4 };

    let openingTotal = 0;
    const byGroup = new Map<string, { group: string; nature: string; sequence: number; ledgers: { id: number; name: string; group: string | null; debit: number; credit: number }[]; debit: number; credit: number }>();
    for (const l of ledgers) {
      const s = sums.find((x) => x.ledgerId === l.id);
      const opening = openingOf(l);
      openingTotal = r2(openingTotal + opening);
      const bal = r2(opening + Number(s?._sum.debit ?? 0) - Number(s?._sum.credit ?? 0));
      if (Math.abs(bal) < 0.005) continue;
      const g = root(l.groupId);
      const own = groups.find((x) => x.id === l.groupId)?.name ?? null;
      const key = g.name;
      const row = byGroup.get(key) ?? { group: g.name, nature: g.nature, sequence: g.sequence, ledgers: [], debit: 0, credit: 0 };
      row.ledgers.push({ id: l.id, name: l.name, group: own !== g.name ? own : null, debit: bal > 0 ? bal : 0, credit: bal < 0 ? -bal : 0 });
      row.debit = r2(row.debit + (bal > 0 ? bal : 0));
      row.credit = r2(row.credit + (bal < 0 ? -bal : 0));
      byGroup.set(key, row);
    }
    const out = [...byGroup.values()]
      .map((g) => ({ ...g, ledgers: g.ledgers.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => (order[a.nature] ?? 9) - (order[b.nature] ?? 9) || a.sequence - b.sequence);
    let totalDebit = r2(out.reduce((s, g) => s + g.debit, 0));
    let totalCredit = r2(out.reduce((s, g) => s + g.credit, 0));
    // Opening stock is not a ledger but is part of the openings (debit side), as in a printed trial balance.
    const first = await this.prisma.financialYear.findFirst({ where: { companyId: user.companyId }, orderBy: { startDate: 'asc' } });
    const openingStock = first ? (await this.stockValue(user.companyId, first.startDate, false)).value : 0;
    totalDebit = r2(totalDebit + openingStock);
    // Opening balances entered on parties rarely balance on their own (capital etc. not entered yet).
    const openingDifference = r2(openingTotal + openingStock);
    if (openingDifference > 0) totalCredit = r2(totalCredit + openingDifference);
    if (openingDifference < 0) totalDebit = r2(totalDebit - openingDifference);
    return { asOf: to, groups: out, openingStock, openingDifference, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.01 };
  }

  // ---------- Final accounts ----------

  /** Chart of accounts with a resolver from any group to its top-level group. */
  async chart(companyId: number) {
    const groups = await this.prisma.accountGroup.findMany({ where: { companyId } });
    const root = (gid: number | null) => {
      let g = groups.find((x) => x.id === gid);
      if (!g) return { name: 'Not grouped', nature: 'ASSET', sequence: 999 };
      while (g.parentId) {
        const p = groups.find((x) => x.id === g!.parentId);
        if (!p) break;
        g = p;
      }
      return { name: g.name, nature: g.nature, sequence: g.sequence };
    };
    const own = (gid: number | null) => groups.find((x) => x.id === gid)?.name ?? null;
    return { root, own };
  }

  /**
   * Signed balance (debit positive) of every ledger from the entries in [from, to].
   * The ledger's opening balance is included when the period starts at the beginning of the books.
   */
  private async balances(companyId: number, from: Date | null, to: Date, withOpening: boolean, excludeYearClose = false) {
    const [ledgers, sums] = await Promise.all([
      this.prisma.party.findMany({ where: { companyId }, select: { id: true, name: true, groupId: true, openingBalance: true, openingDrCr: true } }),
      this.prisma.ledgerEntry.groupBy({
        by: ['ledgerId'],
        where: { companyId, date: { ...(from ? { gte: from } : {}), lte: to }, ...(excludeYearClose ? { sourceType: { not: 'YEAR_CLOSE' } } : {}) },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const sum = new Map(sums.map((s) => [s.ledgerId, Number(s._sum.debit ?? 0) - Number(s._sum.credit ?? 0)]));
    let openingTotal = 0;
    const rows = ledgers.map((l) => {
      const opening = withOpening ? openingOf(l) : 0;
      openingTotal = r2(openingTotal + opening);
      return { id: l.id, name: l.name, groupId: l.groupId, balance: r2(opening + (sum.get(l.id) ?? 0)) };
    });
    return { rows, openingTotal };
  }

  /** Stock at cost: quantity of every batch (purchased + free − sold − free out) × the batch's cost rate. */
  async stockValue(companyId: number, date: Date, inclusive: boolean) {
    const moves = await this.prisma.stockMovement.groupBy({
      by: ['batchId'],
      // Damaged / expired stock in non-saleable godowns has no value in the accounts
      where: { AND: [{ companyId, date: inclusive ? { lte: date } : { lt: date } }, SALEABLE] },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const batches = await this.prisma.batch.findMany({
      where: { id: { in: moves.map((m) => m.batchId) } },
      select: { id: true, costRate: true, product: { select: { id: true, name: true } } },
    });
    const byProduct = new Map<number, { id: number; name: string; qty: number; value: number }>();
    for (const m of moves) {
      const qty = Number(m._sum.qtyIn ?? 0) + Number(m._sum.freeIn ?? 0) - Number(m._sum.qtyOut ?? 0) - Number(m._sum.freeOut ?? 0);
      if (Math.abs(qty) < 0.0005) continue;
      const b = batches.find((x) => x.id === m.batchId)!;
      const p = byProduct.get(b.product.id) ?? { id: b.product.id, name: b.product.name, qty: 0, value: 0 };
      p.qty = Math.round((p.qty + qty) * 1000) / 1000;
      p.value = r2(p.value + qty * Number(b.costRate));
      byProduct.set(b.product.id, p);
    }
    const products = [...byProduct.values()].filter((p) => Math.abs(p.qty) >= 0.0005).sort((a, b) => b.value - a.value);
    return { value: r2(products.reduce((s, p) => s + p.value, 0)), products };
  }

  /**
   * Trading and profit & loss account for a period.
   * Trading: opening stock + purchases + direct expenses vs sales + direct incomes + closing stock → gross profit.
   * P&L: indirect expenses vs gross profit + indirect incomes → net profit.
   */
  async profitLoss(user: SessionUser, from?: string, to?: string, menu = 'accounts.profitLoss') {
    await this.permissions.require(user, menu, 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const { from: f, to: t } = await this.range(user, from, to);
    return this.computeProfitLoss(user.companyId, f < year.startDate ? year.startDate : f, t);
  }

  /** Start of the books (first financial year). */
  private async booksStart(companyId: number) {
    const first = await this.prisma.financialYear.findFirst({ where: { companyId }, orderBy: { startDate: 'asc' } });
    return first?.startDate ?? null;
  }

  /**
   * P&L for [f, t]. Only that period's entries count (earlier years are closed into reserves or shown on the
   * balance sheet), except that a period starting with the books also takes the P&L ledgers' opening balances.
   * Year-closing entries are never part of a P&L.
   */
  private async computeProfitLoss(companyId: number, f: Date, t: Date) {
    const start = await this.booksStart(companyId);
    const fromBooksStart = !start || f.getTime() <= start.getTime();
    const [{ rows }, chart, opening, closing] = await Promise.all([
      this.balances(companyId, fromBooksStart ? null : f, t, fromBooksStart, true),
      this.chart(companyId),
      this.stockValue(companyId, f, false),
      this.stockValue(companyId, t, true),
    ]);
    const DIRECT = new Set(['Sales Accounts', 'Direct Incomes', 'Purchase Accounts', 'Direct Expenses']);
    type Sec = { group: string; sequence: number; amount: number; ledgers: { id: number; name: string; group: string | null; amount: number }[] };
    const sections = { tradingDr: new Map<string, Sec>(), tradingCr: new Map<string, Sec>(), plDr: new Map<string, Sec>(), plCr: new Map<string, Sec>() };
    for (const l of rows) {
      if (Math.abs(l.balance) < 0.005) continue;
      const g = chart.root(l.groupId);
      if (g.nature !== 'INCOME' && g.nature !== 'EXPENSE') continue;
      const income = g.nature === 'INCOME';
      const key = (DIRECT.has(g.name) ? 'trading' : 'pl') + (income ? 'Cr' : 'Dr') as keyof typeof sections;
      // Amount on its natural side: expenses as debits, incomes as credits (returns show as negatives).
      const amount = income ? -l.balance : l.balance;
      const sec = sections[key].get(g.name) ?? { group: g.name, sequence: g.sequence, amount: 0, ledgers: [] };
      const own = chart.own(l.groupId);
      sec.ledgers.push({ id: l.id, name: l.name, group: own !== g.name ? own : null, amount });
      sec.amount = r2(sec.amount + amount);
      sections[key].set(g.name, sec);
    }
    const list = (m: Map<string, Sec>) =>
      [...m.values()].sort((a, b) => a.sequence - b.sequence).map(({ sequence: _s, ...s }) => ({ ...s, ledgers: s.ledgers.sort((a, b) => b.amount - a.amount) }));
    const total = (m: Map<string, Sec>) => r2([...m.values()].reduce((s, x) => s + x.amount, 0));
    const grossProfit = r2(total(sections.tradingCr) + closing.value - opening.value - total(sections.tradingDr));
    const netProfit = r2(grossProfit + total(sections.plCr) - total(sections.plDr));
    const tradingTotal = r2(Math.max(opening.value + total(sections.tradingDr) + Math.max(grossProfit, 0), total(sections.tradingCr) + closing.value + Math.max(-grossProfit, 0)));
    const plTotal = r2(Math.max(total(sections.plDr) + Math.max(netProfit, 0) + Math.max(-grossProfit, 0), total(sections.plCr) + Math.max(grossProfit, 0) + Math.max(-netProfit, 0)));
    return {
      from: f, to: t,
      openingStock: opening, closingStock: closing,
      trading: { debit: list(sections.tradingDr), credit: list(sections.tradingCr), total: tradingTotal },
      profitLoss: { debit: list(sections.plDr), credit: list(sections.plCr), total: plTotal },
      grossProfit, netProfit,
    };
  }

  /**
   * Balance sheet as on a date: liabilities (with this year's profit) against assets (with closing stock).
   * Openings that were never matched (capital, earlier stock) show as "Difference in opening balances".
   */
  async balanceSheet(user: SessionUser, asOf?: string) {
    await this.permissions.require(user, 'accounts.balanceSheet', 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const { to } = await this.range(user, undefined, asOf);
    const start = (await this.booksStart(user.companyId)) ?? year.startDate;
    const firstYear = year.startDate.getTime() <= start.getTime();
    const [{ rows, openingTotal }, chart, pl, openStock, yearStartStock, current] = await Promise.all([
      this.balances(user.companyId, null, to, true),
      this.chart(user.companyId),
      this.computeProfitLoss(user.companyId, year.startDate, to),
      // Opening stock of the books (part of the opening balances), and stock when this year began
      this.stockValue(user.companyId, start, false),
      firstYear ? Promise.resolve(null) : this.stockValue(user.companyId, year.startDate, false),
      firstYear ? Promise.resolve(null) : this.balances(user.companyId, year.startDate, to, false, true),
    ]);
    type Sec = { group: string; sequence: number; amount: number; ledgers: { id: number | null; name: string; group: string | null; amount: number }[] };
    const liab = new Map<string, Sec>();
    const assets = new Map<string, Sec>();
    const add = (m: Map<string, Sec>, group: string, sequence: number, line: Sec['ledgers'][number]) => {
      const sec = m.get(group) ?? { group, sequence, amount: 0, ledgers: [] };
      sec.ledgers.push(line);
      sec.amount = r2(sec.amount + line.amount);
      m.set(group, sec);
    };
    // Earlier years: profit in P&L ledgers not yet closed into reserves, and the stock built up before this year.
    let earlierUnclosed = 0;
    for (const l of rows) {
      const g = chart.root(l.groupId);
      if (g.nature !== 'INCOME' && g.nature !== 'EXPENSE') continue;
      const thisYear = current?.rows.find((x) => x.id === l.id)?.balance ?? (firstYear ? l.balance : 0);
      earlierUnclosed = r2(earlierUnclosed - (l.balance - thisYear));
    }
    const earlierStock = yearStartStock ? r2(yearStartStock.value - openStock.value) : 0;
    if (Math.abs(earlierUnclosed) >= 0.005) add(liab, 'Capital Account', 1, { id: null, name: 'Profit of earlier years (not yet closed)', group: 'Reserves and Surplus', amount: earlierUnclosed });
    if (Math.abs(earlierStock) >= 0.005) add(liab, 'Capital Account', 1, { id: null, name: 'Stock built up in earlier years', group: 'Reserves and Surplus', amount: earlierStock });
    for (const l of rows) {
      if (Math.abs(l.balance) < 0.005) continue;
      const g = chart.root(l.groupId);
      if (g.nature === 'INCOME' || g.nature === 'EXPENSE') continue;
      const own = chart.own(l.groupId);
      const line = { id: l.id, name: l.name, group: own !== g.name ? own : null, amount: 0 };
      if (g.nature === 'LIABILITY') add(liab, g.name, g.sequence, { ...line, amount: -l.balance });
      else add(assets, g.name, g.sequence, { ...line, amount: l.balance });
    }
    if (Math.abs(pl.closingStock.value) >= 0.005) add(assets, 'Current Assets', 12, { id: null, name: 'Closing stock (at cost)', group: 'Stock-in-hand', amount: pl.closingStock.value });
    const list = (m: Map<string, Sec>) =>
      [...m.values()].sort((a, b) => a.sequence - b.sequence).map(({ sequence: _s, ...s }) => ({ ...s, ledgers: s.ledgers.sort((a, b) => b.amount - a.amount) }));
    const sum = (m: Map<string, Sec>) => r2([...m.values()].reduce((s, x) => s + x.amount, 0));
    // Debit-side openings (assets, opening stock) not matched by capital or other credits.
    const openingDifference = r2(openingTotal + openStock.value);
    const totalLiabilities = r2(sum(liab) + pl.netProfit + Math.max(openingDifference, 0));
    const totalAssets = r2(sum(assets) + Math.max(-openingDifference, 0));
    return {
      asOf: to,
      liabilities: list(liab), assets: list(assets),
      netProfit: pl.netProfit, profitFrom: year.startDate,
      openingDifference, openingStock: openStock.value, closingStock: pl.closingStock.value,
      totalLiabilities, totalAssets, balanced: Math.abs(totalLiabilities - totalAssets) < 0.01,
    };
  }

  async rebuild(user: SessionUser) {
    await this.permissions.require(user, 'master.company', 'edit');
    return this.posting.rebuild(user.companyId);
  }
}
