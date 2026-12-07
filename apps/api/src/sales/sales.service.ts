import { ApprovalService } from '../approvals/approval.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { assertNotOnTrip } from '../dispatch/dispatch.service';
import { PeriodService } from '../common/period.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SettingsService } from '../settings/settings.service';
import { SALEABLE, StockService } from '../stock/stock.service';
import { SessionUser } from '../auth/auth.types';
import { calculateBill, isInterState, r2 } from '../purchase/purchase-calc';
import { OutstandingService } from '../accounts/outstanding.service';
import { PostingService } from '../accounts/posting.service';
import { bestScheme, normalRate, PricingRules, SchemeSlab } from './pricing-calc';

const MENU = 'inventory.sale';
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
const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

export interface SaleLineInput {
  productId: number;
  batchId: number;
  qty: number | string;
  freeQty?: number | string;
  rate: number | string;
  discPct?: number | string;
  /** The sales order line this bill line delivers. */
  orderLineId?: number | null;
  /** The delivery challan line this bill line invoices (no stock moves: it left with the challan). */
  dcLineId?: number | null;
}

export interface SaleInput {
  docDate: string;
  customerId: number;
  billType?: string;
  repId?: number | null;
  cashDiscPct?: number | string;
  freightAmount?: number | string;
  otherCharges?: number | string;
  remarks?: string;
  /** Godown the goods are sold from (empty = main godown). */
  godownId?: number | null;
  /** The user saw the credit-limit warning and chose to continue. */
  acceptCreditWarning?: boolean;
  /** Owner approval for what the rules send to the owner (credit limit, discount above the allowed %). */
  approvalId?: number | null;
  lines: SaleLineInput[];
}

@Injectable()
export class SalesService {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly loyalty: LoyaltyService,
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

  async list(user: SessionUser, q?: string, from?: string, to?: string, customerId?: number) {
    await this.permissions.require(user, MENU, 'view');
    const where: Prisma.SaleWhereInput = { companyId: user.companyId, fyId: user.fyId };
    const f = day(from);
    const t = day(to);
    if (f || t) where.docDate = { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) };
    if (customerId) where.customerId = customerId;
    if (q?.trim()) {
      const s = q.trim();
      where.OR = [{ docNo: { contains: s, mode: 'insensitive' } }, { customerName: { contains: s, mode: 'insensitive' } }];
    }
    return this.prisma.sale.findMany({
      where,
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
      select: {
        id: true, docNo: true, docDate: true, customerName: true, billType: true, netAmount: true, costAmount: true, taxableAmount: true,
        status: true, _count: { select: { lines: true } },
      },
    });
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const row = await this.prisma.sale.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        customer: { select: { id: true, code: true, name: true, stateCode: true, gstin: true, mobile: true, address1: true, address2: true, city: true, pincode: true, pan: true, dlNo1: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: {
            product: { select: { id: true, code: true, name: true, uom: true } },
            scheme: { select: { id: true, code: true, name: true, type: true, buyQty: true, freeQty: true, minQty: true, discPct: true } },
            orderLine: { select: { id: true, order: { select: { id: true, docNo: true } } } },
            dcLine: { select: { id: true, challan: { select: { id: true, docNo: true } } } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Invoice not found');
    // Letterhead for printing (anyone who may see the invoice may see these).
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: user.companyId },
      select: { name: true, address1: true, address2: true, city: true, pincode: true, stateCode: true, gstin: true, gstRegType: true, phone: true, email: true, fssai: true },
    });
    return { ...row, company };
  }

  /** Sellable products with total stock, for the billing grid. */
  async products(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const [products, stock] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId: user.companyId, isActive: true, allowSale: true },
        orderBy: { name: 'asc' },
        select: {
          id: true, code: true, name: true, hsnCode: true, uom: true, mrp: true, saleRate: true, costRate: true, shelfLifeDays: true,
          allowDiscount: true, maxDiscountPct: true, minMarginPct: true, sellMultiples: true, categoryId: true, manufacturerId: true,
          taxCode: { select: { id: true, name: true, igst: true, cess: true } },
        },
      }),
      this.prisma.stockMovement.groupBy({
        by: ['productId'],
        where: { AND: [{ companyId: user.companyId }, SALEABLE] },
        _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
      }),
    ]);
    const qty = new Map(stock.map((s) => [s.productId, Number(s._sum.qtyIn ?? 0) + Number(s._sum.freeIn ?? 0) - Number(s._sum.qtyOut ?? 0) - Number(s._sum.freeOut ?? 0)]));
    return products.map((p) => ({ ...p, stock: qty.get(p.id) ?? 0 }));
  }

  async customers(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.party.findMany({
      where: { companyId: user.companyId, type: 'CUSTOMER', isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, city: true, mobile: true, stateCode: true, gstin: true, billType: true, creditLimit: true, creditDays: true, repId: true, cashDiscPct: true, allowBilling: true },
    });
  }

  /** Batches with stock (earliest expiry first) for the batch pop-up. */
  async batches(user: SessionUser, productId: number, godownId?: number) {
    await this.permissions.require(user, MENU, 'view');
    return this.stock.productBatches(user.companyId, productId, true, godownId);
  }

  /** Customer's balance and overdue bills, shown as soon as the customer is picked. */
  async customerInfo(user: SessionUser, customerId: number, excludeSaleId?: number) {
    await this.permissions.require(user, MENU, 'view');
    const c = await this.prisma.party.findFirst({ where: { id: customerId, companyId: user.companyId, type: 'CUSTOMER' } });
    if (!c) throw new NotFoundException('Customer not found');
    return this.creditPosition(user, c, todayUtc(), excludeSaleId);
  }

  /** Special rates and schemes that apply to this customer on this date (the bill applies them line by line). */
  async pricing(user: SessionUser, customerId: number, date?: string) {
    await this.permissions.require(user, MENU, 'view');
    const c = await this.prisma.party.findFirst({ where: { id: customerId, companyId: user.companyId, type: 'CUSTOMER' } });
    if (!c) throw new NotFoundException('Customer not found');
    return this.pricingRules(user.companyId, c, day(date) || todayUtc());
  }

  /** Also used by the customer portal (module 34) to price its catalogue and orders. */
  async pricingRules(companyId: number, c: { id: number; areaId: number | null; priceLevelId?: number | null }, on: Date): Promise<PricingRules> {
    const [special, schemes, level] = await Promise.all([
      this.prisma.customerRate.findMany({
        where: {
          companyId, customerId: c.id, isActive: true,
          AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: on } }] }, { OR: [{ validTo: null }, { validTo: { gte: on } }] }],
        },
        select: { productId: true, rate: true, discPct: true, remarks: true },
      }),
      this.prisma.scheme.findMany({
        where: {
          companyId, isActive: true, validFrom: { lte: on }, validTo: { gte: on },
          OR: [{ customerId: c.id }, ...(c.areaId ? [{ areaId: c.areaId }] : []), { customerId: null, areaId: null }],
        },
        select: { id: true, code: true, name: true, type: true, buyQty: true, freeQty: true, minQty: true, discPct: true, slabs: true, productId: true, categoryId: true, manufacturerId: true, validTo: true },
      }),
      c.priceLevelId
        ? this.prisma.priceLevel.findFirst({ where: { id: c.priceLevelId, companyId, isActive: true }, include: { rates: { select: { productId: true, rate: true } } } })
        : Promise.resolve(null),
    ]);
    return {
      special: special.map((s) => ({ productId: s.productId, rate: Number(s.rate), discPct: Number(s.discPct), remarks: s.remarks })),
      schemes: schemes.map((s) => ({
        ...s, buyQty: Number(s.buyQty), freeQty: Number(s.freeQty), minQty: Number(s.minQty), discPct: Number(s.discPct),
        slabs: Array.isArray(s.slabs) ? (s.slabs as unknown as SchemeSlab[]) : null,
      })),
      level: level ? { id: level.id, code: level.code, name: level.name, discPct: Number(level.discPct), rates: level.rates.map((r) => ({ productId: r.productId, rate: Number(r.rate) })) } : null,
    };
  }

  /** Last rate this customer paid for a product (Shift+R in billing). */
  async lastRate(user: SessionUser, productId: number, customerId?: number) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.saleLine.findMany({
      where: { productId, sale: { companyId: user.companyId, status: 'SAVED', ...(customerId ? { customerId } : {}) } },
      orderBy: [{ sale: { docDate: 'desc' } }, { id: 'desc' }],
      take: 5,
      select: { qty: true, freeQty: true, rate: true, discPct: true, batchNo: true, sale: { select: { docNo: true, docDate: true, customerName: true } } },
    });
  }

  // ───────────── writes ─────────────

  async create(user: SessionUser, input: SaleInput) {
    await this.permissions.require(user, MENU, 'add');
    const plan = await this.prepare(user, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'SALE');
      const header = await tx.sale.create({ data: { ...plan.header, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId } });
      await this.writeLines(tx, user, header.id, plan);
      if (plan.approvalId) await this.approvals.markUsed(tx, plan.approvalId, docNo);
      return header;
    });
    await this.loyalty.syncSale(saved.id);
    await this.audit.log(user, 'Sale', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, net: saved.netAmount });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: SaleInput) {
    await this.permissions.require(user, MENU, 'edit');
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    if (before.status === 'CANCELLED') throw new BadRequestException('A cancelled invoice cannot be changed.');
    if (before.irnStatus === 'GENERATED') throw new BadRequestException(`Invoice ${before.docNo} has an e-invoice IRN and cannot be changed. Cancel the IRN (within 24 hours) and the bill, and make a new one — or issue a credit/debit note.`);
    const [allowModify, modifyOld, modifyPrinted] = await Promise.all([
      this.settings.bool(user, 'sales.allowModify', true),
      this.settings.bool(user, 'sales.modifyPreviousDated', false),
      this.settings.bool(user, 'sales.modifyPrinted', false),
    ]);
    if (!allowModify) throw new BadRequestException('Changing saved invoices is switched off in Settings (Sales → Billing).');
    if (!modifyOld && before.docDate < todayUtc()) throw new BadRequestException(`Invoice ${before.docNo} is from an earlier date and can no longer be changed. Cancel it and bill again, or allow it in Settings.`);
    if (!modifyPrinted && before.printCount > 0) throw new BadRequestException(`Invoice ${before.docNo} has already been printed and can no longer be changed. Allow it in Settings if needed.`);
    const plan = await this.prepare(user, input, id);
    await this.assertPaymentsAllow(id, before.docNo, Number(plan.header.netAmount), plan.header.billType);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'SALE', id);
      await tx.saleLine.deleteMany({ where: { saleId: id } });
      await tx.sale.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId } });
      await this.writeLines(tx, user, id, plan);
      if (plan.approvalId) await this.approvals.markUsed(tx, plan.approvalId, before.docNo);
    });
    await this.loyalty.syncSale(id);
    await this.audit.log(user, 'Sale', String(id), 'UPDATE', { net: before.netAmount, lines: before.lines.length }, { net: plan.header.netAmount, lines: plan.lines.length });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const before = await this.get(user, id);
    await this.period.assertOpen(before.fyId, before.docDate);
    if (before.status === 'CANCELLED') throw new BadRequestException('This invoice is already cancelled.');
    await this.assertYearOpen(user);
    await this.assertPaymentsAllow(id, before.docNo, null);
    await assertNotOnTrip(this.prisma, 'SALE', id, before.docNo);
    if (before.irnStatus === 'GENERATED') throw new BadRequestException(`Invoice ${before.docNo} has e-invoice IRN ${before.irn}. Cancel the IRN on the portal and record it (E-invoice) before cancelling the bill.`);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'SALE', id); // stock comes back
      await tx.sale.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
      await this.posting.post(tx, 'SALE', id); // removes its accounting entries
    });
    await this.loyalty.syncSale(id);
    await this.audit.log(user, 'Sale', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  async markPrinted(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'print');
    await this.get(user, id);
    return this.prisma.sale.update({ where: { id }, data: { printCount: { increment: 1 } }, select: { printCount: true } });
  }

  // ───────────── internals ─────────────

  private async assertYearOpen(user: SessionUser) {
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    return year;
  }

  /** Customer balance from bill-wise outstanding: opening + credit bills − receipts (the bill being edited left out). */
  private async creditPosition(user: SessionUser, c: { id: number }, asOf: Date, excludeSaleId?: number | null) {
    const o = (await this.outstanding.forParties(this.prisma, user.companyId, 'CUSTOMER', asOf, {
      partyIds: [c.id],
      excludeBill: excludeSaleId ? { type: 'SALE', id: excludeSaleId } : undefined,
    })).get(c.id)!;
    const firstOverdue = o.bills.find((b) => b.daysOverdue > 0);
    return {
      customerId: c.id,
      outstanding: o.balance,
      creditLimit: o.creditLimit,
      creditDays: o.creditDays,
      maxDueBills: o.maxDueBills,
      unpaidBills: o.bills.length,
      overdueBills: o.overdueBills,
      overdueAmount: o.overdueAmount,
      onAccount: o.onAccount,
      oldestOverdue: firstOverdue ? { docNo: firstOverdue.billNo, dueDate: firstOverdue.dueDate, days: firstOverdue.daysOverdue } : null,
    };
  }

  /** Receipts already adjusted against this bill block cancelling it or cutting it below what was paid. */
  private async assertPaymentsAllow(id: number, docNo: string, newNet: number | null, newBillType?: string) {
    const paid = await this.outstanding.paidAgainst(this.prisma, 'SALE', id);
    const ret = await this.prisma.returnDoc.findFirst({ where: { kind: 'SALES', refBillId: id, status: 'SAVED' } });
    if (ret) throw new BadRequestException(`Invoice ${docNo} has sales return ${ret.docNo} against it. Cancel that return first.`);
    if (paid.amount <= 0) return;
    const by = paid.vouchers.join(', ');
    if (newNet === null) throw new BadRequestException(`Invoice ${docNo} has ${paid.amount.toFixed(2)} received against it (${by}). Re-adjust that receipt, or release it in Accounts → Adjust advances, first.`);
    if (newBillType === 'CASH') throw new BadRequestException(`Invoice ${docNo} has receipts adjusted against it (${by}); it cannot become a cash bill.`);
    if (newNet < paid.amount - 0.004) throw new BadRequestException(`Invoice ${docNo}: new total ${newNet.toFixed(2)} is less than the ${paid.amount.toFixed(2)} already received (${by}).`);
  }

  private async prepare(user: SessionUser, input: SaleInput, existingId: number | null) {
    const errors: string[] = [];
    const year = await this.assertYearOpen(user);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    // What the owner may allow instead of a refusal (module 35)
    const asks: string[] = [];
    const discountApproval = await this.settings.bool(user, 'approvals.discount', false);
    const [dateChangeable, allowNegative, blockDaysRaw, roundToRaw, creditAction] = await Promise.all([
      this.settings.bool(user, 'sales.dateChangeable', true),
      this.settings.bool(user, 'sales.allowNegativeStock', false),
      this.settings.get(user, 'sales.blockNearExpiryDays'),
      this.settings.get(user, 'sales.roundOff'),
      this.settings.get(user, 'sales.creditLimitAction'),
    ]);
    const blockDays = num(blockDaysRaw);

    const docDate = day(input?.docDate);

    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    if (!docDate) errors.push('Bill date is required.');
    else {
      if (docDate < year.startDate || docDate > year.endDate) errors.push(`Bill date must be inside financial year ${year.name}.`);
      if (!dateChangeable && !existingId && docDate.getTime() !== todayUtc().getTime()) errors.push('Bills can only be dated today (Settings → Sales → Billing).');
    }

    const customer = input?.customerId
      ? await this.prisma.party.findFirst({ where: { id: Number(input.customerId), companyId: user.companyId, type: 'CUSTOMER' } })
      : null;
    if (!customer) errors.push('Select a customer.');
    else {
      if (!customer.isActive) errors.push(`Customer ${customer.name} is inactive.`);
      if (!customer.allowBilling) errors.push(`Billing is stopped for ${customer.name} (customer master → Credit & sales).`);
    }
    const billType = input?.billType === 'CASH' ? 'CASH' : 'CREDIT';

    const rawLines = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!rawLines.length) errors.push('Add at least one item.');
    const [products, batches] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: rawLines.map((l) => Number(l.productId)) } }, include: { taxCode: true } }),
      this.prisma.batch.findMany({ where: { id: { in: rawLines.map((l) => Number(l.batchId)).filter(Boolean) } } }),
    ]);

    // Godown sold from: must be saleable (expired / damaged goods are never billed).
    const godown = await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    if (!godown.isSaleable) errors.push(`Goods cannot be billed from ${godown.name}: it holds expired / damaged stock.`);
    // Stock available per batch in that godown: current stock, plus what this invoice already took (when editing).
    const available = await this.stock.batchQty(this.prisma, user.companyId, batches.map((b) => b.id), godown.id);
    if (existingId) {
      const own = await this.prisma.stockMovement.findMany({ where: { sourceType: 'SALE', sourceId: existingId } });
      for (const m of own) available.set(m.batchId, (available.get(m.batchId) ?? 0) + Number(m.qtyOut) + Number(m.freeOut));
    }
    const need = new Map<number, number>();
    const cashPct = num(input?.cashDiscPct);
    // Special rates and schemes valid for this customer on the bill date.
    const rules: PricingRules = customer && docDate ? await this.pricingRules(user.companyId, customer, docDate) : { special: [], schemes: [], level: null };

    const lines = rawLines.map((l, i) => {
      const n = i + 1;
      const p = products.find((x) => x.id === Number(l.productId));
      const b = batches.find((x) => x.id === Number(l.batchId));
      const qty = num(l.qty);
      const freeQty = num(l.freeQty);
      const rate = num(l.rate);
      const discPct = num(l.discPct);
      const label = `Line ${n}${p ? ` (${p.name})` : ''}`;
      // Pricing agreed in advance: the customer's special rate/discount and the best scheme for this quantity.
      const special = p ? rules.special.find((s) => s.productId === p.id) : undefined;
      const best = p ? bestScheme(rules.schemes, p, qty, rate) : null;
      const agreedDisc = Math.max(special?.discPct ?? 0, best?.discPct ?? 0);
      // Where the rate came from: the customer's special rate, their price level, or the standard rate.
      const expected = p ? normalRate(rules, p.id, Number(b?.saleRate) || Number(p.saleRate)) : null;
      const rateSource = expected && expected.source !== 'STANDARD' && Math.abs(rate - expected.rate) < 0.005 ? expected.source : 'STANDARD';
      // Within agreed pricing the product's own discount and margin limits do not apply.
      const agreed = (!!special || !!best || rateSource === 'PRICE_LEVEL') && discPct <= agreedDisc + 1e-9 && (!(special && special.rate > 0) || rate >= special.rate - 0.005);
      if (!p) errors.push(`${label}: product not found.`);
      else {
        if (!p.isActive || !p.allowSale) errors.push(`${label}: product is not allowed for sale.`);
        if (!p.taxCode) errors.push(`${label}: product has no GST rate. Set it in the product master.`);
        if (!p.allowDiscount && discPct > agreedDisc + 1e-9) (discountApproval ? asks : errors).push(`${label}: discount is not allowed on this product${agreedDisc ? ` beyond the agreed ${agreedDisc}%` : ''}.`);
        else if (Number(p.maxDiscountPct) > 0 && discPct > Math.max(Number(p.maxDiscountPct), agreedDisc) + 1e-9) {
          (discountApproval ? asks : errors).push(`${label}: discount ${discPct}% is above the allowed ${Math.max(Number(p.maxDiscountPct), agreedDisc)}%.`);
        }
        if (p.sellMultiples > 0 && qty % p.sellMultiples !== 0) errors.push(`${label}: sold only in multiples of ${p.sellMultiples}.`);
      }
      if (!b || (p && b.productId !== p.id)) errors.push(`${label}: choose a batch.`);
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      if (freeQty < 0 || rate < 0) errors.push(`${label}: amounts cannot be negative.`);
      if (!(rate > 0)) errors.push(`${label}: rate is required.`);
      if (!(discPct >= 0 && discPct <= 100)) errors.push(`${label}: discount % must be between 0 and 100.`);
      // Goods already delivered on a challan were checked for expiry when they left the godown.
      if (b && docDate && b.expiryDate && !l.dcLineId) {
        if (b.expiryDate <= docDate) errors.push(`${label}: batch ${b.batchNo} expired on ${fmt(b.expiryDate)}.`);
        else if (blockDays > 0 && b.expiryDate <= addDays(docDate, blockDays)) errors.push(`${label}: batch ${b.batchNo} expires on ${fmt(b.expiryDate)}, within ${blockDays} days, so it cannot be sold.`);
      }
      const gstPct = p?.taxCode ? Number(p.taxCode.igst) : 0;
      const cessPct = p?.taxCode ? Number(p.taxCode.cess) : 0;
      if (b && Number(b.mrp) > 0 && rate * (1 + (gstPct + cessPct) / 100) > Number(b.mrp) + 0.01) {
        errors.push(`${label}: price with GST (${(rate * (1 + (gstPct + cessPct) / 100)).toFixed(2)}) is above MRP ${Number(b.mrp).toFixed(2)}.`);
      }
      const costRate = b ? Number(b.costRate) : 0;
      if (p && Number(p.minMarginPct) > 0 && costRate > 0 && !agreed) {
        const netRate = rate * (1 - discPct / 100) * (1 - cashPct / 100);
        const margin = netRate > 0 ? ((netRate - costRate) / netRate) * 100 : -100;
        if (margin < Number(p.minMarginPct)) errors.push(`${label}: margin ${margin.toFixed(1)}% is below the minimum ${Number(p.minMarginPct)}%.`);
      }
      const dcLineId = l.dcLineId ? Number(l.dcLineId) : null;
      // Challan lines need no stock now: it left the godown with the challan.
      if (b && !dcLineId) need.set(b.id, (need.get(b.id) ?? 0) + qty + freeQty);
      // Record what the scheme gave (for claims to the manufacturer): free units and discount up to the scheme's.
      const schemeFreeQty = best ? Math.min(freeQty, best.free) : 0;
      const schemeDiscPct = best ? Math.min(discPct, best.discPct) : 0;
      const schemeId = best && (schemeFreeQty > 0 || schemeDiscPct > 0) ? best.scheme.id : null;
      const orderLineId = l.orderLineId ? Number(l.orderLineId) : null;
      return { lineNo: n, product: p, batch: b, qty, freeQty, rate, discPct, gstPct, cessPct, costRate, rateSource, schemeId, schemeFreeQty, schemeDiscPct, orderLineId, dcLineId };
    });

    // Lines delivering a sales order: same customer and product, order still open, not more than is pending.
    const orderLineIds = [...new Set(lines.filter((l) => !l.dcLineId).map((l) => l.orderLineId).filter((x): x is number => !!x))];
    if (orderLineIds.length) {
      const [ols, others, viaDc, mine] = await Promise.all([
        this.prisma.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, include: { order: true } }),
        this.prisma.saleLine.groupBy({
          by: ['orderLineId'],
          where: { orderLineId: { in: orderLineIds }, dcLineId: null, sale: { status: 'SAVED', ...(existingId ? { id: { not: existingId } } : {}) } },
          _sum: { qty: true },
        }),
        this.prisma.deliveryChallanLine.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: orderLineIds }, challan: { status: 'SAVED' } }, _sum: { qty: true } }),
        existingId ? this.prisma.saleLine.findMany({ where: { saleId: existingId, orderLineId: { in: orderLineIds } }, select: { orderLineId: true } }) : Promise.resolve([]),
      ]);
      for (const id of orderLineIds) {
        const ol = ols.find((x) => x.id === id);
        const here = lines.filter((l) => l.orderLineId === id && !l.dcLineId);
        const label = here[0].product?.name ?? `line ${here[0].lineNo}`;
        if (!ol || ol.order.companyId !== user.companyId) { errors.push(`${label}: the order line was not found.`); continue; }
        if (ol.order.kind !== 'ORDER') { errors.push(`${label}: ${ol.order.docNo} is a quotation; convert it into an order first.`); continue; }
        if (customer && ol.order.customerId !== customer.id) errors.push(`${label}: order ${ol.order.docNo} is for another customer.`);
        const wasHere = mine.some((m) => m.orderLineId === id);
        if (ol.order.status === 'CANCELLED' || (ol.order.status === 'CLOSED' && !wasHere)) errors.push(`${label}: order ${ol.order.docNo} is ${ol.order.status.toLowerCase()}.`);
        if (here.some((l) => l.product && l.product.id !== ol.productId)) errors.push(`${label}: does not match the product ordered on ${ol.order.docNo}.`);
        const pending = Number(ol.qty) - Number(others.find((o) => o.orderLineId === id)?._sum.qty ?? 0) - Number(viaDc.find((o) => o.orderLineId === id)?._sum.qty ?? 0);
        const billing = here.reduce((s, l) => s + l.qty, 0);
        if (billing > pending + 0.0005) errors.push(`${label}: order ${ol.order.docNo} has only ${Math.max(0, Math.round(pending * 1000) / 1000)} pending; this bill has ${billing}.`);
      }
    }

    // Lines invoicing a delivery challan: same customer, product and batch; not more than is still unbilled on it.
    const dcLineIds = [...new Set(lines.map((l) => l.dcLineId).filter((x): x is number => !!x))];
    if (dcLineIds.length) {
      const [dls, billed] = await Promise.all([
        this.prisma.deliveryChallanLine.findMany({ where: { id: { in: dcLineIds } }, include: { challan: true } }),
        this.prisma.saleLine.groupBy({ by: ['dcLineId'], where: { dcLineId: { in: dcLineIds }, sale: { status: 'SAVED', ...(existingId ? { id: { not: existingId } } : {}) } }, _sum: { qty: true, freeQty: true } }),
      ]);
      for (const id of dcLineIds) {
        const dl = dls.find((x) => x.id === id);
        const here = lines.filter((l) => l.dcLineId === id);
        const label = here[0].product?.name ?? `line ${here[0].lineNo}`;
        if (!dl || dl.challan.companyId !== user.companyId) { errors.push(`${label}: the challan line was not found.`); continue; }
        if (dl.challan.status !== 'SAVED') errors.push(`${label}: challan ${dl.challan.docNo} is cancelled.`);
        if (customer && dl.challan.customerId !== customer.id) errors.push(`${label}: challan ${dl.challan.docNo} is for another customer.`);
        if (here.some((l) => l.product?.id !== dl.productId || l.batch?.id !== dl.batchId)) errors.push(`${label}: must be the same product and batch as on challan ${dl.challan.docNo}.`);
        const b0 = billed.find((x) => x.dcLineId === id)?._sum;
        const leftQty = Number(dl.qty) - Number(b0?.qty ?? 0);
        const leftFree = Number(dl.freeQty) - Number(b0?.freeQty ?? 0);
        const q = here.reduce((s, l) => s + l.qty, 0);
        const fq = here.reduce((s, l) => s + l.freeQty, 0);
        if (q > leftQty + 0.0005 || fq > leftFree + 0.0005) errors.push(`${label}: challan ${dl.challan.docNo} has ${Math.max(0, leftQty)} (+${Math.max(0, leftFree)} free) left to bill; this bill has ${q} (+${fq} free).`);
        // Keep the challan's order link on the bill line, for tracing.
        for (const l of here) if (!l.orderLineId) l.orderLineId = dl.orderLineId;
      }
    }

    if (!allowNegative) {
      for (const [batchId, want] of need) {
        const have = available.get(batchId) ?? 0;
        if (want > have + 1e-9) {
          const b = batches.find((x) => x.id === batchId)!;
          const p = products.find((x) => x.id === b.productId);
          errors.push(`${p?.name ?? 'Item'} batch ${b.batchNo}: only ${have} in stock, bill needs ${want}.`);
        }
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    const interState = isInterState(company.stateCode, customer!.stateCode);
    const calc = calculateBill({
      lines,
      cashDiscPct: cashPct,
      isInterState: interState,
      freightAmount: num(input.freightAmount),
      otherCharges: num(input.otherCharges),
      roundTo: num(roundToRaw) || 1,
    });

    // Credit control (credit bills only)
    if (billType === 'CREDIT' && creditAction && creditAction !== 'IGNORE') {
      const pos = await this.creditPosition(user, customer!, docDate!, existingId);
      const problems: string[] = [];
      if (pos.creditLimit > 0 && pos.outstanding + calc.netAmount > pos.creditLimit) {
        problems.push(`balance after this bill would be ${r2(pos.outstanding + calc.netAmount).toFixed(2)}, above the credit limit ${pos.creditLimit.toFixed(2)}`);
      }
      if (pos.maxDueBills > 0 && pos.overdueBills >= pos.maxDueBills) {
        problems.push(`${pos.overdueBills} bill(s) are overdue (limit ${pos.maxDueBills})`);
      }
      if (problems.length) {
        const message = `${customer!.name}: ${problems.join('; ')}.`;
        if (creditAction === 'WARN' && !input.acceptCreditWarning) throw new ConflictException({ code: 'CREDIT_WARNING', message });
        if (creditAction === 'BLOCK') throw new BadRequestException(`${message} Bill as cash or collect payment first.`);
        if (creditAction === 'APPROVAL') asks.push(message);
      }
    }

    // Owner approval for a credit-limit or discount exception: an approval fits only this customer, amount and lines.
    let approvalId: number | null = null;
    if (asks.length) {
      const fingerprint = [customer!.id, calc.netAmount.toFixed(2), existingId ?? 'new', ...lines.map((l) => `${l.product?.id}:${l.qty}:${l.rate}:${l.discPct}`)].join('|');
      approvalId = await this.approvals.check(
        user, 'SALE', fingerprint,
        { title: `Bill of ₹ ${calc.netAmount.toFixed(2)} for ${customer!.name}`, detail: asks.join('\n'), amount: calc.netAmount },
        input.approvalId,
      );
    }

    const address = [customer!.address1, customer!.address2, customer!.city, customer!.pincode].filter(Boolean).join(', ') || null;
    const costAmount = r2(lines.reduce((s, l) => s + l.costRate * (l.qty + l.freeQty), 0));
    return {
      approvalId,
      header: {
        docDate: docDate!,
        customerId: customer!.id,
        customerName: customer!.name,
        customerGstin: customer!.gstin,
        customerAddress: address,
        placeOfSupply: customer!.stateCode ?? company.stateCode,
        godownId: godown.id,
        billType,
        isInterState: interState,
        repId: input.repId ? Number(input.repId) : customer!.repId,
        dueDate: billType === 'CREDIT' ? addDays(docDate!, customer!.creditDays) : null,
        cashDiscPct: D(cashPct),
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
        costAmount: D(costAmount),
        remarks: input.remarks?.trim() || null,
      },
      lines: lines.map((l, i) => ({ ...l, calc: calc.lines[i] })),
    };
  }

  private async writeLines(tx: Prisma.TransactionClient, user: SessionUser, saleId: number, plan: Awaited<ReturnType<SalesService['prepare']>>) {
    const godownMove = await this.stock.movementGodownId(tx, user.companyId, plan.header.godownId);
    for (const l of plan.lines) {
      const p = l.product!;
      const b = l.batch!;
      const c = l.calc;
      const line = await tx.saleLine.create({
        data: {
          saleId, lineNo: l.lineNo, productId: p.id, batchId: b.id, batchNo: b.batchNo, expiryDate: b.expiryDate, hsnCode: p.hsnCode,
          qty: D(l.qty), freeQty: D(l.freeQty), rate: D(l.rate), mrp: b.mrp, discPct: D(l.discPct),
          grossAmount: D(c.grossAmount), discAmount: D(c.discAmount), cashDiscAmount: D(c.cashDiscAmount), taxableAmount: D(c.taxableAmount),
          taxCodeId: p.taxCode!.id, gstPct: D(l.gstPct), cgstAmount: D(c.cgstAmount), sgstAmount: D(c.sgstAmount), igstAmount: D(c.igstAmount),
          cessPct: D(l.cessPct), cessAmount: D(c.cessAmount), lineTotal: D(c.lineTotal), costRate: D(l.costRate),
          rateSource: l.rateSource, schemeId: l.schemeId, schemeFreeQty: D(l.schemeFreeQty), schemeDiscPct: D(l.schemeDiscPct), orderLineId: l.orderLineId, dcLineId: l.dcLineId,
        },
      });
      // A challan line's goods already left the godown with the challan.
      if (l.dcLineId) continue;
      await tx.stockMovement.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, date: plan.header.docDate, productId: p.id, batchId: b.id,
          qtyOut: D(l.qty), freeOut: D(l.freeQty), value: D(r2(l.costRate * (l.qty + l.freeQty))),
          sourceType: 'SALE', sourceId: saleId, sourceLine: line.id, godownId: godownMove,
        },
      });
    }
    // Accounting entries (Dr customer/cash, Cr sales, output GST, freight, round off) in the same transaction.
    await this.posting.post(tx, 'SALE', saleId);
  }
}
