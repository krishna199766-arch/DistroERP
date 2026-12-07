import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PeriodService } from '../common/period.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { PostingService } from './posting.service';
import { OutstandingService } from './outstanding.service';

const CHEQUES_MENU = 'accounts.cheques';
const BRS_MENU = 'accounts.brs';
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
const openingOf = (p: { openingBalance: unknown; openingDrCr: string }) => Number(p.openingBalance) * (p.openingDrCr === 'CR' ? -1 : 1);

/** PDC = post-dated (cheque date still ahead); PENDING = due but not yet seen in the bank; CLEARED = has a bank date. */
export type ChequeState = 'PDC' | 'PENDING' | 'CLEARED' | 'BOUNCED';

/**
 * Banking (module 23): cheque register with post-dated cheques, cheque bounce, and bank reconciliation (BRS).
 * A cheque is cleared when its bank entry has a bank date. A bounce keeps the receipt/payment for the record and
 * reverses it on the day it bounced; the bills it settled become due again.
 */
@Injectable()
export class BankingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly period: PeriodService,
    private readonly posting: PostingService,
    private readonly outstanding: OutstandingService,
  ) {}

  async banks(user: SessionUser) {
    return this.prisma.party.findMany({ where: { companyId: user.companyId, type: 'BANK' }, orderBy: { name: 'asc' }, select: { id: true, code: true, name: true, isActive: true } });
  }

  // ───────────── cheques ─────────────

  async cheques(user: SessionUser, opts: { kind?: string; state?: string; from?: string; to?: string; bankId?: number; q?: string }) {
    await this.permissions.require(user, CHEQUES_MENU, 'view');
    const type = opts.kind === 'ISSUED' ? 'PAYMENT' : 'RECEIPT';
    const f = day(opts.from), t = day(opts.to);
    const vs = await this.prisma.voucher.findMany({
      where: {
        companyId: user.companyId, type, mode: 'CHEQUE', status: { in: ['SAVED', 'BOUNCED'] },
        ...(opts.bankId ? { accountId: opts.bankId } : {}),
        ...(f || t ? { chequeDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}),
        ...(opts.q?.trim() ? { OR: [{ chequeNo: { contains: opts.q.trim(), mode: 'insensitive' } }, { party: { name: { contains: opts.q.trim(), mode: 'insensitive' } } }, { docNo: { contains: opts.q.trim(), mode: 'insensitive' } }] } : {}),
      },
      include: { party: { select: { id: true, name: true } }, account: { select: { id: true, name: true } } },
      orderBy: [{ chequeDate: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    const recon = await this.prisma.bankRecon.findMany({ where: { companyId: user.companyId, sourceType: type, sourceId: { in: vs.map((v) => v.id) } } });
    const today = todayUtc();
    const rows = vs.map((v) => {
      const r = recon.find((x) => x.sourceId === v.id && x.ledgerId === v.accountId);
      const state: ChequeState = v.status === 'BOUNCED' ? 'BOUNCED' : r ? 'CLEARED' : v.chequeDate && v.chequeDate > today ? 'PDC' : 'PENDING';
      return {
        id: v.id, type: v.type, docNo: v.docNo, docDate: v.docDate, party: v.party.name, partyId: v.party.id, bank: v.account?.name ?? '', bankId: v.accountId,
        chequeNo: v.chequeNo, chequeDate: v.chequeDate, drawnOn: v.bankName, amount: Number(v.amount), state,
        bankDate: r?.bankDate ?? null, bouncedAt: v.bouncedAt, bounceReason: v.bounceReason,
        daysToGo: v.chequeDate ? Math.round((v.chequeDate.getTime() - today.getTime()) / 86400000) : null,
      };
    });
    const wanted = opts.state && opts.state !== 'ALL' ? rows.filter((r) => r.state === opts.state) : rows;
    const sum = (s: ChequeState) => r2(rows.filter((r) => r.state === s).reduce((a, r) => a + r.amount, 0));
    return { rows: wanted, totals: { PDC: sum('PDC'), PENDING: sum('PENDING'), CLEARED: sum('CLEARED'), BOUNCED: sum('BOUNCED') } };
  }

  private async chequeVoucher(user: SessionUser, id: number) {
    const v = await this.prisma.voucher.findFirst({ where: { id, companyId: user.companyId }, include: { party: { select: { name: true } } } });
    if (!v) throw new NotFoundException('Cheque not found');
    if (v.mode !== 'CHEQUE' || (v.type !== 'RECEIPT' && v.type !== 'PAYMENT')) throw new BadRequestException(`${v.docNo} is not a cheque receipt or payment.`);
    return v;
  }

  /** Marks a cheque bounced on the given day: reversed in the books, bills it settled are due again. */
  async bounce(user: SessionUser, id: number, input: { date?: string; reason?: string }) {
    await this.permissions.require(user, CHEQUES_MENU, 'edit');
    const v = await this.chequeVoucher(user, id);
    if (v.status !== 'SAVED') throw new BadRequestException(`${v.docNo} is ${v.status.toLowerCase()}.`);
    const date = day(input?.date) ?? todayUtc();
    if (date < v.docDate) throw new BadRequestException(`Bounce date cannot be before the ${v.type === 'RECEIPT' ? 'receipt' : 'payment'} date ${fmt(v.docDate)}.`);
    const reason = String(input?.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Give the bounce reason (e.g. funds insufficient, signature differs).');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: v.fyId } });
    if (date > year.endDate) throw new BadRequestException(`Bounce date must be inside financial year ${year.name}.`);
    await this.period.assertOpen(v.fyId, date);
    const cleared = await this.prisma.bankRecon.findFirst({ where: { sourceType: v.type, sourceId: v.id } });
    if (cleared) throw new BadRequestException(`Cheque ${v.chequeNo} is marked cleared in the bank on ${fmt(cleared.bankDate)}. Remove its bank date in Bank reconciliation first.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.voucher.update({ where: { id }, data: { status: 'BOUNCED', bouncedAt: date, bounceReason: reason, updatedBy: user.userId } });
      await this.posting.post(tx, v.type as 'RECEIPT' | 'PAYMENT', id);
    });
    await this.audit.log(user, v.type === 'RECEIPT' ? 'Receipt' : 'Payment', String(id), 'BOUNCE', { status: 'SAVED' }, { status: 'BOUNCED', date: fmt(date), reason });
    return (await this.cheques(user, { kind: v.type === 'PAYMENT' ? 'ISSUED' : 'RECEIVED' })).rows.find((r) => r.id === id);
  }

  /** Undo a bounce entered by mistake (the bills it settled must still be open). */
  async unbounce(user: SessionUser, id: number) {
    await this.permissions.require(user, CHEQUES_MENU, 'edit');
    const v = await this.chequeVoucher(user, id);
    if (v.status !== 'BOUNCED') throw new BadRequestException(`${v.docNo} is not bounced.`);
    await this.period.assertOpen(v.fyId, v.bouncedAt);
    const allocs = await this.prisma.voucherAllocation.findMany({ where: { voucherId: id } });
    const o = await this.outstanding.forParty(this.prisma, user.companyId, v.type === 'RECEIPT' ? 'CUSTOMER' : 'SUPPLIER', v.partyId, todayUtc(), id);
    const errors: string[] = [];
    for (const a of allocs) {
      const bill = o?.bills.find((b) => b.billType === a.billType && (b.billId ?? null) === (a.billId ?? null));
      if (!bill || bill.balance < Number(a.amount) - 0.004) errors.push(`${a.billNo} has since been settled another way (open ${bill ? bill.balance.toFixed(2) : '0.00'}, cheque applied ${Number(a.amount).toFixed(2)}).`);
    }
    if (errors.length) throw new BadRequestException(errors);
    await this.prisma.$transaction(async (tx) => {
      await tx.voucher.update({ where: { id }, data: { status: 'SAVED', bouncedAt: null, bounceReason: null, updatedBy: user.userId } });
      await this.posting.post(tx, v.type as 'RECEIPT' | 'PAYMENT', id);
    });
    await this.audit.log(user, v.type === 'RECEIPT' ? 'Receipt' : 'Payment', String(id), 'UNBOUNCE', { status: 'BOUNCED' }, { status: 'SAVED' });
    return { ok: true };
  }

  // ───────────── bank reconciliation ─────────────

  /**
   * Bank book with bank dates, and the reconciliation as on `asOf`:
   * balance as per books − deposits not yet credited + payments not yet debited = balance as per bank.
   */
  async reconciliation(user: SessionUser, bankId: number, from?: string, to?: string, show?: string) {
    await this.permissions.require(user, BRS_MENU, 'view');
    const bank = await this.prisma.party.findFirst({ where: { id: bankId, companyId: user.companyId, type: 'BANK' } });
    if (!bank) throw new NotFoundException('Bank account not found');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const f = day(from) ?? year.startDate;
    const t = day(to) ?? (todayUtc() > year.endDate ? year.endDate : todayUtc());
    if (f > t) throw new BadRequestException('"From" date is after "To" date.');

    // Every entry up to the "as on" date (older unreconciled items still matter), shown from "from".
    const entries = await this.prisma.ledgerEntry.findMany({ where: { companyId: user.companyId, ledgerId: bankId, date: { lte: t } }, orderBy: [{ date: 'asc' }, { id: 'asc' }] });
    const recon = await this.prisma.bankRecon.findMany({ where: { companyId: user.companyId, ledgerId: bankId } });
    const vIds = entries.filter((e) => e.sourceType === 'RECEIPT' || e.sourceType === 'PAYMENT').map((e) => e.sourceId);
    const vouchers = vIds.length
      ? await this.prisma.voucher.findMany({ where: { id: { in: vIds } }, select: { id: true, type: true, status: true, chequeNo: true, chequeDate: true, mode: true, reference: true, party: { select: { name: true } } } })
      : [];
    const bookBalance = r2(openingOf(bank) + entries.reduce((s, e) => s + Number(e.debit) - Number(e.credit), 0));

    const rows = entries
      .map((e) => {
        const v = vouchers.find((x) => x.id === e.sourceId && x.type === e.sourceType);
        const r = recon.find((x) => x.sourceType === e.sourceType && x.sourceId === e.sourceId);
        // A bounced cheque and its reversal cancel out; neither waits for the bank.
        const bounced = v?.status === 'BOUNCED';
        return {
          entryId: e.id, date: e.date, docNo: e.docNo, sourceType: e.sourceType, sourceId: e.sourceId, narration: e.narration,
          party: v?.party.name ?? null, mode: v?.mode ?? null, chequeNo: v?.chequeNo ?? null, chequeDate: v?.chequeDate ?? null, reference: v?.reference ?? null,
          deposit: Number(e.debit), withdrawal: Number(e.credit), bankDate: r?.bankDate ?? null, bounced,
          cleared: bounced || (!!r && r.bankDate <= t),
        };
      });
    const notCredited = rows.filter((r) => !r.cleared && r.deposit > 0);
    const notDebited = rows.filter((r) => !r.cleared && r.withdrawal > 0);
    const depositsPending = r2(notCredited.reduce((s, r) => s + r.deposit, 0));
    const paymentsPending = r2(notDebited.reduce((s, r) => s + r.withdrawal, 0));
    const shown = rows.filter((r) => r.date >= f || !r.cleared).filter((r) => (show === 'uncleared' ? !r.cleared : true));
    return {
      bank: { id: bank.id, name: bank.name }, from: f, asOf: t, rows: shown,
      bookBalance, depositsPending, paymentsPending, bankBalance: r2(bookBalance - depositsPending + paymentsPending),
    };
  }

  /** Sets (or clears, with bankDate empty) the bank date of bank book entries. */
  async setBankDates(user: SessionUser, bankId: number, items: { sourceType: string; sourceId: number; bankDate?: string | null }[]) {
    await this.permissions.require(user, BRS_MENU, 'edit');
    const bank = await this.prisma.party.findFirst({ where: { id: bankId, companyId: user.companyId, type: 'BANK' } });
    if (!bank) throw new NotFoundException('Bank account not found');
    const errors: string[] = [];
    let set = 0, cleared = 0;
    const ops: (() => Promise<unknown>)[] = [];
    for (const it of items ?? []) {
      const sourceId = Number(it.sourceId);
      const entry = await this.prisma.ledgerEntry.findFirst({ where: { companyId: user.companyId, ledgerId: bankId, sourceType: String(it.sourceType), sourceId }, orderBy: { date: 'asc' } });
      if (!entry) { errors.push(`${it.sourceType} #${sourceId} is not in ${bank.name}'s book.`); continue; }
      const key = { ledgerId_sourceType_sourceId: { ledgerId: bankId, sourceType: entry.sourceType, sourceId } };
      if (!it.bankDate) {
        ops.push(() => this.prisma.bankRecon.deleteMany({ where: { ledgerId: bankId, sourceType: entry.sourceType, sourceId } }));
        cleared++;
        continue;
      }
      const bd = day(it.bankDate);
      if (!bd) { errors.push(`${entry.docNo}: bank date is not a valid date.`); continue; }
      if (bd < entry.date) { errors.push(`${entry.docNo}: bank date ${fmt(bd)} is before the entry date ${fmt(entry.date)}.`); continue; }
      if (entry.sourceType === 'RECEIPT' || entry.sourceType === 'PAYMENT') {
        const v = await this.prisma.voucher.findUnique({ where: { id: sourceId }, select: { status: true, docNo: true } });
        if (v?.status === 'BOUNCED') { errors.push(`${v.docNo}: the cheque bounced; it cannot be cleared.`); continue; }
      }
      ops.push(() => this.prisma.bankRecon.upsert({ where: key, create: { companyId: user.companyId, ledgerId: bankId, sourceType: entry.sourceType, sourceId, bankDate: bd, createdBy: user.userId }, update: { bankDate: bd, createdBy: user.userId } }));
      set++;
    }
    if (errors.length) throw new BadRequestException(errors);
    for (const op of ops) await op();
    await this.audit.log(user, 'Bank reconciliation', String(bankId), 'UPDATE', undefined, { bank: bank.name, dated: set, undated: cleared });
    return { dated: set, undated: cleared };
  }

  /**
   * Statement matching helper: for each bank statement line, the unreconciled book entry it most likely is
   * (same amount and direction; cheque number in the narration wins; then the nearest date within 10 days).
   */
  async matchStatement(user: SessionUser, bankId: number, lines: { date: string; description?: string; deposit?: number | string; withdrawal?: number | string }[]) {
    await this.permissions.require(user, BRS_MENU, 'view');
    const rec = await this.reconciliation(user, bankId, undefined, undefined, 'uncleared');
    const open = rec.rows.filter((r) => !r.cleared);
    const used = new Set<number>();
    return (lines ?? []).map((l, i) => {
      const d = day(l.date);
      const dep = r2(Number(l.deposit) || 0);
      const wd = r2(Number(l.withdrawal) || 0);
      const text = String(l.description ?? '').toUpperCase();
      const candidates = open
        .filter((r) => !used.has(r.entryId) && (dep > 0 ? Math.abs(r.deposit - dep) < 0.005 : wd > 0 && Math.abs(r.withdrawal - wd) < 0.005))
        .map((r) => {
          const days = d ? Math.abs((d.getTime() - r.date.getTime()) / 86400000) : 99;
          const chq = !!r.chequeNo && text.includes(r.chequeNo.toUpperCase());
          const ref = !!r.reference && text.includes(r.reference.toUpperCase());
          return { r, score: (chq || ref ? 100 : 0) - days, days, chq: chq || ref };
        })
        .filter((c) => c.chq || c.days <= 10)
        .sort((a, b) => b.score - a.score);
      const best = candidates[0];
      if (best) used.add(best.r.entryId);
      return {
        line: i + 1, date: d, description: l.description ?? '', deposit: dep, withdrawal: wd,
        match: best ? { sourceType: best.r.sourceType, sourceId: best.r.sourceId, docNo: best.r.docNo, date: best.r.date, party: best.r.party, chequeNo: best.r.chequeNo, sure: best.chq } : null,
      };
    });
  }
}

@Controller('banking')
export class BankingController {
  constructor(private readonly banking: BankingService) {}

  @Get('banks')
  banks(@CurrentUser() user: SessionUser) {
    return this.banking.banks(user);
  }

  @Get('cheques')
  cheques(
    @CurrentUser() user: SessionUser,
    @Query('kind') kind?: string,
    @Query('state') state?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('bankId') bankId?: string,
    @Query('q') q?: string,
  ) {
    return this.banking.cheques(user, { kind, state, from, to, bankId: bankId ? Number(bankId) : undefined, q });
  }

  @Post('cheques/:id/bounce')
  bounce(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { date?: string; reason?: string }) {
    return this.banking.bounce(user, id, body);
  }

  @Post('cheques/:id/unbounce')
  unbounce(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.banking.unbounce(user, id);
  }

  @Get('brs/:bankId')
  brs(@CurrentUser() user: SessionUser, @Param('bankId', ParseIntPipe) bankId: number, @Query('from') from?: string, @Query('to') to?: string, @Query('show') show?: string) {
    return this.banking.reconciliation(user, bankId, from, to, show);
  }

  @Post('brs/:bankId/dates')
  dates(@CurrentUser() user: SessionUser, @Param('bankId', ParseIntPipe) bankId: number, @Body() body: { items: { sourceType: string; sourceId: number; bankDate?: string | null }[] }) {
    return this.banking.setBankDates(user, bankId, body?.items ?? []);
  }

  @Post('brs/:bankId/match')
  match(@CurrentUser() user: SessionUser, @Param('bankId', ParseIntPipe) bankId: number, @Body() body: { lines: { date: string; description?: string; deposit?: number; withdrawal?: number }[] }) {
    return this.banking.matchStatement(user, bankId, body?.lines ?? []);
  }
}
