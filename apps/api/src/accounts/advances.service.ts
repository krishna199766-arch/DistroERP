import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';
import { OutstandingService, PartyKind } from './outstanding.service';

const MENU = 'accounts.advances';
const VTYPES: Record<PartyKind, string[]> = { CUSTOMER: ['RECEIPT', 'CREDIT_NOTE'], SUPPLIER: ['PAYMENT', 'DEBIT_NOTE'] };
const BILL: Record<PartyKind, 'SALE' | 'PURCHASE'> = { CUSTOMER: 'SALE', SUPPLIER: 'PURCHASE' };
const D = (n: number) => new Prisma.Decimal(String(n));
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

export interface ApplyInput {
  kind: string;
  partyId: number;
  /** Only this receipt/payment/note (otherwise oldest first). */
  voucherId?: number | null;
  /** Only this bill (otherwise oldest due first). OPENING with no id = the opening balance. */
  billType?: 'SALE' | 'PURCHASE' | 'OPENING' | null;
  billId?: number | null;
  /** At most this much (otherwise as much as possible). */
  amount?: number | string | null;
}

/**
 * Advances: money received or paid (and credit/debit notes) not yet matched to any bill ("on account").
 * Applying one only adds bill-wise allocations; the ledger already has the money, so nothing is re-posted.
 */
@Injectable()
export class AdvancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly outstanding: OutstandingService,
    private readonly audit: AuditService,
  ) {}

  private kind(k: string): PartyKind {
    if (k !== 'CUSTOMER' && k !== 'SUPPLIER') throw new BadRequestException('kind must be CUSTOMER or SUPPLIER');
    return k;
  }

  /** Vouchers with money left to apply, by party, with each party's open bills. */
  async list(user: SessionUser, kindRaw: string, partyId?: number) {
    await this.permissions.require(user, MENU, 'view');
    const kind = this.kind(kindRaw);
    const vouchers = await this.prisma.voucher.findMany({
      where: { companyId: user.companyId, type: { in: VTYPES[kind] }, status: 'SAVED', ...(partyId ? { partyId } : {}) },
      orderBy: [{ docDate: 'asc' }, { id: 'asc' }],
      include: { allocations: true, party: { select: { id: true, name: true, code: true } } },
    });
    const open = vouchers
      .map((v) => {
        const allocated = r2(v.allocations.reduce((s, a) => s + Number(a.amount), 0));
        return {
          id: v.id, type: v.type, docNo: v.docNo, docDate: v.docDate, partyId: v.partyId, party: v.party, mode: v.mode, sourceType: v.sourceType,
          amount: Number(v.amount), allocated, unallocated: r2(Number(v.amount) - allocated),
          allocations: v.allocations.map((a) => ({ billType: a.billType, billId: a.billId, billNo: a.billNo, amount: Number(a.amount) })),
        };
      });
    const withMoney = open.filter((v) => v.unallocated > 0.004);
    const ids = [...new Set((partyId ? open : withMoney).map((v) => v.partyId))];
    if (partyId && !ids.includes(partyId)) ids.push(partyId);
    const outs = ids.length ? await this.outstanding.forParties(this.prisma, user.companyId, kind, todayUtc(), { partyIds: ids }) : new Map();
    const parties = ids
      .map((id) => {
        const o = outs.get(id);
        const mine = withMoney.filter((v) => v.partyId === id);
        const advance = r2(mine.reduce((s, v) => s + v.unallocated, 0));
        const due = r2((o?.bills ?? []).reduce((s: number, b: { balance: number }) => s + b.balance, 0));
        return {
          partyId: id,
          name: o?.partyName ?? open.find((v) => v.partyId === id)?.party.name ?? '',
          advance, due, canApply: r2(Math.min(advance, due)),
          vouchers: mine,
          // Allocations that can be released, newest first (only when one party is asked for).
          applied: partyId ? open.filter((v) => v.partyId === id && v.allocations.length).reverse() : undefined,
          bills: o?.bills ?? [],
        };
      })
      .filter((p) => partyId || p.advance > 0.004)
      .sort((a, b) => b.canApply - a.canApply || b.advance - a.advance);
    return {
      kind, parties,
      totalAdvance: r2(parties.reduce((s, p) => s + p.advance, 0)),
      totalCanApply: r2(parties.reduce((s, p) => s + p.canApply, 0)),
    };
  }

  /** Apply advances to bills: oldest money to oldest-due bills, or one voucher / one bill / one amount if given. */
  async apply(user: SessionUser, input: ApplyInput) {
    await this.permissions.require(user, MENU, 'edit');
    const kind = this.kind(input?.kind);
    const partyId = Number(input?.partyId);
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: user.companyId, type: kind } });
    if (!party) throw new NotFoundException(`${kind === 'CUSTOMER' ? 'Customer' : 'Supplier'} not found`);
    await this.assertYearOpen(user);
    const cap = input.amount != null && input.amount !== '' ? r2(Number(input.amount)) : Infinity;
    if (!(cap > 0)) throw new BadRequestException('Amount to apply must be more than 0.');
    if (input.billType && input.billType !== 'OPENING' && input.billType !== BILL[kind]) throw new BadRequestException('Wrong kind of bill.');

    const applied: { voucherId: number; voucherNo: string; billType: string; billId: number | null; billNo: string; amount: number }[] = [];
    await this.prisma.$transaction(async (tx) => {
      const o = await this.outstanding.forParty(tx, user.companyId, kind, party.id, todayUtc());
      let bills = (o?.bills ?? []).map((b) => ({ ...b }));
      if (input.billType) {
        bills = bills.filter((b) => b.billType === input.billType && (b.billId ?? null) === (input.billId ?? null));
        if (!bills.length) throw new BadRequestException('That bill has nothing left to pay or does not belong to this party.');
      }
      const vouchers = await tx.voucher.findMany({
        where: { companyId: user.companyId, partyId: party.id, type: { in: VTYPES[kind] }, status: 'SAVED', ...(input.voucherId ? { id: Number(input.voucherId) } : {}) },
        orderBy: [{ docDate: 'asc' }, { id: 'asc' }],
        include: { allocations: true },
      });
      if (input.voucherId && !vouchers.length) throw new BadRequestException('That voucher is not an open advance of this party.');
      let left = cap;
      for (const v of vouchers) {
        let vLeft = r2(Number(v.amount) - v.allocations.reduce((s, a) => s + Number(a.amount), 0));
        for (const b of bills) {
          if (vLeft <= 0.004 || left <= 0.004) break;
          if (b.balance <= 0.004) continue;
          const take = r2(Math.min(vLeft, b.balance, left));
          const existing = v.allocations.find((a) => a.billType === b.billType && (a.billId ?? null) === (b.billId ?? null));
          if (existing) await tx.voucherAllocation.update({ where: { id: existing.id }, data: { amount: { increment: D(take) } } });
          else await tx.voucherAllocation.create({ data: { voucherId: v.id, billType: b.billType, billId: b.billId, billNo: b.billNo, amount: D(take) } });
          applied.push({ voucherId: v.id, voucherNo: v.docNo, billType: b.billType, billId: b.billId, billNo: b.billNo, amount: take });
          vLeft = r2(vLeft - take);
          b.balance = r2(b.balance - take);
          left = r2(left - take);
        }
        if (left <= 0.004) break;
      }
    });
    const total = r2(applied.reduce((s, a) => s + a.amount, 0));
    if (total > 0) await this.audit.log(user, 'Advance applied', String(party.id), 'UPDATE', undefined, { party: party.name, total, applied });
    return { party: party.name, total, applied };
  }

  /** Take an applied amount back off a bill; it becomes an advance again. */
  async release(user: SessionUser, input: { voucherId: number; billType: string; billId: number | null }) {
    await this.permissions.require(user, MENU, 'edit');
    await this.assertYearOpen(user);
    const v = await this.prisma.voucher.findFirst({ where: { id: Number(input?.voucherId), companyId: user.companyId, status: 'SAVED' }, include: { allocations: true } });
    if (!v) throw new NotFoundException('Voucher not found');
    const rows = v.allocations.filter((a) => a.billType === input.billType && (a.billId ?? null) === (input.billId ?? null));
    if (!rows.length) throw new BadRequestException(`${v.docNo} is not applied to that bill.`);
    const amount = r2(rows.reduce((s, a) => s + Number(a.amount), 0));
    await this.prisma.voucherAllocation.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await this.audit.log(user, 'Advance released', String(v.id), 'UPDATE', { billNo: rows[0].billNo, amount }, { billNo: null });
    return { voucherNo: v.docNo, billNo: rows[0].billNo, amount };
  }

  private async assertYearOpen(user: SessionUser) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
  }
}
