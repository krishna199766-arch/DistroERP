import { PeriodService } from '../common/period.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SettingsService } from '../settings/settings.service';
import { StockService } from '../stock/stock.service';
import { VoucherService } from '../accounts/voucher.service';
import { PostingService } from '../accounts/posting.service';
import { SessionUser } from '../auth/auth.types';
import { calculateBill, isInterState, r2 } from '../purchase/purchase-calc';

export type ReturnKind = 'SALES' | 'PURCHASE';
const MENU: Record<ReturnKind, string> = { SALES: 'inventory.salesReturn', PURCHASE: 'inventory.purchaseReturn' };
const PARTY: Record<ReturnKind, string> = { SALES: 'CUSTOMER', PURCHASE: 'SUPPLIER' };
const SEQ: Record<ReturnKind, string> = { SALES: 'SALES_RETURN', PURCHASE: 'PURCHASE_RETURN' };
const CONDITIONS = ['SALEABLE', 'EXPIRED', 'DAMAGED'];
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const DAY = 86400000;

export interface ReturnLineInput {
  refLineId?: number | null;
  productId: number;
  batchId: number;
  qty: number | string;
  freeQty?: number | string;
  rate?: number | string;
  discPct?: number | string;
  condition?: string;
}
export interface ReturnInput {
  docDate: string;
  partyId: number;
  refBillId?: number | null;
  /** Sales return: godown for saleable goods (expired/damaged always go to the damage godown). Purchase return: godown the goods leave from. */
  godownId?: number | null;
  remarks?: string;
  lines: ReturnLineInput[];
}

interface RefLine { id: number; productId: number; batchId: number; qty: number; freeQty: number; rate: number; discPct: number }

@Injectable()
export class ReturnsService {
  constructor(
    private readonly period: PeriodService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
    private readonly stock: StockService,
    private readonly seq: DocSequenceService,
    private readonly vouchers: VoucherService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
  ) {}

  private kind(k: string): ReturnKind {
    if (k !== 'SALES' && k !== 'PURCHASE') throw new BadRequestException('kind must be SALES or PURCHASE');
    return k;
  }

  // ───────────── reads ─────────────

  async list(user: SessionUser, kind: string, q?: string, from?: string, to?: string) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'view');
    const where: Prisma.ReturnDocWhereInput = { companyId: user.companyId, fyId: user.fyId, kind: k };
    const f = day(from);
    const t = day(to);
    if (f || t) where.docDate = { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) };
    if (q?.trim()) {
      const s = q.trim();
      where.OR = [{ docNo: { contains: s, mode: 'insensitive' } }, { partyName: { contains: s, mode: 'insensitive' } }, { refBillNo: { contains: s, mode: 'insensitive' } }];
    }
    const rows = await this.prisma.returnDoc.findMany({ where, orderBy: [{ docDate: 'desc' }, { id: 'desc' }], take: 500, include: { _count: { select: { lines: true } } } });
    const notes = await this.prisma.voucher.findMany({ where: { id: { in: rows.map((r) => r.noteId).filter((x): x is number => !!x) } }, select: { id: true, docNo: true } });
    return rows.map((r) => ({ ...r, noteNo: notes.find((n) => n.id === r.noteId)?.docNo ?? null }));
  }

  async get(user: SessionUser, id: number) {
    const r = await this.prisma.returnDoc.findFirst({
      where: { id, companyId: user.companyId },
      include: { lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { id: true, code: true, name: true } } } } },
    });
    if (!r) throw new NotFoundException('Return not found');
    await this.permissions.require(user, MENU[r.kind as ReturnKind], 'view');
    const note = r.noteId ? await this.prisma.voucher.findUnique({ where: { id: r.noteId }, include: { allocations: true } }) : null;
    return { ...r, note };
  }

  async parties(user: SessionUser, kind: string) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'view');
    return this.prisma.party.findMany({
      where: { companyId: user.companyId, type: PARTY[k], isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, city: true, mobile: true, stateCode: true, allowReturns: true },
    });
  }

  /** Recent bills of the party with what can still be returned from each line. */
  async bills(user: SessionUser, kind: string, partyId: number) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'view');
    const bills =
      k === 'SALES'
        ? (
            await this.prisma.sale.findMany({
              where: { companyId: user.companyId, customerId: partyId, status: 'SAVED' },
              orderBy: { docDate: 'desc' },
              take: 50,
              include: { lines: { include: { product: { select: { name: true } } }, orderBy: { lineNo: 'asc' } } },
            })
          ).map((b) => ({ id: b.id, docNo: b.docNo, docDate: b.docDate, billType: b.billType, netAmount: b.netAmount, cashDiscPct: b.cashDiscPct, isInterState: b.isInterState, lines: b.lines }))
        : (
            await this.prisma.purchase.findMany({
              where: { companyId: user.companyId, supplierId: partyId, status: 'SAVED' },
              orderBy: { docDate: 'desc' },
              take: 50,
              include: { lines: { include: { product: { select: { name: true } } }, orderBy: { lineNo: 'asc' } } },
            })
          ).map((b) => ({ id: b.id, docNo: `${b.docNo} · inv ${b.supplierInvoiceNo}`, docDate: b.docDate, billType: b.billType, netAmount: b.netAmount, cashDiscPct: b.cashDiscPct, isInterState: b.isInterState, lines: b.lines }));

    const returned = await this.returnedByLine(k, bills.flatMap((b) => b.lines.map((l) => l.id)));
    return bills.map((b) => ({
      ...b,
      lines: b.lines.map((l) => {
        const done = returned.get(l.id) ?? { qty: 0, free: 0 };
        return {
          lineId: l.id, productId: l.productId, productName: l.product.name, batchId: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate,
          qty: Number(l.qty), freeQty: Number(l.freeQty), rate: Number(l.rate), discPct: Number(l.discPct), gstPct: Number(l.gstPct),
          returnedQty: done.qty, returnedFree: done.free,
          returnableQty: r2(Number(l.qty) - done.qty), returnableFree: r2(Number(l.freeQty) - done.free),
        };
      }),
    }));
  }

  /** For returns without a bill: any product, any batch (sales) or batches in stock (purchase). */
  async products(user: SessionUser, kind: string) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'view');
    return this.prisma.product.findMany({
      where: { companyId: user.companyId, isActive: true, ...(k === 'SALES' ? { allowReturn: true } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, saleRate: true, costRate: true, taxCode: { select: { name: true, igst: true, cess: true } } },
    });
  }

  async batches(user: SessionUser, kind: string, productId: number, godownId?: number) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'view');
    return this.stock.productBatches(user.companyId, productId, k === 'PURCHASE', k === 'PURCHASE' ? godownId : undefined);
  }

  // ───────────── writes ─────────────

  async create(user: SessionUser, kind: string, input: ReturnInput) {
    const k = this.kind(kind);
    await this.permissions.require(user, MENU[k], 'add');
    const plan = await this.prepare(user, k, input);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, SEQ[k]);
      const doc = await tx.returnDoc.create({ data: { ...plan.header, kind: k, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId } });
      for (const l of plan.lines) {
        const c = l.calc;
        const line = await tx.returnLine.create({
          data: {
            returnId: doc.id, lineNo: l.lineNo, refLineId: l.refLineId, productId: l.product.id, batchId: l.batch.id, batchNo: l.batch.batchNo,
            expiryDate: l.batch.expiryDate, condition: l.condition, qty: D(l.qty), freeQty: D(l.freeQty), rate: D(l.rate), discPct: D(l.discPct),
            grossAmount: D(c.grossAmount), discAmount: D(c.discAmount), cashDiscAmount: D(c.cashDiscAmount), taxableAmount: D(c.taxableAmount),
            taxCodeId: l.product.taxCode!.id, gstPct: D(l.gstPct), cgstAmount: D(c.cgstAmount), sgstAmount: D(c.sgstAmount), igstAmount: D(c.igstAmount),
            cessPct: D(l.cessPct), cessAmount: D(c.cessAmount), lineTotal: D(c.lineTotal), costRate: l.batch.costRate,
          },
        });
        // Saleable goods come back into the chosen godown; expired/damaged go to the damage godown (kept out of
        // saleable stock and stock value, ready to claim from the supplier). Purchase returns take stock out of the chosen godown.
        const units = l.qty + l.freeQty;
        const godownId = k === 'SALES' && l.condition !== 'SALEABLE' ? plan.damageMove : plan.godownMove;
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId, fyId: user.fyId, date: plan.header.docDate, productId: l.product.id, batchId: l.batch.id, godownId,
            ...(k === 'SALES' ? { qtyIn: D(l.qty), freeIn: D(l.freeQty) } : { qtyOut: D(l.qty), freeOut: D(l.freeQty) }),
            value: D(r2(Number(l.batch.costRate) * units)), sourceType: SEQ[k], sourceId: doc.id, sourceLine: line.id,
          },
        });
      }
      if (k === 'PURCHASE') await this.stock.assertNonNegative(tx, user.companyId, plan.lines.map((l) => l.batch.id));
      const note = await this.vouchers.createNoteForReturn(tx, user, {
        type: k === 'SALES' ? 'CREDIT_NOTE' : 'DEBIT_NOTE',
        partyId: plan.header.partyId,
        docDate: plan.header.docDate,
        amount: Number(plan.header.netAmount),
        returnId: doc.id,
        returnNo: docNo,
        refBill: plan.header.refBillId ? { type: k === 'SALES' ? 'SALE' : 'PURCHASE', id: plan.header.refBillId } : null,
      });
      const updated = await tx.returnDoc.update({ where: { id: doc.id }, data: { noteId: note.id } });
      await this.posting.post(tx, SEQ[k] as 'SALES_RETURN' | 'PURCHASE_RETURN', doc.id);
      return updated;
    });
    await this.audit.log(user, k === 'SALES' ? 'Sales return' : 'Purchase return', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, net: saved.netAmount });
    return this.get(user, saved.id);
  }

  async cancel(user: SessionUser, id: number) {
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    const k = before.kind as ReturnKind;
    await this.permissions.require(user, MENU[k], 'delete');
    if (before.status === 'CANCELLED') throw new BadRequestException('This return is already cancelled.');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, SEQ[k], id);
      // A cancelled sales return takes its goods back out of stock; they must still be there.
      if (k === 'SALES') await this.stock.assertNonNegative(tx, user.companyId, before.lines.map((l) => l.batchId));
      if (before.noteId) await tx.voucher.update({ where: { id: before.noteId }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
      await tx.returnDoc.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      await this.posting.post(tx, SEQ[k] as 'SALES_RETURN' | 'PURCHASE_RETURN', id); // removes its accounting entries
    });
    await this.audit.log(user, k === 'SALES' ? 'Sales return' : 'Purchase return', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  // ───────────── internals ─────────────

  private async returnedByLine(k: ReturnKind, lineIds: number[], excludeReturnId?: number) {
    const map = new Map<number, { qty: number; free: number }>();
    if (!lineIds.length) return map;
    const rows = await this.prisma.returnLine.findMany({
      where: { refLineId: { in: lineIds }, doc: { kind: k, status: 'SAVED', ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}) } },
      select: { refLineId: true, qty: true, freeQty: true },
    });
    for (const r of rows) {
      const m = map.get(r.refLineId!) ?? { qty: 0, free: 0 };
      m.qty = r2(m.qty + Number(r.qty));
      m.free = r2(m.free + Number(r.freeQty));
      map.set(r.refLineId!, m);
    }
    return map;
  }

  private async prepare(user: SessionUser, k: ReturnKind, input: ReturnInput) {
    const errors: string[] = [];
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const [windowRaw, invoiceOnly, roundRaw] = await Promise.all([
      this.settings.get(user, 'sales.returnWindowDays'),
      this.settings.bool(user, 'sales.invoiceWiseReturnOnly', false),
      this.settings.get(user, 'sales.roundOff'),
    ]);

    const docDate = day(input?.docDate);

    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);

    const party = input?.partyId ? await this.prisma.party.findFirst({ where: { id: Number(input.partyId), companyId: user.companyId, type: PARTY[k] } }) : null;
    if (!party) errors.push(`Select a ${k === 'SALES' ? 'customer' : 'supplier'}.`);
    else if (k === 'SALES' && !party.allowReturns) errors.push(`Returns are not allowed for ${party.name} (customer master → Credit & sales).`);

    // Original bill
    let ref: { id: number; docNo: string; docDate: Date; isInterState: boolean; cashDiscPct: number; lines: RefLine[] } | null = null;
    if (input?.refBillId) {
      if (k === 'SALES') {
        const s = await this.prisma.sale.findFirst({ where: { id: Number(input.refBillId), companyId: user.companyId, status: 'SAVED' }, include: { lines: true } });
        if (s && party && s.customerId === party.id) {
          ref = { id: s.id, docNo: s.docNo, docDate: s.docDate, isInterState: s.isInterState, cashDiscPct: Number(s.cashDiscPct), lines: s.lines.map(toRef) };
        }
      } else {
        const p = await this.prisma.purchase.findFirst({ where: { id: Number(input.refBillId), companyId: user.companyId, status: 'SAVED' }, include: { lines: true } });
        if (p && party && p.supplierId === party.id) {
          ref = { id: p.id, docNo: p.docNo, docDate: p.docDate, isInterState: p.isInterState, cashDiscPct: Number(p.cashDiscPct), lines: p.lines.map(toRef) };
        }
      }
      if (!ref) errors.push('The original bill was not found, is cancelled, or belongs to someone else.');
    } else if (k === 'SALES' && invoiceOnly) {
      errors.push('Returns must be made against an invoice (Settings → Sales → Sale Return).');
    }
    const windowDays = num(windowRaw);
    if (k === 'SALES' && ref && docDate && windowDays > 0 && (docDate.getTime() - ref.docDate.getTime()) / DAY > windowDays) {
      errors.push(`Invoice ${ref.docNo} is older than the ${windowDays}-day return window.`);
    }
    if (ref && docDate && docDate < ref.docDate) errors.push('Return date cannot be before the bill date.');

    const raw = (input?.lines ?? []).filter((l) => l && l.productId && num(l.qty) + num(l.freeQty) > 0);
    if (!raw.length) errors.push('Enter the quantity returned for at least one item.');
    const [products, batches] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: raw.map((l) => Number(l.productId)) } }, include: { taxCode: true } }),
      this.prisma.batch.findMany({ where: { id: { in: raw.map((l) => Number(l.batchId)).filter(Boolean) } } }),
    ]);
    const already = await this.returnedByLine(k, raw.map((l) => Number(l.refLineId)).filter(Boolean));
    const need = new Map<number, number>();

    const lines = raw.map((l, i) => {
      const n = i + 1;
      const p = products.find((x) => x.id === Number(l.productId));
      const label = `Line ${n}${p ? ` (${p.name})` : ''}`;
      const qty = num(l.qty);
      const freeQty = num(l.freeQty);
      let rate = num(l.rate);
      let discPct = num(l.discPct);
      let batch = batches.find((b) => b.id === Number(l.batchId));
      const refLine = l.refLineId && ref ? ref.lines.find((x) => x.id === Number(l.refLineId)) : undefined;
      if (l.refLineId && !refLine) errors.push(`${label}: not part of the original bill.`);
      if (refLine) {
        // Against a bill: same batch, rate and discount as billed, and no more than what is left to return.
        rate = refLine.rate;
        discPct = refLine.discPct;
        batch = batches.find((b) => b.id === refLine.batchId) ?? batch;
        const done = already.get(refLine.id) ?? { qty: 0, free: 0 };
        if (qty > r2(refLine.qty - done.qty) + 1e-9) errors.push(`${label}: only ${r2(refLine.qty - done.qty)} left to return (billed ${refLine.qty}, returned ${done.qty}).`);
        if (freeQty > r2(refLine.freeQty - done.free) + 1e-9) errors.push(`${label}: only ${r2(refLine.freeQty - done.free)} free left to return.`);
      } else if (ref) {
        errors.push(`${label}: pick the item from the original bill.`);
      }
      if (!p) errors.push(`${label}: product not found.`);
      else {
        if (k === 'SALES' && !p.allowReturn) errors.push(`${label}: this product is not accepted back (product master → General).`);
        if (!p.taxCode) errors.push(`${label}: product has no GST rate.`);
      }
      if (!batch || (p && batch.productId !== p.id)) errors.push(`${label}: choose a batch.`);
      if (qty < 0 || freeQty < 0) errors.push(`${label}: quantities cannot be negative.`);
      if (!(rate > 0) && qty > 0) errors.push(`${label}: rate is required.`);
      if (!(discPct >= 0 && discPct <= 100)) errors.push(`${label}: discount % must be between 0 and 100.`);
      const condition = k === 'SALES' ? (CONDITIONS.includes(String(l.condition)) ? String(l.condition) : 'SALEABLE') : 'SALEABLE';
      if (k === 'PURCHASE' && batch) need.set(batch.id, (need.get(batch.id) ?? 0) + qty + freeQty);
      return {
        lineNo: n, refLineId: refLine?.id ?? null, product: p!, batch: batch!, qty, freeQty, rate, discPct, condition,
        gstPct: p?.taxCode ? Number(p.taxCode.igst) : 0, cessPct: p?.taxCode ? Number(p.taxCode.cess) : 0,
      };
    });

    const godown = await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    if (k === 'SALES' && !godown.isSaleable) errors.push(`${godown.name} is not a saleable godown; mark the item's condition as expired or damaged instead.`);
    const damage = k === 'SALES' && lines.some((l) => l.condition !== 'SALEABLE') ? await this.stock.damageGodown(this.prisma, user.companyId) : null;
    if (k === 'PURCHASE' && need.size) {
      const have = await this.stock.batchQty(this.prisma, user.companyId, [...need.keys()], godown.id);
      for (const [batchId, want] of need) {
        if (want > (have.get(batchId) ?? 0) + 1e-9) {
          const b = batches.find((x) => x.id === batchId)!;
          errors.push(`Batch ${b.batchNo}: only ${have.get(batchId) ?? 0} in ${godown.name} to send back, return needs ${want}.`);
        }
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    const inter = ref ? ref.isInterState : isInterState(company.stateCode, party!.stateCode);
    const calc = calculateBill({
      lines,
      cashDiscPct: ref?.cashDiscPct ?? 0,
      isInterState: inter,
      freightAmount: 0,
      otherCharges: 0,
      roundTo: k === 'SALES' ? num(roundRaw) || 1 : 1,
    });

    return {
      header: {
        docDate: docDate!,
        partyId: party!.id,
        partyName: party!.name,
        partyGstin: party!.gstin,
        isInterState: inter,
        refBillId: ref?.id ?? null,
        refBillNo: ref?.docNo ?? null,
        refBillDate: ref?.docDate ?? null,
        cashDiscPct: D(ref?.cashDiscPct ?? 0),
        grossAmount: D(calc.grossAmount),
        itemDiscAmount: D(calc.itemDiscAmount),
        cashDiscAmount: D(calc.cashDiscAmount),
        taxableAmount: D(calc.taxableAmount),
        cgstAmount: D(calc.cgstAmount),
        sgstAmount: D(calc.sgstAmount),
        igstAmount: D(calc.igstAmount),
        cessAmount: D(calc.cessAmount),
        roundOff: D(calc.roundOff),
        netAmount: D(calc.netAmount),
        remarks: input.remarks?.trim() || null,
        godownId: godown.id,
      },
      godownMove: await this.stock.movementGodownId(this.prisma, user.companyId, godown.id),
      damageMove: damage ? await this.stock.movementGodownId(this.prisma, user.companyId, damage.id) : null,
      lines: lines.map((l, i) => ({ ...l, calc: calc.lines[i] })),
    };
  }
}

function toRef(l: { id: number; productId: number; batchId: number; qty: Prisma.Decimal; freeQty: Prisma.Decimal; rate: Prisma.Decimal; discPct: Prisma.Decimal }): RefLine {
  return { id: l.id, productId: l.productId, batchId: l.batchId, qty: Number(l.qty), freeQty: Number(l.freeQty), rate: Number(l.rate), discPct: Number(l.discPct) };
}
