import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { StockService } from '../stock/stock.service';
import { r2 } from '../purchase/purchase-calc';

const MENU = 'inventory.salesOrder';
const QUOTE_MENU = 'inventory.quotation';
const menuFor = (kind: string) => (kind === 'QUOTE' ? QUOTE_MENU : MENU);
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

export interface OrderLineInput { id?: number | null; productId: number; qty: number | string; freeQty?: number | string; rate: number | string; discPct?: number | string }
export interface OrderInput { kind?: string; docDate: string; customerId: number; repId?: number | null; deliveryDate?: string | null; validUntil?: string | null; reference?: string; remarks?: string; lines: OrderLineInput[] }

/** Where an order stands, worked out from what has been billed (quotations: open, expired, converted). */
export type OrderState = 'OPEN' | 'PART_BILLED' | 'BILLED' | 'CLOSED' | 'CANCELLED' | 'EXPIRED' | 'CONVERTED';

/**
 * Sales orders: taken first, billed later in one or more invoices. Billed quantities are never stored;
 * they are summed from saved bill lines that point at each order line, so bills can be edited or cancelled freely.
 */
@Injectable()
export class SalesOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly seq: DocSequenceService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Fulfilled qty and free per order line: saved bills made straight from the order, plus saved delivery challans
   * (a bill made from a challan is already counted through its challan). Optionally leaves one bill / challan out.
   */
  async billedByLine(db: Prisma.TransactionClient | PrismaService, lineIds: number[], excludeSaleId?: number | null, excludeChallanId?: number | null) {
    const map = new Map<number, { qty: number; free: number }>();
    if (!lineIds.length) return map;
    const [bills, challans] = await Promise.all([
      db.saleLine.groupBy({
        by: ['orderLineId'],
        where: { orderLineId: { in: lineIds }, dcLineId: null, sale: { status: 'SAVED', ...(excludeSaleId ? { id: { not: excludeSaleId } } : {}) } },
        _sum: { qty: true, freeQty: true },
      }),
      db.deliveryChallanLine.groupBy({
        by: ['orderLineId'],
        where: { orderLineId: { in: lineIds }, challan: { status: 'SAVED', ...(excludeChallanId ? { id: { not: excludeChallanId } } : {}) } },
        _sum: { qty: true, freeQty: true },
      }),
    ]);
    for (const r of [...bills, ...challans]) {
      const m = map.get(r.orderLineId!) ?? { qty: 0, free: 0 };
      map.set(r.orderLineId!, { qty: q3(m.qty + Number(r._sum.qty ?? 0)), free: q3(m.free + Number(r._sum.freeQty ?? 0)) });
    }
    return map;
  }

  /** Quotations: open until converted into an order, cancelled, or past their validity. */
  private quoteState(o: { status: string; convertedToId: number | null; validUntil: Date | null }): OrderState {
    if (o.status === 'CANCELLED') return 'CANCELLED';
    if (o.convertedToId) return 'CONVERTED';
    if (o.validUntil && o.validUntil < todayUtc()) return 'EXPIRED';
    return 'OPEN';
  }

  private stateOf(o: { kind: string; status: string; convertedToId: number | null; validUntil: Date | null }, ordered: number, billed: number): OrderState {
    return o.kind === 'QUOTE' ? this.quoteState(o) : this.state(o.status, ordered, billed);
  }

  private state(status: string, ordered: number, billed: number): OrderState {
    if (status === 'CANCELLED') return 'CANCELLED';
    if (billed >= ordered - 0.0005 && ordered > 0) return 'BILLED';
    if (status === 'CLOSED') return 'CLOSED';
    return billed > 0.0005 ? 'PART_BILLED' : 'OPEN';
  }

  async list(user: SessionUser, opts: { q?: string; from?: string; to?: string; show?: string; customerId?: number; kind?: string }) {
    const kind = opts.kind === 'QUOTE' ? 'QUOTE' : 'ORDER';
    await this.permissions.require(user, menuFor(kind), 'view');
    const where: Prisma.SalesOrderWhereInput = { companyId: user.companyId, kind };
    const f = day(opts.from);
    const t = day(opts.to);
    if (f || t) where.docDate = { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) };
    if (opts.customerId) where.customerId = opts.customerId;
    if (opts.q?.trim()) {
      const s = opts.q.trim();
      where.OR = [{ docNo: { contains: s, mode: 'insensitive' } }, { customerName: { contains: s, mode: 'insensitive' } }, { reference: { contains: s, mode: 'insensitive' } }];
    }
    const orders = await this.prisma.salesOrder.findMany({ where, orderBy: [{ docDate: 'desc' }, { id: 'desc' }], take: 500, include: { lines: true } });
    const billed = await this.billedByLine(this.prisma, orders.flatMap((o) => o.lines.map((l) => l.id)));
    const rows = orders.map((o) => {
      const ordered = q3(o.lines.reduce((s, l) => s + Number(l.qty), 0));
      const done = q3(o.lines.reduce((s, l) => s + Math.min(Number(l.qty), billed.get(l.id)?.qty ?? 0), 0));
      const pendingValue = r2(o.lines.reduce((s, l) => s + Math.max(0, Number(l.qty) - (billed.get(l.id)?.qty ?? 0)) * Number(l.rate) * (1 - Number(l.discPct) / 100), 0));
      const { lines, ...head } = o;
      const state = this.stateOf(o, ordered, done);
      // Closed and cancelled orders (and all quotations) have nothing pending to bill.
      const live = kind === 'ORDER' && (state === 'OPEN' || state === 'PART_BILLED');
      return { ...head, items: lines.length, ordered, billed: done, pending: live ? q3(ordered - done) : 0, pendingValue: live ? pendingValue : 0, state };
    });
    // "pending" (default) = still to be billed (quotations: still open); "all" = everything
    return opts.show === 'all' ? rows : rows.filter((r) => r.state === 'OPEN' || r.state === 'PART_BILLED');
  }

  async get(user: SessionUser, id: number) {
    const o = await this.prisma.salesOrder.findFirst({
      where: { id, companyId: user.companyId },
      include: { lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { id: true, code: true, name: true, uom: true } } } } },
    });
    if (!o) throw new NotFoundException('Order not found');
    await this.permissions.require(user, menuFor(o.kind), 'view');
    const billed = await this.billedByLine(this.prisma, o.lines.map((l) => l.id));
    const bills = await this.prisma.sale.findMany({
      where: { status: 'SAVED', lines: { some: { orderLineId: { in: o.lines.map((l) => l.id) } } } },
      select: { id: true, docNo: true, docDate: true, netAmount: true },
      orderBy: { docDate: 'asc' },
    });
    const challans = await this.prisma.deliveryChallan.findMany({
      where: { status: 'SAVED', lines: { some: { orderLineId: { in: o.lines.map((l) => l.id) } } } },
      select: { id: true, docNo: true, docDate: true },
      orderBy: { docDate: 'asc' },
    });
    const lines = o.lines.map((l) => {
      const b = billed.get(l.id) ?? { qty: 0, free: 0 };
      return { ...l, billedQty: q3(b.qty), billedFree: q3(b.free), pendingQty: q3(Math.max(0, Number(l.qty) - b.qty)), pendingFree: q3(Math.max(0, Number(l.freeQty) - b.free)) };
    });
    const ordered = q3(lines.reduce((s, l) => s + Number(l.qty), 0));
    const done = q3(lines.reduce((s, l) => s + Math.min(Number(l.qty), l.billedQty), 0));
    const converted = o.convertedToId ? await this.prisma.salesOrder.findUnique({ where: { id: o.convertedToId }, select: { id: true, docNo: true } }) : null;
    const source = o.sourceQuoteId ? await this.prisma.salesOrder.findUnique({ where: { id: o.sourceQuoteId }, select: { id: true, docNo: true } }) : null;
    // `source` is the quotation it came from; `channel` is how the order came in (COUNTER, PORTAL web order or REP app).
    return { ...o, channel: o.source, lines, bills, challans, converted, source, state: this.stateOf(o, ordered, done) };
  }

  /**
   * Bill lines for what is still pending, batch by batch (earliest expiry first, stock permitting).
   * The sales bill opens with these filled in; nothing is saved here.
   */
  async toBill(user: SessionUser, id: number, opts: { menu?: string; godownId?: number } = {}) {
    await this.permissions.require(user, opts.menu ?? 'inventory.sale', 'add');
    const o = await this.get(user, id);
    if (o.kind === 'QUOTE') throw new BadRequestException(`${o.docNo} is a quotation. Convert it into an order first.`);
    if (o.state === 'CANCELLED' || o.state === 'CLOSED' || o.state === 'BILLED') throw new BadRequestException(`Order ${o.docNo} has nothing left to bill (${o.state.toLowerCase().replace('_', ' ')}).`);
    const today = todayUtc();
    const out: { orderLineId: number; productId: number; batchId: number | null; batchNo: string | null; expiryDate: Date | null; mrp: string | null; costRate: string | null; batchQty: number; qty: number; freeQty: number; rate: number; discPct: number }[] = [];
    const short: string[] = [];
    for (const l of o.lines) {
      if (l.pendingQty <= 0.0005 && l.pendingFree <= 0.0005) continue;
      const batches = (await this.stock.productBatches(user.companyId, l.productId, true, opts.godownId)).filter((b) => !b.expiryDate || b.expiryDate > today);
      let need = l.pendingQty + l.pendingFree;
      let qtyLeft = l.pendingQty;
      let freeLeft = l.pendingFree;
      for (const b of batches) {
        if (need <= 0.0005) break;
        const take = Math.min(need, b.qty);
        // Billed units first, free units from what is left in the batch.
        const q = q3(Math.min(qtyLeft, take));
        const f = q3(Math.min(freeLeft, take - q));
        if (q <= 0 && f <= 0) continue;
        out.push({ orderLineId: l.id, productId: l.productId, batchId: b.batchId, batchNo: b.batchNo, expiryDate: b.expiryDate, mrp: b.mrp, costRate: b.costRate, batchQty: b.qty, qty: q, freeQty: f, rate: Number(l.rate), discPct: Number(l.discPct) });
        qtyLeft = q3(qtyLeft - q);
        freeLeft = q3(freeLeft - f);
        need = q3(need - q - f);
      }
      if (need > 0.0005) {
        short.push(`${l.product.name}: ${need} short in stock`);
        // Keep the rest on a line without a batch so the user sees it (they can remove it or bill later).
        if (qtyLeft > 0) out.push({ orderLineId: l.id, productId: l.productId, batchId: null, batchNo: null, expiryDate: null, mrp: null, costRate: null, batchQty: 0, qty: qtyLeft, freeQty: freeLeft, rate: Number(l.rate), discPct: Number(l.discPct) });
      }
    }
    return { orderId: o.id, docNo: o.docNo, customerId: o.customerId, repId: o.repId, lines: out, short };
  }

  /** `web` marks an order the customer placed on the portal (module 34). */
  async create(user: SessionUser, input: OrderInput, channel?: { source: 'PORTAL'; portalAccountId: number } | { source: 'REP' }) {
    const kind = input?.kind === 'QUOTE' ? 'QUOTE' : 'ORDER';
    await this.permissions.require(user, menuFor(kind), 'add');
    const plan = await this.prepare(user, input, null, kind);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, kind === 'QUOTE' ? 'QUOTATION' : 'SALES_ORDER');
      return tx.salesOrder.create({
        data: {
          ...plan.header, kind, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, lines: { create: plan.lines.map(({ id: _id, ...l }) => l) },
          ...(channel ?? {}),
        },
      });
    });
    await this.audit.log(user, kind === 'QUOTE' ? 'Quotation' : 'Sales order', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, amount: saved.amount });
    return this.get(user, saved.id);
  }

  /**
   * Quotation accepted: a new sales order with the same items and prices. The quotation is marked converted
   * and can no longer change.
   */
  async convert(user: SessionUser, id: number, docDate?: string) {
    await this.permissions.require(user, MENU, 'add');
    const q = await this.get(user, id);
    if (q.kind !== 'QUOTE') throw new BadRequestException(`${q.docNo} is not a quotation.`);
    if (q.state === 'CONVERTED') throw new BadRequestException(`${q.docNo} is already converted into ${q.converted?.docNo}.`);
    if (q.state === 'CANCELLED') throw new BadRequestException(`${q.docNo} is cancelled.`);
    if (q.state === 'EXPIRED') throw new BadRequestException(`${q.docNo} expired on ${q.validUntil!.toISOString().slice(0, 10).split('-').reverse().join('/')}. Extend its validity first if the prices still hold.`);
    const input: OrderInput = {
      docDate: docDate || todayUtc().toISOString().slice(0, 10), customerId: q.customerId, repId: q.repId, reference: q.reference ?? undefined,
      remarks: [`From quotation ${q.docNo}`, q.remarks].filter(Boolean).join(' · '),
      lines: q.lines.map((l) => ({ productId: l.productId, qty: Number(l.qty), freeQty: Number(l.freeQty), rate: Number(l.rate), discPct: Number(l.discPct) })),
    };
    const plan = await this.prepare(user, input, null, 'ORDER');
    const order = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'SALES_ORDER');
      const o = await tx.salesOrder.create({
        data: { ...plan.header, kind: 'ORDER', sourceQuoteId: q.id, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, lines: { create: plan.lines.map(({ id: _id, ...l }) => l) } },
      });
      await tx.salesOrder.update({ where: { id: q.id }, data: { convertedToId: o.id, updatedBy: user.userId } });
      return o;
    });
    await this.audit.log(user, 'Quotation', String(q.id), 'CONVERT', undefined, { order: order.docNo });
    return this.get(user, order.id);
  }

  /** Lines keep their ids (bills point at them): changed in place, new ones added, removed ones deleted if never billed. */
  async update(user: SessionUser, id: number, input: OrderInput) {
    const before = await this.get(user, id);
    await this.permissions.require(user, menuFor(before.kind), 'edit');
    if (before.status !== 'SAVED') throw new BadRequestException(`${before.docNo} is ${before.status === 'CLOSED' ? 'closed; reopen it first' : 'cancelled'}.`);
    if (before.convertedToId) throw new BadRequestException(`Quotation ${before.docNo} is already converted into ${before.converted?.docNo}; change the order instead.`);
    const plan = await this.prepare(user, input, before, before.kind);
    await this.prisma.$transaction(async (tx) => {
      const keep = new Set(plan.lines.filter((l) => l.id).map((l) => l.id));
      const gone = before.lines.filter((l) => !keep.has(l.id)).map((l) => l.id);
      if (gone.length) await tx.salesOrderLine.deleteMany({ where: { id: { in: gone } } });
      for (const l of plan.lines) {
        const { id: lineId, ...data } = l;
        if (lineId) await tx.salesOrderLine.update({ where: { id: lineId }, data });
        else await tx.salesOrderLine.create({ data: { ...data, orderId: id } });
      }
      await tx.salesOrder.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Sales order', String(id), 'UPDATE', { amount: before.amount }, { amount: plan.header.amount });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    const o = await this.get(user, id);
    await this.permissions.require(user, menuFor(o.kind), 'delete');
    if (o.status === 'CANCELLED') throw new BadRequestException(`${o.docNo} is already cancelled.`);
    if (o.convertedToId) throw new BadRequestException(`Quotation ${o.docNo} is converted into ${o.converted?.docNo}; cancel that order instead.`);
    if (o.bills.length || o.challans.length) throw new BadRequestException(`Order ${o.docNo} is already billed / delivered in ${[...o.bills, ...o.challans].map((b) => b.docNo).join(', ')}. Close it instead to drop what is still pending.`);
    await this.prisma.salesOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
    await this.audit.log(user, 'Sales order', String(id), 'CANCEL', { status: o.status }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  /** Short-close: what is still pending will not be supplied. Reopen undoes it. */
  async close(user: SessionUser, id: number, reason?: string, reopen = false) {
    await this.permissions.require(user, MENU, 'edit');
    const o = await this.get(user, id);
    if (o.kind === 'QUOTE') throw new BadRequestException('Quotations are not closed: convert them into an order, or cancel them.');
    if (reopen) {
      if (o.status !== 'CLOSED') throw new BadRequestException(`Order ${o.docNo} is not closed.`);
      await this.prisma.salesOrder.update({ where: { id }, data: { status: 'SAVED', closedAt: null, closeReason: null, updatedBy: user.userId } });
    } else {
      if (o.state !== 'OPEN' && o.state !== 'PART_BILLED') throw new BadRequestException(`Order ${o.docNo} has nothing pending to close.`);
      if (!String(reason ?? '').trim()) throw new BadRequestException('Give a reason for closing (e.g. customer cancelled the rest, item discontinued).');
      await this.prisma.salesOrder.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), closeReason: String(reason).trim(), updatedBy: user.userId } });
    }
    await this.audit.log(user, 'Sales order', String(id), reopen ? 'REOPEN' : 'CLOSE', { status: o.status }, { status: reopen ? 'SAVED' : 'CLOSED', reason });
    return this.get(user, id);
  }

  private async prepare(user: SessionUser, input: OrderInput, before: Awaited<ReturnType<SalesOrderService['get']>> | null, kind = 'ORDER') {
    const errors: string[] = [];
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    const docDate = day(input?.docDate);
    if (!docDate) errors.push('Order date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Order date must be inside financial year ${year.name}.`);
    const validUntil = kind === 'QUOTE' ? day(input?.validUntil) : null;
    if (kind === 'QUOTE' && !validUntil) errors.push('Enter how long the quotation is valid ("valid until").');
    else if (validUntil && docDate && validUntil < docDate) errors.push('"Valid until" is before the quotation date.');
    const deliveryDate = day(input?.deliveryDate);
    if (deliveryDate === undefined) errors.push('Delivery date looks wrong.');
    else if (deliveryDate && docDate && deliveryDate < docDate) errors.push('Delivery date is before the order date.');
    const customer = input?.customerId ? await this.prisma.party.findFirst({ where: { id: Number(input.customerId), companyId: user.companyId, type: 'CUSTOMER' } }) : null;
    if (!customer) errors.push('Select a customer.');
    else if (before && before.bills.length && customer.id !== before.customerId) errors.push('The order is already billed; its customer cannot change.');
    else if (customer && (!customer.isActive || !customer.allowBilling)) errors.push(`${customer.name} is inactive or stopped for billing.`);

    const raw = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!raw.length) errors.push('Add at least one item.');
    const products = await this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: raw.map((l) => Number(l.productId)).filter(Number.isInteger) } } });
    const seen = new Set<number>();
    const lines = raw.map((l, i) => {
      const p = products.find((x) => x.id === Number(l.productId));
      const label = `Line ${i + 1}${p ? ` (${p.name})` : ''}`;
      const old = l.id ? before?.lines.find((x) => x.id === Number(l.id)) : undefined;
      const qty = q3(num(l.qty));
      const freeQty = q3(num(l.freeQty));
      const rate = num(l.rate);
      const discPct = num(l.discPct);
      if (!p) errors.push(`${label}: product not found.`);
      else if (!p.isActive || !p.allowSale) errors.push(`${label}: product is not allowed for sale.`);
      if (l.id && !old) errors.push(`${label}: not a line of this order.`);
      if (old && old.billedQty > 0 && old.productId !== Number(l.productId)) errors.push(`${label}: already billed, so its product cannot change.`);
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      if (old && qty < old.billedQty - 0.0005) errors.push(`${label}: ${old.billedQty} already billed; the order cannot be less.`);
      if (!(rate > 0)) errors.push(`${label}: rate is required.`);
      if (freeQty < 0 || !(discPct >= 0 && discPct <= 100)) errors.push(`${label}: free quantity / discount out of range.`);
      if (p && p.sellMultiples > 0 && qty % p.sellMultiples !== 0) errors.push(`${label}: sold only in multiples of ${p.sellMultiples}.`);
      if (old) seen.add(old.id);
      return { id: old?.id ?? null, lineNo: i + 1, productId: Number(l.productId), qty: D(qty), freeQty: D(freeQty), rate: D(rate), discPct: D(discPct), amount: D(r2(qty * rate * (1 - discPct / 100))) };
    });
    for (const old of before?.lines ?? []) {
      if (!seen.has(old.id) && old.billedQty > 0) errors.push(`${old.product.name}: already billed (${old.billedQty}); it cannot be removed from the order.`);
    }
    if (errors.length) throw new BadRequestException(errors);
    return {
      header: {
        docDate: docDate!, customerId: customer!.id, customerName: customer!.name, repId: input.repId ? Number(input.repId) : customer!.repId,
        deliveryDate: deliveryDate ?? null, validUntil: validUntil ?? null, reference: String(input.reference ?? '').trim() || null, remarks: String(input.remarks ?? '').trim() || null,
        amount: D(r2(lines.reduce((s, l) => s + Number(l.amount), 0))),
      },
      lines,
    };
  }
}
