import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { PostingService } from '../accounts/posting.service';
import { BooksService } from '../accounts/books.service';
import { SALEABLE, StockService } from '../stock/stock.service';

const MENU = 'tools.periodClose';
const DAY = 86400000;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);

interface Check { name: string; ok: boolean; level: 'error' | 'warning'; detail: string; items: string[] }

/**
 * Period closing (module 39): day end report with exceptions, locking the books up to a day,
 * month end checks, and year end (closing P&L into reserves, opening the next year).
 */
@Injectable()
export class ClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
    private readonly books: BooksService,
    private readonly stock: StockService,
  ) {}

  async status(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const years = await this.prisma.financialYear.findMany({ where: { companyId: user.companyId }, orderBy: { startDate: 'asc' } });
    const next = years.find((y) => y.startDate.getTime() === year.endDate.getTime() + DAY) ?? null;
    const closing = await this.prisma.ledgerEntry.findFirst({ where: { companyId: user.companyId, sourceType: 'YEAR_CLOSE', sourceId: year.id }, select: { docNo: true, date: true } });
    return { year, years, next, closingEntry: closing };
  }

  // ───────────── day end ─────────────

  async dayEnd(user: SessionUser, date?: string) {
    await this.permissions.require(user, MENU, 'view');
    const c = user.companyId;
    const d = day(date) ?? todayUtc();
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const saved = { companyId: c, status: 'SAVED', docDate: d };

    const [sales, cancelledSales, purchases, sret, pret, vouchers, expenses, challans, transfers] = await Promise.all([
      this.prisma.sale.findMany({ where: saved, select: { id: true, docNo: true, billType: true, netAmount: true, costAmount: true, printCount: true, customerName: true } }),
      this.prisma.sale.count({ where: { companyId: c, status: 'CANCELLED', docDate: d } }),
      this.prisma.purchase.aggregate({ where: saved, _sum: { netAmount: true }, _count: true }),
      this.prisma.returnDoc.aggregate({ where: { ...saved, kind: 'SALES' }, _sum: { netAmount: true }, _count: true }),
      this.prisma.returnDoc.aggregate({ where: { ...saved, kind: 'PURCHASE' }, _sum: { netAmount: true }, _count: true }),
      this.prisma.voucher.groupBy({ by: ['type', 'mode'], where: { companyId: c, status: { in: ['SAVED', 'BOUNCED'] }, docDate: d, type: { in: ['RECEIPT', 'PAYMENT'] } }, _sum: { amount: true }, _count: true }),
      this.prisma.journal.aggregate({ where: { ...saved, type: 'EXPENSE' }, _sum: { amount: true }, _count: true }),
      this.prisma.deliveryChallan.count({ where: saved }),
      this.prisma.stockTransfer.count({ where: saved }),
    ]);

    // Cash in hand: opening and closing of every cash account for the day
    const cashAccounts = await this.prisma.party.findMany({ where: { companyId: c, type: 'CASH' }, select: { id: true, name: true, openingBalance: true, openingDrCr: true } });
    const cash = await Promise.all(
      cashAccounts.map(async (a) => {
        const [before, on] = await Promise.all([
          this.prisma.ledgerEntry.aggregate({ where: { companyId: c, ledgerId: a.id, date: { lt: d } }, _sum: { debit: true, credit: true } }),
          this.prisma.ledgerEntry.aggregate({ where: { companyId: c, ledgerId: a.id, date: d }, _sum: { debit: true, credit: true } }),
        ]);
        const opening = r2(n(a.openingBalance) * (a.openingDrCr === 'CR' ? -1 : 1) + n(before._sum.debit) - n(before._sum.credit));
        return { id: a.id, name: a.name, opening, received: n(on._sum.debit), paid: n(on._sum.credit), closing: r2(opening + n(on._sum.debit) - n(on._sum.credit)) };
      }),
    );

    const money = (type: string) => {
      const rows = vouchers.filter((v) => v.type === type);
      return {
        count: rows.reduce((s, v) => s + v._count, 0),
        total: r2(rows.reduce((s, v) => s + n(v._sum.amount), 0)),
        byMode: Object.fromEntries(rows.map((v) => [v.mode, r2(n(v._sum.amount))])),
      };
    };
    const summary = {
      date: d,
      sales: {
        count: sales.length, cancelled: cancelledSales,
        total: r2(sales.reduce((s, x) => s + n(x.netAmount), 0)),
        cash: r2(sales.filter((x) => x.billType === 'CASH').reduce((s, x) => s + n(x.netAmount), 0)),
        credit: r2(sales.filter((x) => x.billType !== 'CASH').reduce((s, x) => s + n(x.netAmount), 0)),
        cost: r2(sales.reduce((s, x) => s + n(x.costAmount), 0)),
      },
      salesReturns: { count: sret._count, total: r2(n(sret._sum.netAmount)) },
      purchases: { count: purchases._count, total: r2(n(purchases._sum.netAmount)) },
      purchaseReturns: { count: pret._count, total: r2(n(pret._sum.netAmount)) },
      receipts: money('RECEIPT'),
      payments: money('PAYMENT'),
      expenses: { count: expenses._count, total: r2(n(expenses._sum.amount)) },
      challans, transfers,
      cash,
    };

    // Exceptions: things to look at before closing the day
    const checks: Check[] = [];
    const add = (name: string, level: Check['level'], items: string[], okDetail: string, badDetail: string) =>
      checks.push({ name, level, ok: !items.length, detail: items.length ? badDetail.replace('{n}', String(items.length)) : okDetail, items: items.slice(0, 15) });

    add('Every bill printed', 'warning', sales.filter((s) => s.printCount === 0).map((s) => `${s.docNo} · ${s.customerName}`), 'All bills of the day are printed', '{n} bills not printed yet');

    const below = await this.prisma.saleLine.findMany({
      where: { sale: saved },
      select: { qty: true, rate: true, discPct: true, costRate: true, product: { select: { name: true } }, sale: { select: { docNo: true } } },
    });
    add('No sale below cost', 'warning',
      below.filter((l) => n(l.qty) > 0 && n(l.rate) * (1 - n(l.discPct) / 100) < n(l.costRate) - 0.005).map((l) => `${l.sale.docNo}: ${l.product.name} at ${(n(l.rate) * (1 - n(l.discPct) / 100)).toFixed(2)}, cost ${n(l.costRate).toFixed(2)}`),
      'Every line sold at or above cost', '{n} lines sold below cost');

    const dueCheques = await this.prisma.voucher.findMany({
      where: { companyId: c, type: 'RECEIPT', mode: 'CHEQUE', status: 'SAVED', chequeDate: { lte: d } },
      select: { id: true, docNo: true, chequeNo: true, chequeDate: true, amount: true, accountId: true, party: { select: { name: true } } },
    });
    const clearedIds = new Set((await this.prisma.bankRecon.findMany({ where: { companyId: c, sourceType: 'RECEIPT', sourceId: { in: dueCheques.map((v) => v.id) } } })).map((r) => r.sourceId));
    add('Cheques due are deposited / cleared', 'warning',
      dueCheques.filter((v) => !clearedIds.has(v.id)).map((v) => `Cheque ${v.chequeNo} · ${v.party.name} · ₹ ${n(v.amount).toFixed(2)} · dated ${fmt(v.chequeDate!)}`),
      'No cheque waiting for the bank', '{n} cheques due and not yet cleared in the bank (Bank reconciliation)');

    const oldChallans = await this.prisma.deliveryChallan.findMany({
      where: { companyId: c, status: 'SAVED', docDate: { lte: new Date(d.getTime() - 7 * DAY) } },
      include: { lines: { select: { id: true, qty: true } } },
    });
    const billedDc = oldChallans.length
      ? await this.prisma.saleLine.groupBy({ by: ['dcLineId'], where: { dcLineId: { in: oldChallans.flatMap((x) => x.lines.map((l) => l.id)) }, sale: { status: 'SAVED' } }, _sum: { qty: true } })
      : [];
    add('Challans billed within a week', 'warning',
      oldChallans
        .filter((x) => x.lines.some((l) => n(l.qty) - n(billedDc.find((b) => b.dcLineId === l.id)?._sum.qty) > 0.0005))
        .map((x) => `${x.docNo} · ${x.customerName} · ${fmt(x.docDate)}`),
      'No old unbilled challans', '{n} challans older than 7 days still not fully billed');

    const drafts = await this.prisma.stockCount.findMany({ where: { companyId: c, fyId: user.fyId, status: 'DRAFT' }, select: { docNo: true, kind: true, docDate: true } });
    add('No stock count left in draft', 'warning', drafts.map((x) => `${x.docNo} (${x.kind.toLowerCase().replace('_', '-')}) of ${fmt(x.docDate)}`), 'No drafts', '{n} stock counts / adjustments not posted');

    const expired = await this.prisma.stockMovement.groupBy({
      by: ['batchId'],
      where: { AND: [{ companyId: c, batch: { expiryDate: { lte: d } } }, SALEABLE] },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const expiredIds = expired.filter((e) => n(e._sum.qtyIn) + n(e._sum.freeIn) - n(e._sum.qtyOut) - n(e._sum.freeOut) > 0.0005).map((e) => e.batchId);
    const expiredBatches = expiredIds.length ? await this.prisma.batch.findMany({ where: { id: { in: expiredIds } }, include: { product: { select: { name: true } } } }) : [];
    add('No expired stock in saleable godowns', 'warning', expiredBatches.map((b) => `${b.product.name} batch ${b.batchNo} expired ${fmt(b.expiryDate!)}`),
      'Nothing expired on the shelves', '{n} expired batches still in saleable stock (move them with Stock transfer → Expired stock)');

    const allBatches = await this.prisma.stockMovement.groupBy({ by: ['batchId'], where: { companyId: c }, _sum: { qtyIn: true } });
    const neg = (await this.stock.batchQtyByGodown(this.prisma, c, allBatches.map((b) => b.batchId))).filter((r) => r.qty < -0.0005);
    const negB = neg.length ? await this.prisma.batch.findMany({ where: { id: { in: neg.map((x) => x.batchId) } }, include: { product: { select: { name: true } } } }) : [];
    add('No negative stock', 'error', neg.map((x) => { const b = negB.find((y) => y.id === x.batchId); return `${b?.product.name} batch ${b?.batchNo}: ${x.qty}`; }), 'No batch below zero in any godown', '{n} batches below zero');

    const future = await this.prisma.sale.findMany({ where: { companyId: c, fyId: user.fyId, status: 'SAVED', docDate: { gt: todayUtc() } }, select: { docNo: true, docDate: true } });
    add('No bills dated in the future', 'warning', future.map((x) => `${x.docNo} dated ${fmt(x.docDate)}`), 'None', '{n} bills carry a future date');

    const locked = !!year.lockedUpto && year.lockedUpto.getTime() >= d.getTime();
    return { summary, checks, lockedUpto: year.lockedUpto, locked, canLock: !year.isClosed && !locked && d <= year.endDate && d >= year.startDate };
  }

  // ───────────── lock ─────────────

  /** Locks the books up to (and including) a day; an empty date removes the lock. */
  async setLock(user: SessionUser, upto?: string | null) {
    await this.permissions.require(user, MENU, 'edit');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed; reopen the year to change its lock.`);
    const d = upto ? day(upto) : null;
    if (upto && !d) throw new BadRequestException('Lock date is not a valid date.');
    if (d && (d < year.startDate || d > year.endDate)) throw new BadRequestException(`Lock date must be inside financial year ${year.name}.`);
    if (d && d > todayUtc()) throw new BadRequestException('The books cannot be locked beyond today.');
    if (d && !year.lockedUpto || (d && year.lockedUpto && d > year.lockedUpto)) {
      // Locking forward: nothing that would be locked may still be waiting
      const drafts = await this.prisma.stockCount.count({ where: { companyId: user.companyId, fyId: year.id, status: 'DRAFT', docDate: { lte: d! } } });
      if (drafts) throw new BadRequestException(`${drafts} stock count${drafts > 1 ? 's are' : ' is'} still in draft on or before ${fmt(d!)}; post or cancel ${drafts > 1 ? 'them' : 'it'} first.`);
    }
    const updated = await this.prisma.financialYear.update({ where: { id: year.id }, data: { lockedUpto: d } });
    await this.audit.log(user, 'Period lock', String(year.id), d ? 'LOCK' : 'UNLOCK', { lockedUpto: year.lockedUpto ? fmt(year.lockedUpto) : null }, { lockedUpto: d ? fmt(d) : null });
    return updated;
  }

  // ───────────── month end ─────────────

  async monthEnd(user: SessionUser, month?: string) {
    await this.permissions.require(user, MENU, 'view');
    const c = user.companyId;
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const m = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : todayUtc().toISOString().slice(0, 7);
    const from = new Date(`${m}-01T00:00:00Z`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
    if (to < year.startDate || from > year.endDate) throw new BadRequestException(`${m} is outside financial year ${year.name}.`);
    const checks: Check[] = [];
    const add = (name: string, level: Check['level'], items: string[], okDetail: string, badDetail: string) =>
      checks.push({ name, level, ok: !items.length, detail: items.length ? badDetail.replace('{n}', String(items.length)) : okDetail, items: items.slice(0, 15) });

    const tb = await this.books.trialBalance(user, to.toISOString().slice(0, 10));
    checks.push({ name: 'Trial balance tallies', level: 'error', ok: tb.balanced, detail: tb.balanced ? `Debit = credit = ₹ ${tb.totalDebit.toFixed(2)}` : `Debit ₹ ${tb.totalDebit.toFixed(2)} vs credit ₹ ${tb.totalCredit.toFixed(2)}`, items: [] });

    const sums = await this.prisma.ledgerEntry.groupBy({ by: ['docNo', 'sourceType', 'sourceId'], where: { companyId: c, date: { gte: from, lte: to } }, _sum: { debit: true, credit: true } });
    add('Every document of the month balances', 'error', sums.filter((s) => Math.abs(n(s._sum.debit) - n(s._sum.credit)) > 0.004).map((s) => `${s.docNo}: Dr ${n(s._sum.debit).toFixed(2)} ≠ Cr ${n(s._sum.credit).toFixed(2)}`),
      `${sums.length} documents balance`, '{n} documents do not balance (Trial balance → Rebuild books)');

    const drafts = await this.prisma.stockCount.findMany({ where: { companyId: c, status: 'DRAFT', docDate: { gte: from, lte: to } }, select: { docNo: true } });
    add('Stock counts of the month posted', 'error', drafts.map((x) => x.docNo), 'None in draft', '{n} stock counts / adjustments still in draft');

    const pend = await this.prisma.voucher.findMany({ where: { companyId: c, type: { in: ['RECEIPT', 'PAYMENT'] }, mode: 'CHEQUE', status: 'SAVED', chequeDate: { gte: from, lte: to } }, select: { id: true, type: true, docNo: true, chequeNo: true, amount: true } });
    const rec = new Set((await this.prisma.bankRecon.findMany({ where: { companyId: c, sourceId: { in: pend.map((p) => p.id) }, sourceType: { in: ['RECEIPT', 'PAYMENT'] } } })).map((r) => `${r.sourceType}:${r.sourceId}`));
    add('Cheques of the month reconciled', 'warning', pend.filter((p) => !rec.has(`${p.type}:${p.id}`)).map((p) => `${p.docNo} · cheque ${p.chequeNo} · ₹ ${n(p.amount).toFixed(2)}`),
      'All cheques have a bank date', '{n} cheques without a bank date (Bank reconciliation)');

    const dcs = await this.prisma.deliveryChallan.findMany({ where: { companyId: c, status: 'SAVED', docDate: { gte: from, lte: to } }, include: { lines: { select: { id: true, qty: true } } } });
    const billed = dcs.length ? await this.prisma.saleLine.groupBy({ by: ['dcLineId'], where: { dcLineId: { in: dcs.flatMap((x) => x.lines.map((l) => l.id)) }, sale: { status: 'SAVED' } }, _sum: { qty: true } }) : [];
    add('Challans of the month billed', 'warning',
      dcs.filter((x) => x.lines.some((l) => n(l.qty) - n(billed.find((b) => b.dcLineId === l.id)?._sum.qty) > 0.0005)).map((x) => `${x.docNo} · ${x.customerName}`),
      'All challans billed', '{n} challans not fully billed (GST is due on the supply)');

    const unprinted = await this.prisma.sale.findMany({ where: { companyId: c, status: 'SAVED', printCount: 0, docDate: { gte: from, lte: to } }, select: { docNo: true } });
    add('All bills printed', 'warning', unprinted.map((x) => x.docNo), 'All printed', '{n} bills never printed');

    const lockTo = to > year.endDate ? year.endDate : to;
    const locked = !!year.lockedUpto && year.lockedUpto >= lockTo;
    const pl = await this.books.profitLoss(user, from.toISOString().slice(0, 10), lockTo.toISOString().slice(0, 10));
    return {
      month: m, from, to: lockTo, checks, lockedUpto: year.lockedUpto, locked,
      canLock: !year.isClosed && !locked && lockTo <= todayUtc() && checks.every((x) => x.ok || x.level !== 'error'),
      result: { grossProfit: pl.grossProfit, netProfit: pl.netProfit },
    };
  }

  // ───────────── year end ─────────────

  /** Readiness for closing the logged-in year. */
  async yearEndCheck(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const checks: Check[] = [];
    const add = (name: string, level: Check['level'], items: string[], okDetail: string, badDetail: string) =>
      checks.push({ name, level, ok: !items.length, detail: items.length ? badDetail.replace('{n}', String(items.length)) : okDetail, items: items.slice(0, 15) });
    // YEAR_END_ANY_TIME=true lets a test copy of the data be closed before the year is over.
    if (todayUtc() <= year.endDate && process.env.YEAR_END_ANY_TIME !== 'true') checks.push({ name: 'Year is over', level: 'error', ok: false, detail: `${year.name} runs until ${fmt(year.endDate)}.`, items: [] });
    else checks.push({ name: 'Year is over', level: 'error', ok: true, detail: `Ended ${fmt(year.endDate)}`, items: [] });
    const tb = await this.books.trialBalance(user, year.endDate.toISOString().slice(0, 10));
    checks.push({ name: 'Trial balance tallies', level: 'error', ok: tb.balanced, detail: tb.balanced ? 'Balanced' : `Debit ₹ ${tb.totalDebit.toFixed(2)} vs credit ₹ ${tb.totalCredit.toFixed(2)}`, items: [] });
    const drafts = await this.prisma.stockCount.findMany({ where: { companyId: user.companyId, fyId: year.id, status: 'DRAFT' }, select: { docNo: true } });
    add('No stock count in draft', 'error', drafts.map((d) => d.docNo), 'None', '{n} drafts must be posted or cancelled');
    const bs = await this.books.balanceSheet(user, year.endDate.toISOString().slice(0, 10));
    checks.push({ name: 'Balance sheet tallies', level: 'error', ok: bs.balanced, detail: bs.balanced ? `₹ ${bs.totalAssets.toFixed(2)}` : `Liabilities ₹ ${bs.totalLiabilities.toFixed(2)} vs assets ₹ ${bs.totalAssets.toFixed(2)}`, items: [] });
    const pl = await this.books.profitLoss(user, year.startDate.toISOString().slice(0, 10), year.endDate.toISOString().slice(0, 10));
    return { year, checks, ready: !year.isClosed && checks.every((x) => x.ok || x.level !== 'error'), netProfit: pl.netProfit, closingStock: pl.closingStock.value };
  }

  /**
   * Closes the logged-in year: the next year is created if needed, the year's income and expense ledgers are
   * closed into "Profit & Loss A/c" under Reserves and Surplus (entry dated the first day of the next year),
   * and the year is locked. Parties, bank, cash and stock simply carry on into the next year.
   */
  async closeYear(user: SessionUser) {
    await this.permissions.require(user, MENU, 'edit');
    const check = await this.yearEndCheck(user);
    if (check.year.isClosed) throw new BadRequestException(`Financial year ${check.year.name} is already closed.`);
    if (!check.ready) throw new BadRequestException(check.checks.filter((x) => !x.ok && x.level === 'error').map((x) => `${x.name}: ${x.detail}`));
    const year = check.year;
    const c = user.companyId;
    const first = await this.prisma.financialYear.findFirst({ where: { companyId: c }, orderBy: { startDate: 'asc' } });
    const fromBooksStart = first!.id === year.id;

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Next year
      const nextStart = new Date(year.endDate.getTime() + DAY);
      let next = await tx.financialYear.findFirst({ where: { companyId: c, startDate: nextStart } });
      if (!next) {
        const nextEnd = new Date(Date.UTC(nextStart.getUTCFullYear() + 1, nextStart.getUTCMonth(), nextStart.getUTCDate() - 1));
        next = await tx.financialYear.create({ data: { companyId: c, name: `${nextStart.getUTCFullYear()}-${nextEnd.getUTCFullYear()}`, startDate: nextStart, endDate: nextEnd } });
      }
      // 2. Close income and expense ledgers of this year into Profit & Loss A/c
      const groups = await tx.accountGroup.findMany({ where: { companyId: c } });
      const nature = (gid: number | null) => {
        let g = groups.find((x) => x.id === gid);
        while (g?.parentId) g = groups.find((x) => x.id === g!.parentId) ?? g;
        return g?.nature ?? 'ASSET';
      };
      const ledgers = await tx.party.findMany({ where: { companyId: c }, select: { id: true, groupId: true, openingBalance: true, openingDrCr: true } });
      const sums = await tx.ledgerEntry.groupBy({
        by: ['ledgerId'],
        where: { companyId: c, sourceType: { not: 'YEAR_CLOSE' }, date: { ...(fromBooksStart ? {} : { gte: year.startDate }), lte: year.endDate } },
        _sum: { debit: true, credit: true },
      });
      const lines: { ledgerId: number; debit: number; credit: number }[] = [];
      let ledgerProfit = 0;
      for (const l of ledgers) {
        const nat = nature(l.groupId);
        if (nat !== 'INCOME' && nat !== 'EXPENSE') continue;
        const s = sums.find((x) => x.ledgerId === l.id);
        const opening = fromBooksStart ? n(l.openingBalance) * (l.openingDrCr === 'CR' ? -1 : 1) : 0;
        const bal = r2(opening + n(s?._sum.debit) - n(s?._sum.credit));
        if (Math.abs(bal) < 0.005) continue;
        // Reverse the balance: a debit balance (expense) is credited, a credit balance (income) is debited.
        lines.push({ ledgerId: l.id, debit: bal < 0 ? -bal : 0, credit: bal > 0 ? bal : 0 });
        ledgerProfit = r2(ledgerProfit - bal);
      }
      const plac = await this.posting.systemLedger(tx, c, '#PLAC');
      if (Math.abs(ledgerProfit) >= 0.005) lines.push({ ledgerId: plac, debit: ledgerProfit < 0 ? -ledgerProfit : 0, credit: ledgerProfit > 0 ? ledgerProfit : 0 });
      await tx.ledgerEntry.deleteMany({ where: { companyId: c, sourceType: 'YEAR_CLOSE', sourceId: year.id } });
      if (lines.length) {
        await tx.ledgerEntry.createMany({
          data: lines.map((l) => ({
            companyId: c, fyId: next!.id, date: nextStart, ledgerId: l.ledgerId, debit: new Prisma.Decimal(l.debit), credit: new Prisma.Decimal(l.credit),
            sourceType: 'YEAR_CLOSE', sourceId: year.id, docNo: `YC/${year.name}`, narration: `Income and expenses of ${year.name} closed into Profit & Loss A/c`,
          })),
        });
      }
      // 3. Lock and close
      await tx.financialYear.update({ where: { id: year.id }, data: { isClosed: true, closedAt: new Date(), lockedUpto: year.endDate } });
      return { next, ledgerProfit, lines: lines.length };
    });
    await this.audit.log(user, 'Year end', String(year.id), 'CLOSE', undefined, { year: year.name, next: result.next.name, transferred: result.ledgerProfit });
    return { closed: year.name, nextYear: result.next, transferredToReserves: result.ledgerProfit, netProfit: check.netProfit, closingStock: check.closingStock };
  }

  /** Reopens a closed year (its closing entry is removed; the lock stays until changed). */
  async reopenYear(user: SessionUser, fyId: number) {
    await this.permissions.require(user, MENU, 'edit');
    const year = await this.prisma.financialYear.findFirst({ where: { id: fyId, companyId: user.companyId } });
    if (!year) throw new NotFoundException('Financial year not found');
    if (!year.isClosed) throw new BadRequestException(`Financial year ${year.name} is not closed.`);
    const later = await this.prisma.financialYear.findFirst({ where: { companyId: user.companyId, startDate: { gt: year.startDate }, isClosed: true } });
    if (later) throw new BadRequestException(`Reopen ${later.name} first; later years must be reopened before earlier ones.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerEntry.deleteMany({ where: { companyId: user.companyId, sourceType: 'YEAR_CLOSE', sourceId: year.id } });
      await tx.financialYear.update({ where: { id: year.id }, data: { isClosed: false, closedAt: null } });
    });
    await this.audit.log(user, 'Year end', String(year.id), 'REOPEN', { isClosed: true }, { isClosed: false });
    return { reopened: year.name };
  }
}

@Controller('closing')
export class ClosingController {
  constructor(private readonly closing: ClosingService) {}

  @Get('status')
  status(@CurrentUser() user: SessionUser) {
    return this.closing.status(user);
  }

  @Get('day-end')
  dayEnd(@CurrentUser() user: SessionUser, @Query('date') date?: string) {
    return this.closing.dayEnd(user, date);
  }

  @Post('lock')
  lock(@CurrentUser() user: SessionUser, @Body() body: { upto?: string | null }) {
    return this.closing.setLock(user, body?.upto ?? null);
  }

  @Get('month-end')
  monthEnd(@CurrentUser() user: SessionUser, @Query('month') month?: string) {
    return this.closing.monthEnd(user, month);
  }

  @Get('year-end')
  yearEnd(@CurrentUser() user: SessionUser) {
    return this.closing.yearEndCheck(user);
  }

  @Post('year-end/close')
  close(@CurrentUser() user: SessionUser) {
    return this.closing.closeYear(user);
  }

  @Post('year-end/:fyId/reopen')
  reopen(@CurrentUser() user: SessionUser, @Param('fyId', ParseIntPipe) fyId: number) {
    return this.closing.reopenYear(user, fyId);
  }
}
