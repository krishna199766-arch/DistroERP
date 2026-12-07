import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { r2 } from '../purchase/purchase-calc';

type Db = Prisma.TransactionClient | PrismaService;
export type PartyKind = 'CUSTOMER' | 'SUPPLIER';

export interface OpenBill {
  billType: 'SALE' | 'PURCHASE' | 'OPENING';
  billId: number | null;
  billNo: string;
  billDate: Date;
  dueDate: Date;
  amount: number;
  paid: number;
  balance: number;
  daysOverdue: number; // 0 when not yet due
}

export interface PartyOutstanding {
  partyId: number;
  partyName: string;
  creditLimit: number;
  creditDays: number;
  maxDueBills: number;
  /** Opening + bills − all receipts/payments. Positive = they owe us (customer) / we owe them (supplier). */
  balance: number;
  billed: number;
  settled: number;
  /** Money received/paid but not matched to any bill (advance). */
  onAccount: number;
  bills: OpenBill[]; // only bills with something left to pay, oldest first
  overdueBills: number;
  overdueAmount: number;
  ageing: { notDue: number; d0_30: number; d31_60: number; d61_90: number; d90plus: number };
}

const DAY = 86400000;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/**
 * Bill-wise outstanding for customers (credit sales vs receipts) and suppliers (credit purchases vs payments).
 * One bulk computation used by receipt/payment entry, the outstanding report and the credit check in billing.
 */
@Injectable()
export class OutstandingService {
  constructor(private readonly prisma: PrismaService) {}

  async forParties(
    db: Db,
    companyId: number,
    kind: PartyKind,
    asOf: Date,
    opts: { partyIds?: number[]; excludeVoucherId?: number | null; excludeBill?: { type: 'SALE' | 'PURCHASE'; id: number } } = {},
  ): Promise<Map<number, PartyOutstanding>> {
    const partyWhere: Prisma.PartyWhereInput = { companyId, type: kind, ...(opts.partyIds ? { id: { in: opts.partyIds } } : {}) };
    const parties = await db.party.findMany({ where: partyWhere });
    const ids = parties.map((p) => p.id);
    if (!ids.length) return new Map();

    // Money received/paid and credit/debit notes (returns, claims) all settle bills.
    const voucherTypes = kind === 'CUSTOMER' ? ['RECEIPT', 'CREDIT_NOTE'] : ['PAYMENT', 'DEBIT_NOTE'];
    const billType = kind === 'CUSTOMER' ? 'SALE' : 'PURCHASE';
    const year = await db.financialYear.findFirst({ where: { companyId }, orderBy: { startDate: 'asc' } });
    const openingDue = year?.startDate ?? asOf;

    const [docs, vouchers] = await Promise.all([
      kind === 'CUSTOMER'
        ? db.sale
            .findMany({
              where: { companyId, customerId: { in: ids }, status: 'SAVED', billType: 'CREDIT' },
              select: { id: true, docNo: true, docDate: true, dueDate: true, netAmount: true, customerId: true },
            })
            .then((rows) => rows.map((s) => ({ id: s.id, no: s.docNo, date: s.docDate, due: s.dueDate ?? s.docDate, amount: Number(s.netAmount), partyId: s.customerId })))
        : db.purchase
            .findMany({
              where: { companyId, supplierId: { in: ids }, status: 'SAVED', billType: 'CREDIT' },
              select: { id: true, docNo: true, supplierInvoiceNo: true, supplierInvoiceDate: true, docDate: true, netAmount: true, supplierId: true },
            })
            .then((rows) =>
              rows.map((p) => {
                const sup = parties.find((x) => x.id === p.supplierId)!;
                return { id: p.id, no: `${p.supplierInvoiceNo} (${p.docNo})`, date: p.supplierInvoiceDate, due: addDays(p.supplierInvoiceDate, sup.creditDays), amount: Number(p.netAmount), partyId: p.supplierId };
              }),
            ),
      db.voucher.findMany({
        where: { companyId, type: { in: voucherTypes }, status: 'SAVED', partyId: { in: ids }, ...(opts.excludeVoucherId ? { id: { not: opts.excludeVoucherId } } : {}) },
        include: { allocations: true },
      }),
    ]);

    const result = new Map<number, PartyOutstanding>();
    for (const p of parties) {
      const openingSign = kind === 'CUSTOMER' ? (p.openingDrCr === 'CR' ? -1 : 1) : p.openingDrCr === 'DR' ? -1 : 1;
      const opening = r2(Number(p.openingBalance) * openingSign);
      const myVouchers = vouchers.filter((v) => v.partyId === p.id);
      const allocs = myVouchers.flatMap((v) => v.allocations);
      const paidOn = (type: string, id: number | null) =>
        r2(allocs.filter((a) => a.billType === type && (id == null ? a.billId == null : a.billId === id)).reduce((s, a) => s + Number(a.amount), 0));

      const items: OpenBill[] = [];
      if (opening > 0) {
        const paid = paidOn('OPENING', null);
        items.push(bill('OPENING', null, 'Opening balance', openingDue, openingDue, opening, paid, asOf));
      }
      for (const d of docs.filter((x) => x.partyId === p.id)) {
        if (opts.excludeBill && opts.excludeBill.type === billType && opts.excludeBill.id === d.id) continue;
        items.push(bill(billType, d.id, d.no, d.date, d.due, d.amount, paidOn(billType, d.id), asOf));
      }
      items.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.billDate.getTime() - b.billDate.getTime());

      const settled = r2(myVouchers.reduce((s, v) => s + Number(v.amount), 0));
      const allocated = r2(allocs.reduce((s, a) => s + Number(a.amount), 0));
      const billed = r2(items.filter((i) => i.billType !== 'OPENING').reduce((s, i) => s + i.amount, 0));
      // A credit (advance) opening balance behaves like money already received.
      const advanceOpening = opening < 0 ? -opening : 0;
      const open = items.filter((i) => i.balance > 0.004);
      const overdue = open.filter((i) => i.daysOverdue > 0);
      const ageing = { notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
      for (const i of open) {
        const k = i.daysOverdue <= 0 ? 'notDue' : i.daysOverdue <= 30 ? 'd0_30' : i.daysOverdue <= 60 ? 'd31_60' : i.daysOverdue <= 90 ? 'd61_90' : 'd90plus';
        ageing[k] = r2(ageing[k] + i.balance);
      }
      result.set(p.id, {
        partyId: p.id,
        partyName: p.name,
        creditLimit: Number(p.creditLimit),
        creditDays: p.creditDays,
        maxDueBills: p.maxDueBills,
        balance: r2(Math.max(opening, 0) + billed - settled - advanceOpening),
        billed,
        settled,
        onAccount: r2(settled - allocated + advanceOpening),
        bills: open,
        overdueBills: overdue.length,
        overdueAmount: r2(overdue.reduce((s, i) => s + i.balance, 0)),
        ageing,
      });
    }
    return result;
  }

  async forParty(db: Db, companyId: number, kind: PartyKind, partyId: number, asOf: Date, excludeVoucherId?: number | null) {
    return (await this.forParties(db, companyId, kind, asOf, { partyIds: [partyId], excludeVoucherId })).get(partyId) ?? null;
  }

  /** Total already paid against one bill (for blocking cancel / edits below the paid amount). */
  async paidAgainst(db: Db, billType: 'SALE' | 'PURCHASE', billId: number) {
    const rows = await db.voucherAllocation.findMany({
      where: { billType, billId, voucher: { status: 'SAVED' } },
      include: { voucher: { select: { docNo: true } } },
    });
    return { amount: r2(rows.reduce((s, r) => s + Number(r.amount), 0)), vouchers: [...new Set(rows.map((r) => r.voucher.docNo))] };
  }
}

function bill(billType: OpenBill['billType'], billId: number | null, billNo: string, billDate: Date, dueDate: Date, amount: number, paid: number, asOf: Date): OpenBill {
  const balance = r2(amount - paid);
  const daysOverdue = Math.max(0, Math.floor((asOf.getTime() - dueDate.getTime()) / DAY));
  return { billType, billId, billNo, billDate, dueDate, amount: r2(amount), paid, balance, daysOverdue };
}
