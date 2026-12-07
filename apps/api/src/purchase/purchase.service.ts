import { PeriodService } from '../common/period.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SettingsService } from '../settings/settings.service';
import { StockService } from '../stock/stock.service';
import { SessionUser } from '../auth/auth.types';
import { calculatePurchase, isInterState, r2 } from './purchase-calc';
import { OutstandingService } from '../accounts/outstanding.service';
import { PostingService } from '../accounts/posting.service';

const MENU = 'inventory.purchase';
const D = (n: number | string) => new Prisma.Decimal(String(n));

export interface PurchaseLineInput {
  productId: number;
  batchNo: string;
  expiryDate?: string | null;
  mfgDate?: string | null;
  qty: number | string;
  freeQty?: number | string;
  rate: number | string;
  mrp?: number | string;
  saleRate?: number | string;
  discPct?: number | string;
  /** The purchase order line this receipt delivers. */
  poLineId?: number | null;
}

export interface PurchaseInput {
  docDate: string;
  supplierId: number;
  supplierInvoiceNo: string;
  supplierInvoiceDate: string;
  invoiceAmount: number | string;
  billType?: string;
  cashDiscPct?: number | string;
  freightAmount?: number | string;
  otherCharges?: number | string;
  remarks?: string;
  /** Godown the goods are received into (empty = main godown). */
  godownId?: number | null;
  lines: PurchaseLineInput[];
}

const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');

@Injectable()
export class PurchaseService {
  constructor(
    private readonly period: PeriodService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
    private readonly stock: StockService,
    private readonly seq: DocSequenceService,
    private readonly audit: AuditService,
    private readonly outstanding: OutstandingService,
    private readonly posting: PostingService,
  ) {}

  // ───────────── reads ─────────────

  async list(user: SessionUser, q?: string, from?: string, to?: string) {
    await this.permissions.require(user, MENU, 'view');
    const where: Prisma.PurchaseWhereInput = { companyId: user.companyId, fyId: user.fyId };
    const f = day(from);
    const t = day(to);
    if (f || t) where.docDate = { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) };
    if (q?.trim()) {
      const s = q.trim();
      where.OR = [
        { docNo: { contains: s, mode: 'insensitive' } },
        { supplierInvoiceNo: { contains: s, mode: 'insensitive' } },
        { supplier: { name: { contains: s, mode: 'insensitive' } } },
      ];
    }
    const rows = await this.prisma.purchase.findMany({
      where,
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
      include: { supplier: { select: { id: true, name: true } }, _count: { select: { lines: true } } },
    });
    return rows;
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const row = await this.prisma.purchase.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        supplier: { select: { id: true, code: true, name: true, stateCode: true, gstin: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: { product: { select: { id: true, code: true, name: true, hsnCode: true } }, poLine: { select: { id: true, order: { select: { id: true, docNo: true } } } } },
        },
      },
    });
    if (!row) throw new NotFoundException('Purchase not found');
    return row;
  }

  /** Products that can be purchased, with what the entry grid needs. */
  async products(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.product.findMany({
      where: { companyId: user.companyId, isActive: true, allowPurchase: true },
      orderBy: { name: 'asc' },
      select: {
        id: true, code: true, name: true, hsnCode: true, uom: true, mrp: true, saleRate: true, costRate: true, shelfLifeDays: true,
        taxCode: { select: { id: true, name: true, igst: true, cess: true } },
      },
    });
  }

  async suppliers(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.party.findMany({
      where: { companyId: user.companyId, type: 'SUPPLIER', isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, city: true, stateCode: true, gstin: true, billType: true, creditDays: true },
    });
  }

  /** The most recent saved purchase of a product, for the "this vs last purchase" check. */
  async lastPurchase(user: SessionUser, productId: number, excludePurchaseId?: number) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.purchaseLine.findFirst({
      where: {
        productId,
        purchase: { companyId: user.companyId, status: 'SAVED', ...(excludePurchaseId ? { id: { not: excludePurchaseId } } : {}) },
      },
      orderBy: [{ purchase: { docDate: 'desc' } }, { id: 'desc' }],
      select: {
        qty: true, freeQty: true, rate: true, discPct: true, mrp: true, saleRate: true, costRate: true, batchNo: true,
        purchase: { select: { docNo: true, docDate: true, supplier: { select: { name: true } } } },
      },
    });
  }

  // ───────────── writes ─────────────

  async create(user: SessionUser, input: PurchaseInput) {
    await this.permissions.require(user, MENU, 'add');
    const plan = await this.prepare(user, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'PURCHASE');
      const header = await tx.purchase.create({ data: { ...plan.header, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId } });
      await this.writeLines(tx, user, header.id, plan);
      return header;
    });
    await this.audit.log(user, 'Purchase', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, net: saved.netAmount });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: PurchaseInput) {
    await this.permissions.require(user, MENU, 'edit');
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    if (before.status === 'CANCELLED') throw new BadRequestException('A cancelled purchase cannot be changed.');
    const plan = await this.prepare(user, input, id);
    await this.assertPaymentsAllow(id, before.docNo, Number(plan.header.netAmount), plan.header.billType);
    await this.prisma.$transaction(async (tx) => {
      const oldBatchIds = before.lines.map((l) => l.batchId);
      await this.stock.removeForSource(tx, 'PURCHASE', id);
      await tx.purchaseLine.deleteMany({ where: { purchaseId: id } });
      await tx.purchase.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId } });
      await this.writeLines(tx, user, id, plan, oldBatchIds);
    });
    await this.audit.log(user, 'Purchase', String(id), 'UPDATE', { net: before.netAmount, lines: before.lines.length }, { net: plan.header.netAmount, lines: plan.lines.length });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    if (before.status === 'CANCELLED') throw new BadRequestException('This purchase is already cancelled.');
    await this.assertYearOpen(user);
    await this.assertPaymentsAllow(id, before.docNo, null);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'PURCHASE', id);
      await this.assertNoNegativeStock(tx, user, before.lines.map((l) => l.batchId));
      await tx.purchase.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
      await this.posting.post(tx, 'PURCHASE', id); // removes its accounting entries
    });
    await this.audit.log(user, 'Purchase', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  // ───────────── internals ─────────────

  /** Payments already adjusted against this bill block cancelling it or cutting it below what was paid. */
  private async assertPaymentsAllow(id: number, docNo: string, newNet: number | null, newBillType?: string) {
    const paid = await this.outstanding.paidAgainst(this.prisma, 'PURCHASE', id);
    const ret = await this.prisma.returnDoc.findFirst({ where: { kind: 'PURCHASE', refBillId: id, status: 'SAVED' } });
    if (ret) throw new BadRequestException(`Purchase ${docNo} has purchase return ${ret.docNo} against it. Cancel that return first.`);
    if (paid.amount <= 0) return;
    const by = paid.vouchers.join(', ');
    if (newNet === null) throw new BadRequestException(`Purchase ${docNo} has ${paid.amount.toFixed(2)} paid against it (${by}). Re-adjust that payment, or release it in Accounts → Adjust advances, first.`);
    if (newBillType === 'CASH') throw new BadRequestException(`Purchase ${docNo} has payments adjusted against it (${by}); it cannot become a cash bill.`);
    if (newNet < paid.amount - 0.004) throw new BadRequestException(`Purchase ${docNo}: new total ${newNet.toFixed(2)} is less than the ${paid.amount.toFixed(2)} already paid (${by}).`);
  }

  private async assertYearOpen(user: SessionUser) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    return year;
  }

  /** Validates the input against masters and settings and works out every amount. Throws one message per problem. */
  private async prepare(user: SessionUser, input: PurchaseInput, existingId: number | null) {
    const errors: string[] = [];
    const year = await this.assertYearOpen(user);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const [mustExpiry, mustMrp, matchInvoice] = await Promise.all([
      this.settings.bool(user, 'purchase.mustExpiry', true),
      this.settings.bool(user, 'purchase.mustMrp', true),
      this.settings.bool(user, 'purchase.matchInvoiceAmount', true),
    ]);

    const docDate = day(input?.docDate);

    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    if (!docDate) errors.push('Purchase date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Purchase date must be inside financial year ${year.name}.`);
    const invDate = day(input?.supplierInvoiceDate);
    if (!invDate) errors.push('Supplier invoice date is required.');
    else if (docDate && invDate > docDate) errors.push('Supplier invoice date cannot be after the purchase date.');
    const invoiceNo = String(input?.supplierInvoiceNo ?? '').trim().toUpperCase();
    if (!invoiceNo) errors.push('Supplier invoice number is required.');

    const supplier = input?.supplierId
      ? await this.prisma.party.findFirst({ where: { id: Number(input.supplierId), companyId: user.companyId, type: 'SUPPLIER' } })
      : null;
    if (!supplier) errors.push('Select a supplier.');
    else if (!supplier.isActive) errors.push(`Supplier ${supplier.name} is inactive.`);

    if (supplier && invoiceNo) {
      const dup = await this.prisma.purchase.findFirst({
        where: { companyId: user.companyId, supplierId: supplier.id, supplierInvoiceNo: invoiceNo, status: 'SAVED', ...(existingId ? { id: { not: existingId } } : {}) },
      });
      if (dup) errors.push(`Invoice ${invoiceNo} from ${supplier.name} is already entered as ${dup.docNo}.`);
    }

    const rawLines = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!rawLines.length) errors.push('Add at least one item.');
    const products = await this.prisma.product.findMany({
      where: { companyId: user.companyId, id: { in: rawLines.map((l) => Number(l.productId)) } },
      include: { taxCode: true },
    });

    const lines = rawLines.map((l, i) => {
      const n = i + 1;
      const p = products.find((x) => x.id === Number(l.productId));
      const qty = num(l.qty);
      const freeQty = num(l.freeQty);
      const rate = num(l.rate);
      const mrp = num(l.mrp);
      const saleRate = num(l.saleRate);
      const discPct = num(l.discPct);
      const batchNo = String(l.batchNo ?? '').trim().toUpperCase();
      const expiry = day(l.expiryDate);
      const mfg = day(l.mfgDate);
      const label = `Line ${n}${p ? ` (${p.name})` : ''}`;
      if (!p) errors.push(`${label}: product not found.`);
      else {
        if (!p.isActive) errors.push(`${label}: product is inactive.`);
        if (!p.allowPurchase) errors.push(`${label}: product is not allowed for purchase.`);
        if (!p.taxCode) errors.push(`${label}: product has no GST rate. Set it in the product master.`);
      }
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      if (freeQty < 0 || rate < 0 || mrp < 0 || saleRate < 0) errors.push(`${label}: amounts cannot be negative.`);
      if (!(discPct >= 0 && discPct <= 100)) errors.push(`${label}: discount % must be between 0 and 100.`);
      if (!batchNo) errors.push(`${label}: batch number is required.`);
      if (expiry === undefined || mfg === undefined) errors.push(`${label}: a date is not valid.`);
      if (mustExpiry && !expiry) errors.push(`${label}: expiry date is required.`);
      if (expiry && docDate && expiry <= docDate) errors.push(`${label}: batch has already expired (${fmt(expiry)}).`);
      if (mfg && docDate && mfg > docDate) errors.push(`${label}: manufacturing date is in the future.`);
      if (mustMrp && !(mrp > 0)) errors.push(`${label}: MRP is required.`);
      if (mrp > 0 && saleRate > mrp) errors.push(`${label}: sale rate ${saleRate} is above MRP ${mrp}.`);
      return {
        lineNo: n,
        product: p,
        qty, freeQty, rate, mrp, saleRate, discPct, batchNo,
        expiryDate: expiry ?? null,
        mfgDate: mfg ?? null,
        gstPct: p?.taxCode ? Number(p.taxCode.igst) : 0,
        cessPct: p?.taxCode ? Number(p.taxCode.cess) : 0,
        poLineId: l.poLineId ? Number(l.poLineId) : null,
      };
    });

    // Lines received against a purchase order: same supplier and product, order still open, not more than pending.
    const poLineIds = [...new Set(lines.map((l) => l.poLineId).filter((x): x is number => !!x))];
    if (poLineIds.length) {
      const [pols, others, mine] = await Promise.all([
        this.prisma.purchaseOrderLine.findMany({ where: { id: { in: poLineIds } }, include: { order: true } }),
        this.prisma.purchaseLine.groupBy({
          by: ['poLineId'],
          where: { poLineId: { in: poLineIds }, purchase: { status: 'SAVED', ...(existingId ? { id: { not: existingId } } : {}) } },
          _sum: { qty: true },
        }),
        existingId ? this.prisma.purchaseLine.findMany({ where: { purchaseId: existingId, poLineId: { in: poLineIds } }, select: { poLineId: true } }) : Promise.resolve([]),
      ]);
      for (const id of poLineIds) {
        const pol = pols.find((x) => x.id === id);
        const here = lines.filter((l) => l.poLineId === id);
        const label = here[0].product?.name ?? `line ${here[0].lineNo}`;
        if (!pol || pol.order.companyId !== user.companyId) { errors.push(`${label}: the purchase order line was not found.`); continue; }
        if (supplier && pol.order.supplierId !== supplier.id) errors.push(`${label}: purchase order ${pol.order.docNo} is for another supplier.`);
        const wasHere = mine.some((m) => m.poLineId === id);
        if (pol.order.status === 'CANCELLED' || (pol.order.status === 'CLOSED' && !wasHere)) errors.push(`${label}: purchase order ${pol.order.docNo} is ${pol.order.status.toLowerCase()}.`);
        if (here.some((l) => l.product && l.product.id !== pol.productId)) errors.push(`${label}: does not match the product ordered on ${pol.order.docNo}.`);
        const pending = Number(pol.qty) - Number(others.find((o) => o.poLineId === id)?._sum.qty ?? 0);
        const receiving = here.reduce((s, l) => s + l.qty, 0);
        if (receiving > pending + 0.0005) errors.push(`${label}: purchase order ${pol.order.docNo} has only ${Math.max(0, Math.round(pending * 1000) / 1000)} pending; this purchase has ${receiving}.`);
      }
    }

    if (errors.length) throw new BadRequestException(errors);

    const godown = await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    const interState = isInterState(company.stateCode, supplier!.stateCode);
    const calc = calculatePurchase({
      lines,
      cashDiscPct: num(input.cashDiscPct),
      isInterState: interState,
      freightAmount: num(input.freightAmount),
      otherCharges: num(input.otherCharges),
    });
    const invoiceAmount = r2(num(input.invoiceAmount));
    if (matchInvoice && Math.abs(invoiceAmount - calc.netAmount) >= 0.01) {
      throw new BadRequestException(
        `The bill total ${calc.netAmount.toFixed(2)} does not match the supplier invoice amount ${invoiceAmount.toFixed(2)} ` +
          `(difference ${(invoiceAmount - calc.netAmount).toFixed(2)}). Check quantities, rates and discounts.`,
      );
    }

    return {
      header: {
        docDate: docDate!,
        supplierId: supplier!.id,
        supplierInvoiceNo: invoiceNo,
        supplierInvoiceDate: invDate!,
        invoiceAmount: D(invoiceAmount),
        billType: input.billType === 'CASH' ? 'CASH' : 'CREDIT',
        isInterState: interState,
        cashDiscPct: D(num(input.cashDiscPct)),
        grossAmount: D(calc.grossAmount),
        itemDiscAmount: D(calc.itemDiscAmount),
        cashDiscAmount: D(calc.cashDiscAmount),
        taxableAmount: D(calc.taxableAmount),
        cgstAmount: D(calc.cgstAmount),
        sgstAmount: D(calc.sgstAmount),
        igstAmount: D(calc.igstAmount),
        cessAmount: D(calc.cessAmount),
        freightAmount: D(calc.freightAmount),
        otherCharges: D(calc.otherCharges),
        roundOff: D(calc.roundOff),
        netAmount: D(calc.netAmount),
        remarks: input.remarks?.trim() || null,
        godownId: godown.id,
      },
      lines: lines.map((l, i) => ({ ...l, calc: calc.lines[i] })),
    };
  }

  private async writeLines(
    tx: Prisma.TransactionClient,
    user: SessionUser,
    purchaseId: number,
    plan: Awaited<ReturnType<PurchaseService['prepare']>>,
    previousBatchIds: number[] = [],
  ) {
    const updateSaleRate = await this.settings.bool(user, 'purchase.updateSaleRate', false);
    const godownMove = await this.stock.movementGodownId(tx, user.companyId, plan.header.godownId);
    const touched = new Set<number>(previousBatchIds);
    for (const l of plan.lines) {
      const p = l.product!;
      // Same product + batch + MRP = same batch; otherwise a new batch.
      const batch = await tx.batch.upsert({
        where: { productId_batchNo_mrp: { productId: p.id, batchNo: l.batchNo, mrp: D(l.mrp) } },
        create: {
          productId: p.id, batchNo: l.batchNo, mrp: D(l.mrp), expiryDate: l.expiryDate, mfgDate: l.mfgDate,
          saleRate: D(l.saleRate), purchaseRate: D(l.rate), costRate: D(l.calc.costRate),
        },
        update: { expiryDate: l.expiryDate, mfgDate: l.mfgDate, saleRate: D(l.saleRate), purchaseRate: D(l.rate), costRate: D(l.calc.costRate) },
      });
      touched.add(batch.id);
      const c = l.calc;
      const line = await tx.purchaseLine.create({
        data: {
          purchaseId, lineNo: l.lineNo, productId: p.id, batchId: batch.id, batchNo: l.batchNo,
          expiryDate: l.expiryDate, mfgDate: l.mfgDate,
          qty: D(l.qty), freeQty: D(l.freeQty), rate: D(l.rate), mrp: D(l.mrp), saleRate: D(l.saleRate), discPct: D(l.discPct),
          grossAmount: D(c.grossAmount), discAmount: D(c.discAmount), cashDiscAmount: D(c.cashDiscAmount), taxableAmount: D(c.taxableAmount),
          taxCodeId: p.taxCode!.id, gstPct: D(l.gstPct), cgstAmount: D(c.cgstAmount), sgstAmount: D(c.sgstAmount), igstAmount: D(c.igstAmount),
          cessPct: D(l.cessPct), cessAmount: D(c.cessAmount), lineTotal: D(c.lineTotal), costRate: D(c.costRate), poLineId: l.poLineId,
        },
      });
      await tx.stockMovement.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, date: plan.header.docDate, productId: p.id, batchId: batch.id,
          qtyIn: D(l.qty), freeIn: D(l.freeQty), value: D(r2(c.costRate * (l.qty + l.freeQty))),
          sourceType: 'PURCHASE', sourceId: purchaseId, sourceLine: line.id, godownId: godownMove,
        },
      });
      await tx.product.update({
        where: { id: p.id },
        data: { costRate: D(c.costRate), ...(updateSaleRate ? { saleRate: D(l.saleRate), mrp: D(l.mrp) } : {}) },
      });
    }
    await this.assertNoNegativeStock(tx, user, [...touched]);
    // Accounting entries (Dr purchases, input GST, freight / Cr supplier or cash) in the same transaction.
    await this.posting.post(tx, 'PURCHASE', purchaseId);
  }

  /** After an edit or cancel, no batch may end up below zero (its stock was already sold). */
  private async assertNoNegativeStock(tx: Prisma.TransactionClient, user: SessionUser, batchIds: number[]) {
    const rows = await this.stock.batchQtyByGodown(tx, user.companyId, batchIds);
    const negative = rows.filter((r) => r.qty < -0.0005).map((r) => [r.batchId, r.qty] as const);
    if (negative.length) {
      const batches = await tx.batch.findMany({ where: { id: { in: negative.map(([id]) => id) } }, include: { product: true } });
      throw new ConflictException(
        `Stock already used: ${batches.map((b) => `${b.product.name} batch ${b.batchNo}`).join(', ')}. ` +
          'Reduce or return those sales first.',
      );
    }
  }
}
