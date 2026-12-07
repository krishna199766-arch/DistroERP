import { PeriodService } from '../common/period.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { PostingService } from './posting.service';

export type JournalType = 'JOURNAL' | 'EXPENSE';
const MENU: Record<JournalType, string> = { JOURNAL: 'accounts.journal', EXPENSE: 'accounts.expense' };
const LABEL: Record<JournalType, string> = { JOURNAL: 'Journal', EXPENSE: 'Expense' };
const MODES = ['CASH', 'CHEQUE', 'BANK', 'UPI'];
export const GST_RATES = [0, 5, 12, 18, 28];
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export interface JournalInput {
  docDate: string;
  narration?: string;
  // EXPENSE only
  accountId?: number | null;
  mode?: string;
  chequeNo?: string;
  chequeDate?: string;
  reference?: string;
  isInterState?: boolean;
  lines: { ledgerId: number; debit?: number | string; credit?: number | string; amount?: number | string; gstPct?: number | string; narration?: string }[];
}

@Injectable()
export class JournalService {
  constructor(
    private readonly period: PeriodService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly seq: DocSequenceService,
    private readonly posting: PostingService,
    private readonly audit: AuditService,
  ) {}

  private type(t: string): JournalType {
    if (t !== 'JOURNAL' && t !== 'EXPENSE') throw new BadRequestException('type must be JOURNAL or EXPENSE');
    return t;
  }

  async list(user: SessionUser, type: string, q?: string, from?: string, to?: string) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'view');
    const where: Prisma.JournalWhereInput = { companyId: user.companyId, fyId: user.fyId, type: t };
    const f = day(from);
    const e = day(to);
    if (f || e) where.docDate = { ...(f ? { gte: f } : {}), ...(e ? { lte: e } : {}) };
    if (q?.trim()) {
      const s = q.trim();
      where.OR = [
        { docNo: { contains: s, mode: 'insensitive' } },
        { narration: { contains: s, mode: 'insensitive' } },
        { lines: { some: { ledger: { name: { contains: s, mode: 'insensitive' } } } } },
      ];
    }
    return this.prisma.journal.findMany({
      where,
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
      include: { account: { select: { name: true } }, lines: { orderBy: { lineNo: 'asc' }, include: { ledger: { select: { name: true } } } } },
    });
  }

  async get(user: SessionUser, id: number) {
    const j = await this.prisma.journal.findFirst({
      where: { id, companyId: user.companyId },
      include: { account: { select: { id: true, name: true } }, lines: { orderBy: { lineNo: 'asc' }, include: { ledger: { select: { id: true, name: true, type: true } } } } },
    });
    if (!j) throw new NotFoundException('Voucher not found');
    await this.permissions.require(user, MENU[j.type as JournalType], 'view');
    return j;
  }

  /**
   * Ledgers that may be used. Customers and suppliers are left out on purpose: their balances are bill-wise
   * and change only through bills, receipts/payments and credit/debit notes. System ledgers (Sales, GST, …)
   * are posted automatically and are left out of expense vouchers.
   */
  async ledgers(user: SessionUser, type: string) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'view');
    const rows = await this.prisma.party.findMany({
      where: { companyId: user.companyId, isActive: true, type: { in: t === 'JOURNAL' ? ['GENERAL', 'CASH', 'BANK'] : ['GENERAL'] } },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, type: true, group: { select: { name: true, nature: true } } },
    });
    return t === 'EXPENSE' ? rows.filter((r) => !r.code.startsWith('#')) : rows;
  }

  async create(user: SessionUser, type: string, input: JournalInput) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'add');
    const plan = await this.prepare(user, t, input);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, t);
      const j = await tx.journal.create({
        data: { ...plan.header, type: t, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, lines: { create: plan.lines } },
      });
      await this.posting.post(tx, t, j.id);
      return j;
    });
    await this.audit.log(user, LABEL[t], String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, amount: saved.amount });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: JournalInput) {
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    const t = before.type as JournalType;
    await this.permissions.require(user, MENU[t], 'edit');
    if (before.status === 'CANCELLED') throw new BadRequestException('A cancelled voucher cannot be changed.');
    const plan = await this.prepare(user, t, input);
    await this.prisma.$transaction(async (tx) => {
      await tx.journalLine.deleteMany({ where: { journalId: id } });
      await tx.journal.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId, lines: { create: plan.lines } } });
      await this.posting.post(tx, t, id);
    });
    await this.audit.log(user, LABEL[t], String(id), 'UPDATE', { amount: before.amount }, { amount: plan.header.amount });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    const t = before.type as JournalType;
    await this.permissions.require(user, MENU[t], 'delete');
    if (before.status === 'CANCELLED') throw new BadRequestException('This voucher is already cancelled.');
    await this.assertYearOpen(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.journal.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
      await this.posting.post(tx, t, id);
    });
    await this.audit.log(user, LABEL[t], String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  private async assertYearOpen(user: SessionUser) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    return year;
  }

  private async prepare(user: SessionUser, t: JournalType, input: JournalInput) {
    const errors: string[] = [];
    const year = await this.assertYearOpen(user);
    const docDate = day(input?.docDate);
    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);

    const allowed = await this.ledgers(user, t);
    const raw = (input?.lines ?? []).filter((l) => l && l.ledgerId);
    const narration = String(input?.narration ?? '').trim() || null;

    if (t === 'JOURNAL') {
      if (raw.length < 2) errors.push('A journal needs at least two lines: one debit and one credit.');
      const lines = raw.map((l, i) => {
        const led = allowed.find((a) => a.id === Number(l.ledgerId));
        const dr = r2(num(l.debit));
        const cr = r2(num(l.credit));
        const label = `Line ${i + 1}${led ? ` (${led.name})` : ''}`;
        if (!led) errors.push(`${label}: choose an account. Customers and suppliers can't be used in a journal; use a receipt, payment or credit/debit note.`);
        if (dr < 0 || cr < 0) errors.push(`${label}: amounts cannot be negative.`);
        if ((dr > 0) === (cr > 0)) errors.push(`${label}: enter either a debit or a credit amount.`);
        return { lineNo: i + 1, ledgerId: Number(l.ledgerId), debit: D(dr), credit: D(cr), narration: String(l.narration ?? '').trim() || null };
      });
      const totalDr = r2(lines.reduce((s, l) => s + Number(l.debit), 0));
      const totalCr = r2(lines.reduce((s, l) => s + Number(l.credit), 0));
      if (raw.length >= 2 && Math.abs(totalDr - totalCr) > 0.004) errors.push(`Debits (${totalDr.toFixed(2)}) and credits (${totalCr.toFixed(2)}) must be equal.`);
      if (raw.length >= 2 && (!lines.some((l) => Number(l.debit) > 0) || !lines.some((l) => Number(l.credit) > 0))) errors.push('A journal needs at least one debit and one credit line.');
      if (!narration) errors.push('Enter a narration explaining the journal.');
      if (errors.length) throw new BadRequestException(errors);
      return { header: { docDate: docDate!, narration, amount: D(totalDr), accountId: null, mode: null, chequeNo: null, chequeDate: null, reference: null, isInterState: false }, lines };
    }

    // EXPENSE
    const account = input?.accountId ? await this.prisma.party.findFirst({ where: { id: Number(input.accountId), companyId: user.companyId, type: { in: ['CASH', 'BANK'] } } }) : null;
    if (!account) errors.push('Select the cash or bank account the expense was paid from.');
    const mode = MODES.includes(String(input?.mode)) ? String(input.mode) : '';
    if (!mode) errors.push('Choose how it was paid: cash, cheque, bank transfer or UPI.');
    if (account && mode === 'CASH' && account.type !== 'CASH') errors.push('Cash must come from a cash account.');
    if (account && mode && mode !== 'CASH' && account.type !== 'BANK') errors.push('Cheque, bank transfer and UPI must come from a bank account.');
    const chequeDate = day(input?.chequeDate);
    if (mode === 'CHEQUE' && (!String(input.chequeNo ?? '').trim() || !chequeDate)) errors.push('Cheque number and date are required.');
    if ((mode === 'BANK' || mode === 'UPI') && !String(input.reference ?? '').trim()) errors.push('Enter the UTR / UPI reference number.');
    if (!raw.length) errors.push('Add at least one expense line.');
    const inter = !!input?.isInterState;
    const lines = raw.map((l, i) => {
      const led = allowed.find((a) => a.id === Number(l.ledgerId));
      const base = r2(num(l.amount ?? l.debit));
      const gstPct = num(l.gstPct);
      const label = `Line ${i + 1}${led ? ` (${led.name})` : ''}`;
      if (!led) errors.push(`${label}: choose an expense account.`);
      if (!(base > 0)) errors.push(`${label}: amount must be more than 0.`);
      if (!GST_RATES.includes(gstPct)) errors.push(`${label}: GST must be one of ${GST_RATES.join(', ')}%.`);
      // Tax split exactly as on invoices: CGST and SGST each rounded, or IGST.
      const tax = inter ? r2((base * gstPct) / 100) : r2(r2((base * gstPct) / 200) * 2);
      return { lineNo: i + 1, ledgerId: Number(l.ledgerId), debit: D(base), credit: D(0), gstPct: D(gstPct), taxAmount: D(tax), narration: String(l.narration ?? '').trim() || null };
    });
    if (errors.length) throw new BadRequestException(errors);
    const total = r2(lines.reduce((s, l) => s + Number(l.debit) + Number(l.taxAmount), 0));
    return {
      header: {
        docDate: docDate!, narration, amount: D(total), accountId: account!.id, mode, isInterState: inter,
        chequeNo: mode === 'CHEQUE' ? String(input.chequeNo).trim() : null,
        chequeDate: mode === 'CHEQUE' ? chequeDate! : null,
        reference: String(input.reference ?? '').trim() || null,
      },
      lines,
    };
  }
}
