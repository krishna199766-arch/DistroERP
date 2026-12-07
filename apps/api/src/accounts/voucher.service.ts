import { ApprovalService } from '../approvals/approval.service';
import { SettingsService } from '../settings/settings.service';
import { PeriodService } from '../common/period.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { OutstandingService, PartyKind } from './outstanding.service';
import { PostingService } from './posting.service';

export type VoucherType = 'RECEIPT' | 'PAYMENT' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
const TYPES: VoucherType[] = ['RECEIPT', 'PAYMENT', 'CREDIT_NOTE', 'DEBIT_NOTE'];
const MENU: Record<VoucherType, string> = {
  RECEIPT: 'accounts.receipt', PAYMENT: 'accounts.payment', CREDIT_NOTE: 'accounts.creditNote', DEBIT_NOTE: 'accounts.debitNote',
};
export const KIND: Record<VoucherType, PartyKind> = { RECEIPT: 'CUSTOMER', PAYMENT: 'SUPPLIER', CREDIT_NOTE: 'CUSTOMER', DEBIT_NOTE: 'SUPPLIER' };
const BILL: Record<VoucherType, 'SALE' | 'PURCHASE'> = { RECEIPT: 'SALE', PAYMENT: 'PURCHASE', CREDIT_NOTE: 'SALE', DEBIT_NOTE: 'PURCHASE' };
const LABEL: Record<VoucherType, string> = { RECEIPT: 'Receipt', PAYMENT: 'Payment', CREDIT_NOTE: 'Credit note', DEBIT_NOTE: 'Debit note' };
const isNote = (t: VoucherType) => t === 'CREDIT_NOTE' || t === 'DEBIT_NOTE';
const MODES = ['CASH', 'CHEQUE', 'BANK', 'UPI'];
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

export interface VoucherInput {
  docDate: string;
  partyId: number;
  accountId: number;
  mode: string;
  amount: number | string;
  chequeNo?: string;
  chequeDate?: string;
  bankName?: string;
  reference?: string;
  narration?: string;
  reason?: string;
  allocations: { billType: 'SALE' | 'PURCHASE' | 'OPENING'; billId: number | null; amount: number | string }[];
  /** Owner approval for a payment above the limit in Settings → Approvals. */
  approvalId?: number | null;
}

@Injectable()
export class VoucherService {
  constructor(
    private readonly period: PeriodService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly outstanding: OutstandingService,
    private readonly posting: PostingService,
    private readonly seq: DocSequenceService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalService,
  ) {}

  private type(t: string): VoucherType {
    if (!TYPES.includes(t as VoucherType)) throw new BadRequestException(`Voucher type must be one of ${TYPES.join(', ')}`);
    return t as VoucherType;
  }

  /** Notes created by a sales/purchase return are changed only through that return. */
  private assertNotFromReturn(v: { sourceType: string | null; docNo: string }) {
    if (v.sourceType) {
      throw new BadRequestException(`${v.docNo} was created by a ${v.sourceType === 'SALES_RETURN' ? 'sales' : 'purchase'} return. Cancel the return instead.`);
    }
  }

  async list(user: SessionUser, type: string, q?: string, from?: string, to?: string) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'view');
    const where: Prisma.VoucherWhereInput = { companyId: user.companyId, fyId: user.fyId, type: t };
    const f = day(from);
    const e = day(to);
    if (f || e) where.docDate = { ...(f ? { gte: f } : {}), ...(e ? { lte: e } : {}) };
    if (q?.trim()) {
      const s = q.trim();
      where.OR = [
        { docNo: { contains: s, mode: 'insensitive' } },
        { party: { name: { contains: s, mode: 'insensitive' } } },
        { chequeNo: { contains: s, mode: 'insensitive' } },
        { reference: { contains: s, mode: 'insensitive' } },
      ];
    }
    return this.prisma.voucher.findMany({
      where,
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
      include: { party: { select: { id: true, name: true } }, account: { select: { id: true, name: true } }, _count: { select: { allocations: true } } },
    });
  }

  async get(user: SessionUser, id: number) {
    const v = await this.prisma.voucher.findFirst({
      where: { id, companyId: user.companyId },
      include: { party: { select: { id: true, code: true, name: true, type: true } }, account: { select: { id: true, name: true, type: true } }, allocations: true },
    });
    if (!v) throw new NotFoundException('Voucher not found');
    await this.permissions.require(user, MENU[v.type as VoucherType], 'view');
    return v;
  }

  /** Cash and bank ledgers money can go into / come out of. */
  async accounts(user: SessionUser) {
    return this.prisma.party.findMany({
      where: { companyId: user.companyId, type: { in: ['CASH', 'BANK'] }, isActive: true },
      orderBy: [{ type: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true },
    });
  }

  /** Creates the credit/debit note for a return inside the return's transaction and settles the original bill first. */
  async createNoteForReturn(
    tx: Prisma.TransactionClient,
    user: SessionUser,
    args: { type: 'CREDIT_NOTE' | 'DEBIT_NOTE'; partyId: number; docDate: Date; amount: number; returnId: number; returnNo: string; refBill?: { type: 'SALE' | 'PURCHASE'; id: number } | null },
  ) {
    const docNo = await this.seq.next(tx, user.companyId, user.fyId, args.type);
    let allocations: { billType: string; billId: number; billNo: string; amount: Prisma.Decimal }[] = [];
    if (args.refBill) {
      const o = await this.outstanding.forParty(tx, user.companyId, KIND[args.type], args.partyId, args.docDate);
      const bill = o?.bills.find((b) => b.billType === args.refBill!.type && b.billId === args.refBill!.id);
      if (bill && bill.balance > 0) {
        allocations = [{ billType: bill.billType, billId: bill.billId!, billNo: bill.billNo, amount: D(r2(Math.min(bill.balance, args.amount))) }];
      }
    }
    return tx.voucher.create({
      data: {
        companyId: user.companyId, fyId: user.fyId, type: args.type, docNo, docDate: args.docDate, partyId: args.partyId, accountId: null,
        mode: 'NOTE', amount: D(args.amount), reason: `Goods returned (${args.returnNo})`, sourceType: args.type === 'CREDIT_NOTE' ? 'SALES_RETURN' : 'PURCHASE_RETURN',
        sourceId: args.returnId, createdBy: user.userId, allocations: { create: allocations },
      },
    });
  }

  async parties(user: SessionUser, type: string) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'view');
    return this.prisma.party.findMany({
      where: { companyId: user.companyId, type: KIND[t], isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, city: true, mobile: true },
    });
  }

  /** Open bills of a party for allocation (the voucher being edited is left out so its amounts can be re-entered). */
  async openBills(user: SessionUser, type: string, partyId: number, excludeVoucherId?: number) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'view');
    const o = await this.outstanding.forParty(this.prisma, user.companyId, KIND[t], partyId, todayUtc(), excludeVoucherId);
    if (!o) throw new NotFoundException('Party not found');
    return o;
  }

  /** Outstanding report: every customer or supplier with a balance, with ageing. */
  async report(user: SessionUser, kind: string) {
    const k = kind === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';
    await this.permissions.require(user, 'accounts.outstanding', 'view');
    const map = await this.outstanding.forParties(this.prisma, user.companyId, k, todayUtc());
    return [...map.values()]
      .filter((p) => Math.abs(p.balance) > 0.004 || p.bills.length)
      .sort((a, b) => b.balance - a.balance);
  }

  async create(user: SessionUser, type: string, input: VoucherInput) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'add');
    const plan = await this.prepare(user, t, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, t);
      if (plan.approvalId) await this.approvals.markUsed(tx, plan.approvalId, docNo);
      const v = await tx.voucher.create({
        data: { ...plan.header, type: t, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, allocations: { create: plan.allocations } },
      });
      await this.posting.post(tx, t, v.id);
      return v;
    });
    await this.audit.log(user, LABEL[t], String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, amount: saved.amount });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: VoucherInput) {
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    const t = before.type as VoucherType;
    await this.permissions.require(user, MENU[t], 'edit');
    if (before.status === 'CANCELLED') throw new BadRequestException('A cancelled voucher cannot be changed.');
    if (before.status === 'BOUNCED') throw new BadRequestException(`Cheque ${before.chequeNo} on ${before.docNo} bounced; undo the bounce (Accounts → Cheques) before changing it.`);
    this.assertNotFromReturn(before);
    const plan = await this.prepare(user, t, input, id);
    await this.prisma.$transaction(async (tx) => {
      if (plan.approvalId) await this.approvals.markUsed(tx, plan.approvalId, before.docNo);
      await tx.voucherAllocation.deleteMany({ where: { voucherId: id } });
      await tx.voucher.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId, allocations: { create: plan.allocations } } });
      await this.posting.post(tx, t, id);
    });
    await this.audit.log(user, LABEL[t], String(id), 'UPDATE', { amount: before.amount }, { amount: plan.header.amount });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    const t = before.type as VoucherType;
    await this.permissions.require(user, MENU[t], 'delete');
    if (before.status === 'CANCELLED') throw new BadRequestException('This voucher is already cancelled.');
    this.assertNotFromReturn(before);
    await this.assertYearOpen(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.voucher.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
      await tx.bankRecon.deleteMany({ where: { sourceType: t, sourceId: id } });
      await this.posting.post(tx, t, id); // removes its accounting entries
    });
    await this.audit.log(user, LABEL[t], String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  private async assertYearOpen(user: SessionUser) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    return year;
  }

  private async prepare(user: SessionUser, t: VoucherType, input: VoucherInput, existingId: number | null) {
    const errors: string[] = [];
    const year = await this.assertYearOpen(user);
    const who = KIND[t] === 'CUSTOMER' ? 'customer' : 'supplier';
    const note = isNote(t);

    const docDate = day(input?.docDate);

    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);

    const party = input?.partyId ? await this.prisma.party.findFirst({ where: { id: Number(input.partyId), companyId: user.companyId, type: KIND[t] } }) : null;
    if (!party) errors.push(`Select a ${who}.`);
    // Notes move no money, so they have no cash/bank account or payment mode.
    const account = note
      ? null
      : input?.accountId
        ? await this.prisma.party.findFirst({ where: { id: Number(input.accountId), companyId: user.companyId, type: { in: ['CASH', 'BANK'] } } })
        : null;
    if (!note && !account) errors.push('Select the cash or bank account.');
    const reason = String(input?.reason ?? '').trim();
    if (note && !reason) errors.push('Give a reason for the note (e.g. rate difference, scheme claim, short supply).');

    const mode = note ? 'NOTE' : MODES.includes(String(input?.mode)) ? String(input.mode) : '';
    if (!mode) errors.push('Choose how the money was paid: cash, cheque, bank transfer or UPI.');
    if (account && mode === 'CASH' && account.type !== 'CASH') errors.push('Cash must go to a cash account.');
    if (account && mode && mode !== 'CASH' && account.type !== 'BANK') errors.push('Cheque, bank transfer and UPI must go to a bank account.');
    const chequeDate = day(input?.chequeDate);
    if (mode === 'CHEQUE') {
      if (!String(input.chequeNo ?? '').trim()) errors.push('Cheque number is required.');
      if (!chequeDate) errors.push('Cheque date is required.');
    }
    if ((mode === 'BANK' || mode === 'UPI') && !String(input.reference ?? '').trim()) errors.push('Enter the UTR / UPI reference number.');

    const amount = r2(num(input?.amount));
    if (!(amount > 0)) errors.push('Amount must be more than 0.');

    const allocations = (input?.allocations ?? []).filter((a) => num(a.amount) !== 0);
    let allocated = 0;
    if (party && docDate) {
      const o = await this.outstanding.forParty(this.prisma, user.companyId, KIND[t], party.id, docDate, existingId);
      const seen = new Set<string>();
      for (const a of allocations) {
        const amt = r2(num(a.amount));
        const key = `${a.billType}-${a.billId ?? ''}`;
        const bill = o?.bills.find((b) => b.billType === a.billType && (b.billId ?? null) === (a.billId ?? null));
        if (seen.has(key)) errors.push('The same bill is listed twice.');
        seen.add(key);
        if (a.billType !== 'OPENING' && a.billType !== BILL[t]) errors.push('Wrong kind of bill for this voucher.');
        else if (!bill) errors.push(`Bill ${a.billId ?? 'opening'} has nothing left to pay or does not belong to ${party.name}.`);
        else if (amt < 0) errors.push(`${bill.billNo}: amount cannot be negative.`);
        else if (amt > bill.balance + 0.004) errors.push(`${bill.billNo}: ${amt.toFixed(2)} is more than its balance ${bill.balance.toFixed(2)}.`);
        allocated = r2(allocated + amt);
      }
      if (allocated > amount + 0.004) errors.push(`Bills adjusted (${allocated.toFixed(2)}) add up to more than the amount ${amount.toFixed(2)}.`);
    }
    if (errors.length) throw new BadRequestException(errors);

    // Large payments need the owner's OK (Settings → Approvals).
    let approvalId: number | null = null;
    const limit = t === 'PAYMENT' ? Number((await this.settings.get(user, 'approvals.paymentAbove')) ?? 0) : 0;
    if (limit > 0 && amount > limit) {
      approvalId = await this.approvals.check(
        user, 'PAYMENT', [party!.id, amount.toFixed(2), account?.id ?? '', existingId ?? 'new'].join('|'),
        { title: `Payment of ₹ ${amount.toFixed(2)} to ${party!.name}`, detail: `By ${mode.toLowerCase()} from ${account?.name ?? ''}; above the ${limit.toFixed(2)} limit for payments.`, amount },
        input.approvalId,
      );
    }
    const o = await this.outstanding.forParty(this.prisma, user.companyId, KIND[t], party!.id, docDate!, existingId);
    return {
      approvalId,
      header: {
        docDate: docDate!,
        partyId: party!.id,
        accountId: account?.id ?? null,
        mode,
        reason: note ? reason : null,
        amount: D(amount),
        chequeNo: mode === 'CHEQUE' ? String(input.chequeNo).trim() : null,
        chequeDate: mode === 'CHEQUE' ? chequeDate! : null,
        bankName: mode === 'CHEQUE' ? String(input.bankName ?? '').trim() || null : null,
        reference: String(input.reference ?? '').trim() || null,
        narration: String(input.narration ?? '').trim() || null,
      },
      allocations: allocations.map((a) => {
        const bill = o!.bills.find((b) => b.billType === a.billType && (b.billId ?? null) === (a.billId ?? null))!;
        return { billType: a.billType, billId: a.billId ?? null, billNo: bill.billNo, amount: D(r2(num(a.amount))) };
      }),
    };
  }
}
