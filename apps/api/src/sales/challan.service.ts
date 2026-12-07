import { assertNotOnTrip } from '../dispatch/dispatch.service';
import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PeriodService } from '../common/period.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { StockService } from '../stock/stock.service';
import { SalesOrderService } from './sales-order.service';

const MENU = 'inventory.deliveryChallan';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');

export interface ChallanLineInput { productId: number; batchId: number; qty: number | string; freeQty?: number | string; rate?: number | string; discPct?: number | string; orderLineId?: number | null }
export interface ChallanInput { docDate: string; customerId: number; godownId?: number | null; orderId?: number | null; vehicleNo?: string; remarks?: string; lines: ChallanLineInput[] }

export type ChallanState = 'UNBILLED' | 'PART_BILLED' | 'BILLED' | 'CANCELLED';

/**
 * Delivery challans (module 17): goods leave the godown against a challan and are invoiced later.
 * Stock goes out at the challan; the bill made from it carries the challan line and moves no stock.
 * What is billed is never stored: it is summed from saved bill lines that point at each challan line.
 */
@Injectable()
export class ChallanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly seq: DocSequenceService,
    private readonly stock: StockService,
    private readonly period: PeriodService,
    private readonly orders: SalesOrderService,
  ) {}

  private async billedByLine(lineIds: number[]) {
    const map = new Map<number, { qty: number; free: number }>();
    if (!lineIds.length) return map;
    const rows = await this.prisma.saleLine.groupBy({ by: ['dcLineId'], where: { dcLineId: { in: lineIds }, sale: { status: 'SAVED' } }, _sum: { qty: true, freeQty: true } });
    for (const r of rows) map.set(r.dcLineId!, { qty: Number(r._sum.qty ?? 0), free: Number(r._sum.freeQty ?? 0) });
    return map;
  }

  private stateOf(status: string, qty: number, billed: number): ChallanState {
    if (status === 'CANCELLED') return 'CANCELLED';
    if (billed <= 0.0005) return 'UNBILLED';
    return billed >= qty - 0.0005 ? 'BILLED' : 'PART_BILLED';
  }

  async list(user: SessionUser, opts: { q?: string; from?: string; to?: string; show?: string; customerId?: number }) {
    await this.permissions.require(user, MENU, 'view');
    const where: Prisma.DeliveryChallanWhereInput = { companyId: user.companyId };
    const f = day(opts.from), t = day(opts.to);
    if (f || t) where.docDate = { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) };
    if (opts.customerId) where.customerId = opts.customerId;
    if (opts.q?.trim()) {
      const s = opts.q.trim();
      where.OR = [{ docNo: { contains: s, mode: 'insensitive' } }, { customerName: { contains: s, mode: 'insensitive' } }, { vehicleNo: { contains: s, mode: 'insensitive' } }];
    }
    const rows = await this.prisma.deliveryChallan.findMany({ where, include: { lines: true, godown: true }, orderBy: [{ docDate: 'desc' }, { id: 'desc' }], take: 500 });
    const billed = await this.billedByLine(rows.flatMap((r) => r.lines.map((l) => l.id)));
    const orderNos = await this.prisma.salesOrder.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter((x): x is number => !!x) } }, select: { id: true, docNo: true } });
    const out = rows.map((r) => {
      const { lines, godown, ...head } = r;
      const qty = q3(lines.reduce((s, l) => s + Number(l.qty) + Number(l.freeQty), 0));
      const done = q3(lines.reduce((s, l) => s + (billed.get(l.id)?.qty ?? 0) + (billed.get(l.id)?.free ?? 0), 0));
      const value = r2(lines.reduce((s, l) => s + Number(l.qty) * Number(l.rate) * (1 - Number(l.discPct) / 100), 0));
      const pendingValue = r2(lines.reduce((s, l) => s + Math.max(0, Number(l.qty) - (billed.get(l.id)?.qty ?? 0)) * Number(l.rate) * (1 - Number(l.discPct) / 100), 0));
      const state = this.stateOf(r.status, qty, done);
      return {
        ...head, godown: godown?.name ?? '', orderNo: orderNos.find((o) => o.id === r.orderId)?.docNo ?? null,
        items: lines.length, qty, billed: done, value, pendingValue: state === 'CANCELLED' ? 0 : pendingValue, state,
      };
    });
    return opts.show === 'all' ? out : out.filter((r) => r.state === 'UNBILLED' || r.state === 'PART_BILLED');
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const c = await this.prisma.deliveryChallan.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        godown: true,
        customer: { select: { id: true, code: true, name: true, address1: true, address2: true, city: true, gstin: true, mobile: true } },
        lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { id: true, code: true, name: true, uom: true, hsnCode: true } }, batch: true } },
      },
    });
    if (!c) throw new NotFoundException('Delivery challan not found');
    const billed = await this.billedByLine(c.lines.map((l) => l.id));
    const bills = await this.prisma.sale.findMany({
      where: { status: 'SAVED', lines: { some: { dcLineId: { in: c.lines.map((l) => l.id) } } } },
      select: { id: true, docNo: true, docDate: true, netAmount: true },
      orderBy: { docDate: 'asc' },
    });
    const order = c.orderId ? await this.prisma.salesOrder.findUnique({ where: { id: c.orderId }, select: { id: true, docNo: true } }) : null;
    const lines = c.lines.map((l) => {
      const b = billed.get(l.id) ?? { qty: 0, free: 0 };
      return { ...l, billedQty: q3(b.qty), billedFree: q3(b.free), pendingQty: q3(Math.max(0, Number(l.qty) - b.qty)), pendingFree: q3(Math.max(0, Number(l.freeQty) - b.free)) };
    });
    const qty = q3(lines.reduce((s, l) => s + Number(l.qty) + Number(l.freeQty), 0));
    const done = q3(lines.reduce((s, l) => s + l.billedQty + l.billedFree, 0));
    return { ...c, lines, bills, order, state: this.stateOf(c.status, qty, done) };
  }

  /** Lines for a new challan from a sales order: what is still pending, batch by batch from the chosen godown. */
  async fromOrder(user: SessionUser, orderId: number, godownId?: number) {
    await this.permissions.require(user, MENU, 'add');
    return this.orders.toBill(user, orderId, { menu: MENU, godownId });
  }

  /** Bill lines for the unbilled part of one or more challans of the same customer (the sales bill opens with them). */
  async toBill(user: SessionUser, ids: number[]) {
    await this.permissions.require(user, 'inventory.sale', 'add');
    if (!ids.length) throw new BadRequestException('Choose the challans to bill.');
    const list = await Promise.all(ids.map((id) => this.get(user, id)));
    const customers = new Set(list.map((c) => c.customerId));
    if (customers.size > 1) throw new BadRequestException('Challans of different customers cannot go on one bill.');
    const done = list.filter((c) => c.state === 'CANCELLED' || c.state === 'BILLED');
    if (done.length) throw new BadRequestException(`Nothing left to bill on ${done.map((c) => `${c.docNo} (${c.state.toLowerCase()})`).join(', ')}.`);
    const lines = list.flatMap((c) =>
      c.lines
        .filter((l) => l.pendingQty > 0.0005 || l.pendingFree > 0.0005)
        .map((l) => ({
          dcLineId: l.id, challanNo: c.docNo, orderLineId: l.orderLineId, productId: l.productId, batchId: l.batchId, batchNo: l.batch.batchNo,
          expiryDate: l.batch.expiryDate, mrp: l.batch.mrp.toString(), costRate: l.batch.costRate.toString(),
          qty: l.pendingQty, freeQty: l.pendingFree, rate: Number(l.rate), discPct: Number(l.discPct),
        })),
    );
    return { customerId: list[0].customerId, godownId: list[0].godownId, challans: list.map((c) => ({ id: c.id, docNo: c.docNo })), lines };
  }

  async create(user: SessionUser, input: ChallanInput) {
    await this.permissions.require(user, MENU, 'add');
    const plan = await this.prepare(user, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'DELIVERY_CHALLAN');
      const doc = await tx.deliveryChallan.create({ data: { ...plan.header, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId } });
      await this.writeLines(tx, user, doc.id, plan);
      return doc;
    });
    await this.audit.log(user, 'Delivery challan', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, customer: saved.customerName, items: plan.lines.length });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: ChallanInput) {
    await this.permissions.require(user, MENU, 'edit');
    const before = await this.get(user, id);
    if (before.status === 'CANCELLED') throw new BadRequestException('A cancelled challan cannot be changed.');
    if (before.bills.length) throw new BadRequestException(`Challan ${before.docNo} is billed in ${before.bills.map((b) => b.docNo).join(', ')}; it can no longer be changed.`);
    await this.period.assertOpen(before.fyId, before.docDate);
    const plan = await this.prepare(user, input, id);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'DELIVERY_CHALLAN', id);
      await tx.deliveryChallanLine.deleteMany({ where: { challanId: id } });
      await tx.deliveryChallan.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId } });
      await this.writeLines(tx, user, id, plan);
    });
    await this.audit.log(user, 'Delivery challan', String(id), 'UPDATE', { items: before.lines.length }, { items: plan.lines.length });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const c = await this.get(user, id);
    if (c.status === 'CANCELLED') throw new BadRequestException('This challan is already cancelled.');
    if (c.bills.length) throw new BadRequestException(`Challan ${c.docNo} is billed in ${c.bills.map((b) => b.docNo).join(', ')}. Cancel those bills first.`);
    await this.period.assertOpen(c.fyId, c.docDate);
    await assertNotOnTrip(this.prisma, 'DELIVERY_CHALLAN', id, c.docNo);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'DELIVERY_CHALLAN', id); // goods come back into the godown
      await tx.deliveryChallan.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Delivery challan', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  // ───────────── internals ─────────────

  private async writeLines(tx: Prisma.TransactionClient, user: SessionUser, challanId: number, plan: Awaited<ReturnType<ChallanService['prepare']>>) {
    for (const l of plan.lines) {
      const line = await tx.deliveryChallanLine.create({
        data: { challanId, lineNo: l.lineNo, productId: l.product.id, batchId: l.batch.id, qty: D(l.qty), freeQty: D(l.freeQty), rate: D(l.rate), discPct: D(l.discPct), orderLineId: l.orderLineId },
      });
      await tx.stockMovement.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, date: plan.header.docDate, productId: l.product.id, batchId: l.batch.id, godownId: plan.godownMove,
          qtyOut: D(l.qty), freeOut: D(l.freeQty), value: D(r2(Number(l.batch.costRate) * (l.qty + l.freeQty))),
          sourceType: 'DELIVERY_CHALLAN', sourceId: challanId, sourceLine: line.id,
        },
      });
    }
    await this.stock.assertNonNegative(tx, user.companyId, plan.lines.map((l) => l.batch.id));
  }

  private async prepare(user: SessionUser, input: ChallanInput, existingId: number | null) {
    const errors: string[] = [];
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const docDate = day(input?.docDate);
    if (!docDate) errors.push('Challan date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);
    if (docDate) await this.period.assertOpen(user.fyId, docDate);

    const customer = input?.customerId ? await this.prisma.party.findFirst({ where: { id: Number(input.customerId), companyId: user.companyId, type: 'CUSTOMER' } }) : null;
    if (!customer) errors.push('Select a customer.');
    else {
      if (!customer.isActive) errors.push(`Customer ${customer.name} is inactive.`);
      if (!customer.allowBilling) errors.push(`Billing is stopped for ${customer.name} (customer master → Credit & sales).`);
    }
    const godown = await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    if (!godown.isSaleable) errors.push(`Goods cannot be delivered from ${godown.name}: it holds expired / damaged stock.`);

    const raw = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!raw.length) errors.push('Add at least one item.');
    const [products, batches] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: raw.map((l) => Number(l.productId)) } } }),
      this.prisma.batch.findMany({ where: { id: { in: raw.map((l) => Number(l.batchId)).filter(Boolean) } } }),
    ]);
    const need = new Map<number, number>();
    const lines = raw.map((l, i) => {
      const n = i + 1;
      const p = products.find((x) => x.id === Number(l.productId));
      const b = batches.find((x) => x.id === Number(l.batchId));
      const label = `Line ${n}${p ? ` (${p.name})` : ''}`;
      const qty = q3(num(l.qty));
      const freeQty = q3(num(l.freeQty));
      const rate = num(l.rate);
      const discPct = num(l.discPct);
      if (!p) errors.push(`${label}: product not found.`);
      else if (!p.isActive || !p.allowSale) errors.push(`${label}: product is not allowed for sale.`);
      if (!b || (p && b.productId !== p.id)) errors.push(`${label}: choose a batch.`);
      if (qty < 0 || freeQty < 0 || rate < 0) errors.push(`${label}: quantities and rate cannot be negative.`);
      if (!(qty + freeQty > 0)) errors.push(`${label}: enter the quantity delivered.`);
      if (!(discPct >= 0 && discPct <= 100)) errors.push(`${label}: discount % must be between 0 and 100.`);
      if (b && docDate && b.expiryDate && b.expiryDate <= docDate) errors.push(`${label}: batch ${b.batchNo} expired on ${fmt(b.expiryDate)}.`);
      if (b) need.set(b.id, (need.get(b.id) ?? 0) + qty + freeQty);
      return { lineNo: n, product: p!, batch: b!, qty, freeQty, rate, discPct, orderLineId: l.orderLineId ? Number(l.orderLineId) : null };
    });

    // Delivering a sales order: same customer and product, order open, not more than is still pending.
    let orderId: number | null = input?.orderId ? Number(input.orderId) : null;
    const olIds = [...new Set(lines.map((l) => l.orderLineId).filter((x): x is number => !!x))];
    if (olIds.length) {
      const ols = await this.prisma.salesOrderLine.findMany({ where: { id: { in: olIds } }, include: { order: true } });
      const done = await this.orders.billedByLine(this.prisma, olIds, null, existingId);
      for (const id of olIds) {
        const ol = ols.find((x) => x.id === id);
        const here = lines.filter((l) => l.orderLineId === id);
        const label = here[0].product?.name ?? `line ${here[0].lineNo}`;
        if (!ol || ol.order.companyId !== user.companyId) { errors.push(`${label}: the order line was not found.`); continue; }
        if (ol.order.kind !== 'ORDER') { errors.push(`${label}: ${ol.order.docNo} is a quotation; convert it into an order first.`); continue; }
        if (ol.order.status === 'CANCELLED' || ol.order.status === 'CLOSED') errors.push(`${label}: order ${ol.order.docNo} is ${ol.order.status.toLowerCase()}.`);
        if (customer && ol.order.customerId !== customer.id) errors.push(`${label}: order ${ol.order.docNo} is for another customer.`);
        if (here.some((l) => l.product && l.product.id !== ol.productId)) errors.push(`${label}: does not match the product ordered on ${ol.order.docNo}.`);
        const pending = Number(ol.qty) - (done.get(id)?.qty ?? 0);
        const delivering = here.reduce((s, l) => s + l.qty, 0);
        if (delivering > pending + 0.0005) errors.push(`${label}: order ${ol.order.docNo} has only ${Math.max(0, q3(pending))} pending; this challan has ${delivering}.`);
        orderId = orderId ?? ol.orderId;
      }
    }

    // Enough stock in the godown (what this challan already took counts as available when editing).
    if (need.size) {
      const have = await this.stock.batchQty(this.prisma, user.companyId, [...need.keys()], godown.id);
      if (existingId) {
        const own = await this.prisma.stockMovement.findMany({ where: { sourceType: 'DELIVERY_CHALLAN', sourceId: existingId } });
        for (const m of own) have.set(m.batchId, (have.get(m.batchId) ?? 0) + Number(m.qtyOut) + Number(m.freeOut));
      }
      for (const [batchId, want] of need) {
        const b = batches.find((x) => x.id === batchId)!;
        if (want > (have.get(batchId) ?? 0) + 1e-9) errors.push(`${products.find((p) => p.id === b.productId)?.name ?? 'Item'} batch ${b.batchNo}: only ${q3(have.get(batchId) ?? 0)} in ${godown.name}, challan needs ${q3(want)}.`);
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    return {
      header: {
        docDate: docDate!, customerId: customer!.id, customerName: customer!.name, godownId: godown.id, orderId,
        vehicleNo: input.vehicleNo?.trim().toUpperCase() || null, remarks: input.remarks?.trim() || null,
      },
      godownMove: await this.stock.movementGodownId(this.prisma, user.companyId, godown.id),
      lines,
    };
  }
}

@Controller('delivery-challans')
export class ChallanController {
  constructor(private readonly challans: ChallanService) {}

  @Get()
  list(
    @CurrentUser() user: SessionUser,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('show') show?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.challans.list(user, { q, from, to, show, customerId: customerId ? Number(customerId) : undefined });
  }

  @Get('from-order/:orderId')
  fromOrder(@CurrentUser() user: SessionUser, @Param('orderId', ParseIntPipe) orderId: number, @Query('godownId') godownId?: string) {
    return this.challans.fromOrder(user, orderId, godownId ? Number(godownId) : undefined);
  }

  @Get('to-bill')
  toBill(@CurrentUser() user: SessionUser, @Query('ids') ids?: string) {
    return this.challans.toBill(user, String(ids ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0));
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.challans.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: ChallanInput) {
    return this.challans.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: ChallanInput) {
    return this.challans.update(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.challans.cancel(user, id);
  }
}
