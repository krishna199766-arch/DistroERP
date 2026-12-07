import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { r2 } from '../purchase/purchase-calc';

type Db = Prisma.TransactionClient | PrismaService;
export type SourceType =
  | 'SALE' | 'PURCHASE' | 'RECEIPT' | 'PAYMENT' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'SALES_RETURN' | 'PURCHASE_RETURN' | 'JOURNAL' | 'EXPENSE';

/** Ledgers the system posts to automatically. Code → name and the account group it sits under. */
export const SYSTEM_LEDGERS: Record<string, { name: string; group: string }> = {
  '#SALES': { name: 'Sales', group: 'Sales Accounts' },
  '#SRET': { name: 'Sales Returns', group: 'Sales Accounts' },
  '#PURCH': { name: 'Purchases', group: 'Purchase Accounts' },
  '#PRET': { name: 'Purchase Returns', group: 'Purchase Accounts' },
  '#OCGST': { name: 'Output CGST', group: 'Duties and Taxes' },
  '#OSGST': { name: 'Output SGST', group: 'Duties and Taxes' },
  '#OIGST': { name: 'Output IGST', group: 'Duties and Taxes' },
  '#OCESS': { name: 'Output GST Cess', group: 'Duties and Taxes' },
  '#ICGST': { name: 'Input CGST', group: 'Duties and Taxes' },
  '#ISGST': { name: 'Input SGST', group: 'Duties and Taxes' },
  '#IIGST': { name: 'Input IGST', group: 'Duties and Taxes' },
  '#ICESS': { name: 'Input GST Cess', group: 'Duties and Taxes' },
  '#FRTIN': { name: 'Freight Inward', group: 'Direct Expenses' },
  '#FRTOUT': { name: 'Freight Outward Recovered', group: 'Indirect Incomes' },
  '#ROUND': { name: 'Round Off', group: 'Indirect Expenses' },
  '#DISCA': { name: 'Discount Allowed', group: 'Indirect Expenses' },
  '#DISCR': { name: 'Discount Received', group: 'Indirect Incomes' },
  '#PLAC': { name: 'Profit & Loss A/c', group: 'Reserves and Surplus' },
};

interface Line { ledgerId: number; debit: number; credit: number }

/**
 * Turns every document into balanced double-entry lines in LedgerEntry.
 * Call post() inside the document's own transaction after saving, editing or cancelling it:
 * it removes the document's old lines and writes new ones (none when the document is cancelled).
 */
@Injectable()
export class PostingService {
  constructor(private readonly prisma: PrismaService) {}

  /** Finds (or creates on first use) a system ledger such as Sales or Output CGST. */
  async systemLedger(db: Db, companyId: number, code: keyof typeof SYSTEM_LEDGERS | string): Promise<number> {
    const def = SYSTEM_LEDGERS[code];
    const found = await db.party.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } });
    if (found) return found.id;
    const group = await db.accountGroup.findUnique({ where: { companyId_name: { companyId, name: def.group } } });
    const created = await db.party.create({ data: { companyId, type: 'GENERAL', code, name: def.name, groupId: group?.id ?? null, billType: 'CASH' } });
    return created.id;
  }

  private async cashLedger(db: Db, companyId: number): Promise<number> {
    const cash = await db.party.findFirst({ where: { companyId, type: 'CASH', isActive: true }, orderBy: [{ code: 'asc' }] });
    if (!cash) throw new InternalServerErrorException('No cash account exists. Add one before saving cash bills.');
    return cash.id;
  }

  async post(db: Db, sourceType: SourceType, sourceId: number): Promise<void> {
    await db.ledgerEntry.deleteMany({ where: { sourceType, sourceId } });
    const built = await this.build(db, sourceType, sourceId);
    if (!built || !built.lines.length) return;

    // Merge lines of the same ledger and side, drop zeros.
    const merged = new Map<string, Line>();
    for (const l of built.lines) {
      const d = r2(l.debit);
      const c = r2(l.credit);
      if (d <= 0 && c <= 0) continue;
      const k = `${l.ledgerId}-${d > 0 ? 'D' : 'C'}`;
      const m = merged.get(k) ?? { ledgerId: l.ledgerId, debit: 0, credit: 0 };
      m.debit = r2(m.debit + Math.max(d, 0));
      m.credit = r2(m.credit + Math.max(c, 0));
      merged.set(k, m);
    }
    const lines = [...merged.values()];
    const dr = r2(lines.reduce((s, l) => s + l.debit, 0));
    const cr = r2(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(dr - cr) > 0.004) {
      // Never let unbalanced books through; the whole document save is rolled back.
      throw new InternalServerErrorException(`Accounting entries for ${built.docNo} do not balance (Dr ${dr.toFixed(2)} / Cr ${cr.toFixed(2)}).`);
    }
    await db.ledgerEntry.createMany({
      data: lines.map((l) => ({
        companyId: built.companyId, fyId: built.fyId, date: built.date, ledgerId: l.ledgerId,
        debit: new Prisma.Decimal(l.debit), credit: new Prisma.Decimal(l.credit),
        sourceType, sourceId, docNo: built.docNo, narration: built.narration,
      })),
    });
    // A bounced cheque keeps its original entries and is reversed on the day it bounced.
    if (built.reversal) {
      await db.ledgerEntry.createMany({
        data: lines.map((l) => ({
          companyId: built.companyId, fyId: built.fyId, date: built.reversal!.date, ledgerId: l.ledgerId,
          debit: new Prisma.Decimal(l.credit), credit: new Prisma.Decimal(l.debit),
          sourceType, sourceId, docNo: built.docNo, narration: built.reversal!.narration,
        })),
      });
    }
  }

  private async build(db: Db, type: SourceType, id: number): Promise<{ companyId: number; fyId: number; date: Date; docNo: string; narration: string; lines: Line[]; reversal?: { date: Date; narration: string } } | null> {
    const L = (companyId: number, code: string) => this.systemLedger(db, companyId, code);
    const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
    const roundLines = async (companyId: number, roundOff: number, positiveSide: 'debit' | 'credit'): Promise<Line[]> => {
      if (!roundOff) return [];
      const ledgerId = await L(companyId, '#ROUND');
      const amt = Math.abs(roundOff);
      const side = roundOff > 0 ? positiveSide : positiveSide === 'debit' ? 'credit' : 'debit';
      return [{ ledgerId, debit: side === 'debit' ? amt : 0, credit: side === 'credit' ? amt : 0 }];
    };
    const taxLines = async (companyId: number, prefix: 'O' | 'I', side: 'debit' | 'credit', d: { cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal }): Promise<Line[]> => {
      const out: Line[] = [];
      for (const [code, amt] of [[`#${prefix}CGST`, n(d.cgstAmount)], [`#${prefix}SGST`, n(d.sgstAmount)], [`#${prefix}IGST`, n(d.igstAmount)], [`#${prefix}CESS`, n(d.cessAmount)]] as const) {
        if (amt) out.push({ ledgerId: await L(companyId, code), debit: side === 'debit' ? amt : 0, credit: side === 'credit' ? amt : 0 });
      }
      return out;
    };

    switch (type) {
      case 'SALE': {
        const s = await db.sale.findUnique({ where: { id } });
        if (!s || s.status !== 'SAVED') return null;
        const party = s.billType === 'CASH' ? await this.cashLedger(db, s.companyId) : s.customerId;
        const lines: Line[] = [
          { ledgerId: party, debit: n(s.netAmount), credit: 0 },
          { ledgerId: await L(s.companyId, '#SALES'), debit: 0, credit: n(s.taxableAmount) },
          ...(await taxLines(s.companyId, 'O', 'credit', s)),
          { ledgerId: await L(s.companyId, '#FRTOUT'), debit: 0, credit: n(s.freightAmount) + n(s.otherCharges) },
          ...(await roundLines(s.companyId, n(s.roundOff), 'credit')),
        ];
        return { companyId: s.companyId, fyId: s.fyId, date: s.docDate, docNo: s.docNo, narration: `Sales ${s.billType === 'CASH' ? '(cash) ' : ''}to ${s.customerName}`, lines };
      }
      case 'PURCHASE': {
        const p = await db.purchase.findUnique({ where: { id }, include: { supplier: { select: { name: true } } } });
        if (!p || p.status !== 'SAVED') return null;
        const party = p.billType === 'CASH' ? await this.cashLedger(db, p.companyId) : p.supplierId;
        const lines: Line[] = [
          { ledgerId: await L(p.companyId, '#PURCH'), debit: n(p.taxableAmount), credit: 0 },
          ...(await taxLines(p.companyId, 'I', 'debit', p)),
          { ledgerId: await L(p.companyId, '#FRTIN'), debit: n(p.freightAmount) + n(p.otherCharges), credit: 0 },
          ...(await roundLines(p.companyId, n(p.roundOff), 'debit')),
          { ledgerId: party, debit: 0, credit: n(p.netAmount) },
        ];
        return { companyId: p.companyId, fyId: p.fyId, date: p.docDate, docNo: p.docNo, narration: `Purchase from ${p.supplier.name}, invoice ${p.supplierInvoiceNo}`, lines };
      }
      case 'RECEIPT':
      case 'PAYMENT':
      case 'CREDIT_NOTE':
      case 'DEBIT_NOTE': {
        const v = await db.voucher.findUnique({ where: { id }, include: { party: { select: { name: true } } } });
        const bounced = v?.status === 'BOUNCED' && (v.type === 'RECEIPT' || v.type === 'PAYMENT');
        if (!v || (v.status !== 'SAVED' && !bounced)) return null;
        // Notes created by a return are posted by the return itself.
        if (v.sourceType) return null;
        const amt = n(v.amount);
        const other =
          v.type === 'RECEIPT' || v.type === 'PAYMENT'
            ? v.accountId!
            : await L(v.companyId, v.type === 'CREDIT_NOTE' ? '#DISCA' : '#DISCR');
        // Money/discount in from a customer: Dr other / Cr party. Out to a supplier: Dr party / Cr other.
        const towardsParty = v.type === 'RECEIPT' || v.type === 'CREDIT_NOTE';
        const lines: Line[] = towardsParty
          ? [{ ledgerId: other, debit: amt, credit: 0 }, { ledgerId: v.partyId, debit: 0, credit: amt }]
          : [{ ledgerId: v.partyId, debit: amt, credit: 0 }, { ledgerId: other, debit: 0, credit: amt }];
        const what = { RECEIPT: 'Received from', PAYMENT: 'Paid to', CREDIT_NOTE: 'Credit note to', DEBIT_NOTE: 'Debit note to' }[v.type as 'RECEIPT'];
        const detail = v.reason ?? v.chequeNo ?? v.reference ?? v.narration;
        const narration = `${what} ${v.party.name}${detail ? ` · ${detail}` : ''}`;
        const reversal = bounced ? { date: new Date(`${(v.bouncedAt ?? v.docDate).toISOString().slice(0, 10)}T00:00:00Z`), narration: `Cheque ${v.chequeNo ?? ''} bounced${v.bounceReason ? ` · ${v.bounceReason}` : ''}` } : undefined;
        return { companyId: v.companyId, fyId: v.fyId, date: v.docDate, docNo: v.docNo, narration, lines, reversal };
      }
      case 'JOURNAL':
      case 'EXPENSE': {
        const j = await db.journal.findUnique({ where: { id }, include: { lines: { include: { ledger: { select: { name: true } } } } } });
        if (!j || j.status !== 'SAVED') return null;
        if (type === 'JOURNAL') {
          const lines: Line[] = j.lines.map((l) => ({ ledgerId: l.ledgerId, debit: n(l.debit), credit: n(l.credit) }));
          return { companyId: j.companyId, fyId: j.fyId, date: j.docDate, docNo: j.docNo, narration: j.narration ?? 'Journal', lines };
        }
        // Expense: Dr each expense, Dr input GST (claimable), Cr the cash/bank account paid from.
        const lines: Line[] = j.lines.map((l) => ({ ledgerId: l.ledgerId, debit: n(l.debit), credit: 0 }));
        let cgst = 0;
        let igst = 0;
        for (const l of j.lines) {
          if (j.isInterState) igst = r2(igst + n(l.taxAmount));
          else cgst = r2(cgst + n(l.taxAmount) / 2);
        }
        if (cgst) lines.push({ ledgerId: await L(j.companyId, '#ICGST'), debit: cgst, credit: 0 }, { ledgerId: await L(j.companyId, '#ISGST'), debit: cgst, credit: 0 });
        if (igst) lines.push({ ledgerId: await L(j.companyId, '#IIGST'), debit: igst, credit: 0 });
        lines.push({ ledgerId: j.accountId!, debit: 0, credit: n(j.amount) });
        const what = [...new Set(j.lines.map((l) => l.ledger.name))].join(', ');
        return { companyId: j.companyId, fyId: j.fyId, date: j.docDate, docNo: j.docNo, narration: `Paid for ${what}${j.narration ? ` · ${j.narration}` : ''}`, lines };
      }
      case 'SALES_RETURN':
      case 'PURCHASE_RETURN': {
        const r = await db.returnDoc.findUnique({ where: { id } });
        if (!r || r.status !== 'SAVED') return null;
        const sales = type === 'SALES_RETURN';
        const lines: Line[] = sales
          ? [
              { ledgerId: await L(r.companyId, '#SRET'), debit: n(r.taxableAmount), credit: 0 },
              ...(await taxLines(r.companyId, 'O', 'debit', r)),
              ...(await roundLines(r.companyId, n(r.roundOff), 'debit')),
              { ledgerId: r.partyId, debit: 0, credit: n(r.netAmount) },
            ]
          : [
              { ledgerId: r.partyId, debit: n(r.netAmount), credit: 0 },
              { ledgerId: await L(r.companyId, '#PRET'), debit: 0, credit: n(r.taxableAmount) },
              ...(await taxLines(r.companyId, 'I', 'credit', r)),
              ...(await roundLines(r.companyId, n(r.roundOff), 'credit')),
            ];
        return {
          companyId: r.companyId, fyId: r.fyId, date: r.docDate, docNo: r.docNo,
          narration: `${sales ? 'Goods returned by' : 'Goods returned to'} ${r.partyName}${r.refBillNo ? ` against ${r.refBillNo}` : ''}`,
          lines,
        };
      }
    }
  }

  /** Re-posts every document of the company (used once after this module arrives, and as a repair tool). */
  async rebuild(companyId: number) {
    const [sales, purchases, vouchers, returns, journals] = await Promise.all([
      this.prisma.sale.findMany({ where: { companyId }, select: { id: true } }),
      this.prisma.purchase.findMany({ where: { companyId }, select: { id: true } }),
      this.prisma.voucher.findMany({ where: { companyId }, select: { id: true, type: true } }),
      this.prisma.returnDoc.findMany({ where: { companyId }, select: { id: true, kind: true } }),
      this.prisma.journal.findMany({ where: { companyId }, select: { id: true, type: true } }),
    ]);
    const jobs: [SourceType, number][] = [
      ...purchases.map((p) => ['PURCHASE', p.id] as [SourceType, number]),
      ...sales.map((s) => ['SALE', s.id] as [SourceType, number]),
      ...returns.map((r) => [r.kind === 'SALES' ? 'SALES_RETURN' : 'PURCHASE_RETURN', r.id] as [SourceType, number]),
      ...vouchers.map((v) => [v.type as SourceType, v.id] as [SourceType, number]),
      ...journals.map((j) => [j.type as SourceType, j.id] as [SourceType, number]),
    ];
    for (const [t, id] of jobs) await this.prisma.$transaction((tx) => this.post(tx, t, id));
    return { documents: jobs.length };
  }
}
