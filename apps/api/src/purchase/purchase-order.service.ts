import { ApprovalService } from '../approvals/approval.service';
import { SettingsService } from '../settings/settings.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from './purchase-calc';
import { SALEABLE } from '../stock/stock.service';

const MENU = 'inventory.purchaseOrder';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const day = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export interface PoLineInput { id?: number | null; productId: number; qty: number | string; freeQty?: number | string; rate: number | string; discPct?: number | string }
export interface PoInput { docDate: string; supplierId: number; deliveryDate?: string | null; reference?: string; remarks?: string; lines: PoLineInput[]; approvalId?: number | null }
export type PoState = 'OPEN' | 'PART_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';

/**
 * Purchase orders: placed on a supplier, received later in one or more purchases. Received quantities are summed
 * from saved purchase lines that point at each order line, so editing or cancelling a purchase keeps the order right.
 */
@Injectable()
export class PurchaseOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly seq: DocSequenceService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalService,
  ) {}

  /** Orders above the limit in Settings → Approvals need the owner's OK (an increase on an existing order too). */
  private async approval(user: SessionUser, plan: { header: { supplierId: number; supplierName: string; amount: Prisma.Decimal } }, input: PoInput, before: { id: number; amount: Prisma.Decimal } | null) {
    const limit = Number((await this.settings.get(user, 'approvals.poAbove')) ?? 0);
    const amount = Number(plan.header.amount);
    if (!(limit > 0) || amount <= limit || (before && amount <= Number(before.amount))) return null;
    return this.approvals.check(
      user, 'PURCHASE_ORDER', [plan.header.supplierId, amount.toFixed(2), before?.id ?? 'new'].join('|'),
      { title: `Purchase order of ₹ ${amount.toFixed(2)} to ${plan.header.supplierName}`, detail: `Above the ${limit.toFixed(2)} limit for purchase orders.`, amount },
      input.approvalId,
    );
  }

  async receivedByLine(db: Prisma.TransactionClient | PrismaService, lineIds: number[], excludePurchaseId?: number | null) {
    const map = new Map<number, { qty: number; free: number }>();
    if (!lineIds.length) return map;
    const rows = await db.purchaseLine.groupBy({
      by: ['poLineId'],
      where: { poLineId: { in: lineIds }, purchase: { status: 'SAVED', ...(excludePurchaseId ? { id: { not: excludePurchaseId } } : {}) } },
      _sum: { qty: true, freeQty: true },
    });
    for (const r of rows) map.set(r.poLineId!, { qty: Number(r._sum.qty ?? 0), free: Number(r._sum.freeQty ?? 0) });
    return map;
  }

  private state(status: string, ordered: number, received: number): PoState {
    if (status === 'CANCELLED') return 'CANCELLED';
    if (received >= ordered - 0.0005 && ordered > 0) return 'RECEIVED';
    if (status === 'CLOSED') return 'CLOSED';
    return received > 0.0005 ? 'PART_RECEIVED' : 'OPEN';
  }

  async list(user: SessionUser, opts: { q?: string; show?: string; supplierId?: number }) {
    await this.permissions.require(user, MENU, 'view');
    const where: Prisma.PurchaseOrderWhereInput = { companyId: user.companyId, ...(opts.supplierId ? { supplierId: opts.supplierId } : {}) };
    if (opts.q?.trim()) {
      const s = opts.q.trim();
      where.OR = [{ docNo: { contains: s, mode: 'insensitive' } }, { supplierName: { contains: s, mode: 'insensitive' } }, { reference: { contains: s, mode: 'insensitive' } }];
    }
    const orders = await this.prisma.purchaseOrder.findMany({ where, orderBy: [{ docDate: 'desc' }, { id: 'desc' }], take: 500, include: { lines: true } });
    const got = await this.receivedByLine(this.prisma, orders.flatMap((o) => o.lines.map((l) => l.id)));
    const rows = orders.map((o) => {
      const ordered = q3(o.lines.reduce((s, l) => s + Number(l.qty), 0));
      const done = q3(o.lines.reduce((s, l) => s + Math.min(Number(l.qty), got.get(l.id)?.qty ?? 0), 0));
      const state = this.state(o.status, ordered, done);
      const live = state === 'OPEN' || state === 'PART_RECEIVED';
      const pendingValue = r2(o.lines.reduce((s, l) => s + Math.max(0, Number(l.qty) - (got.get(l.id)?.qty ?? 0)) * Number(l.rate) * (1 - Number(l.discPct) / 100), 0));
      const { lines, ...head } = o;
      return { ...head, items: lines.length, ordered, received: done, pending: live ? q3(ordered - done) : 0, pendingValue: live ? pendingValue : 0, state };
    });
    return opts.show === 'all' ? rows : rows.filter((r) => r.state === 'OPEN' || r.state === 'PART_RECEIVED');
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const o = await this.prisma.purchaseOrder.findFirst({
      where: { id, companyId: user.companyId },
      include: { lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { id: true, code: true, name: true, uom: true, mrp: true, saleRate: true } } } } },
    });
    if (!o) throw new NotFoundException('Purchase order not found');
    const got = await this.receivedByLine(this.prisma, o.lines.map((l) => l.id));
    const purchases = await this.prisma.purchase.findMany({
      where: { status: 'SAVED', lines: { some: { poLineId: { in: o.lines.map((l) => l.id) } } } },
      select: { id: true, docNo: true, docDate: true, supplierInvoiceNo: true, netAmount: true },
      orderBy: { docDate: 'asc' },
    });
    const lines = o.lines.map((l) => {
      const g = got.get(l.id) ?? { qty: 0, free: 0 };
      return { ...l, receivedQty: q3(g.qty), receivedFree: q3(g.free), pendingQty: q3(Math.max(0, Number(l.qty) - g.qty)), pendingFree: q3(Math.max(0, Number(l.freeQty) - g.free)) };
    });
    const ordered = q3(lines.reduce((s, l) => s + Number(l.qty), 0));
    const done = q3(lines.reduce((s, l) => s + Math.min(Number(l.qty), l.receivedQty), 0));
    return { ...o, lines, purchases, state: this.state(o.status, ordered, done) };
  }

  /** What is still to come, for the purchase entry to fill in (batch, expiry and MRP are typed on arrival). */
  async toReceive(user: SessionUser, id: number) {
    await this.permissions.require(user, 'inventory.purchase', 'add');
    const o = await this.get(user, id);
    if (o.state !== 'OPEN' && o.state !== 'PART_RECEIVED') throw new BadRequestException(`Purchase order ${o.docNo} has nothing left to receive (${o.state.toLowerCase().replace('_', ' ')}).`);
    return {
      orderId: o.id, docNo: o.docNo, supplierId: o.supplierId,
      lines: o.lines
        .filter((l) => l.pendingQty > 0.0005 || l.pendingFree > 0.0005)
        .map((l) => ({
          poLineId: l.id, productId: l.productId, productName: l.product.name, qty: l.pendingQty, freeQty: l.pendingFree,
          rate: Number(l.rate), discPct: Number(l.discPct), mrp: Number(l.product.mrp), saleRate: Number(l.product.saleRate),
        })),
    };
  }

  async create(user: SessionUser, input: PoInput) {
    await this.permissions.require(user, MENU, 'add');
    const plan = await this.prepare(user, input, null);
    const approvalId = await this.approval(user, plan, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'PURCHASE_ORDER');
      if (approvalId) await this.approvals.markUsed(tx, approvalId, docNo);
      return tx.purchaseOrder.create({ data: { ...plan.header, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, lines: { create: plan.lines.map(({ id: _id, ...l }) => l) } } });
    });
    await this.audit.log(user, 'Purchase order', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, amount: saved.amount });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: PoInput) {
    await this.permissions.require(user, MENU, 'edit');
    const before = await this.get(user, id);
    if (before.status !== 'SAVED') throw new BadRequestException(`Purchase order ${before.docNo} is ${before.status === 'CLOSED' ? 'closed; reopen it first' : 'cancelled'}.`);
    const plan = await this.prepare(user, input, before);
    const approvalId = await this.approval(user, plan, input, before);
    await this.prisma.$transaction(async (tx) => {
      if (approvalId) await this.approvals.markUsed(tx, approvalId, before.docNo);
      const keep = new Set(plan.lines.filter((l) => l.id).map((l) => l.id));
      const gone = before.lines.filter((l) => !keep.has(l.id)).map((l) => l.id);
      if (gone.length) await tx.purchaseOrderLine.deleteMany({ where: { id: { in: gone } } });
      for (const l of plan.lines) {
        const { id: lineId, ...data } = l;
        if (lineId) await tx.purchaseOrderLine.update({ where: { id: lineId }, data });
        else await tx.purchaseOrderLine.create({ data: { ...data, orderId: id } });
      }
      await tx.purchaseOrder.update({ where: { id }, data: { ...plan.header, updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Purchase order', String(id), 'UPDATE', { amount: before.amount }, { amount: plan.header.amount });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const o = await this.get(user, id);
    if (o.status === 'CANCELLED') throw new BadRequestException('This purchase order is already cancelled.');
    if (o.purchases.length) throw new BadRequestException(`Purchase order ${o.docNo} is already received in ${o.purchases.map((p) => p.docNo).join(', ')}. Close it instead to drop what is still pending.`);
    await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
    await this.audit.log(user, 'Purchase order', String(id), 'CANCEL', { status: o.status }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  async close(user: SessionUser, id: number, reason?: string, reopen = false) {
    await this.permissions.require(user, MENU, 'edit');
    const o = await this.get(user, id);
    if (reopen) {
      if (o.status !== 'CLOSED') throw new BadRequestException(`Purchase order ${o.docNo} is not closed.`);
      await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'SAVED', closedAt: null, closeReason: null, updatedBy: user.userId } });
    } else {
      if (o.state !== 'OPEN' && o.state !== 'PART_RECEIVED') throw new BadRequestException(`Purchase order ${o.docNo} has nothing pending to close.`);
      if (!String(reason ?? '').trim()) throw new BadRequestException('Give a reason for closing (e.g. supplier cannot supply the rest).');
      await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), closeReason: String(reason).trim(), updatedBy: user.userId } });
    }
    await this.audit.log(user, 'Purchase order', String(id), reopen ? 'REOPEN' : 'CLOSE', { status: o.status }, { status: reopen ? 'SAVED' : 'CLOSED', reason });
    return this.get(user, id);
  }

  /** Products at or below their reorder level (or below minimum stock), with a suggested quantity up to maximum stock. */
  async suggest(user: SessionUser, supplierId?: number) {
    await this.permissions.require(user, MENU, 'view');
    const products = await this.prisma.product.findMany({
      where: { companyId: user.companyId, isActive: true, allowPurchase: true, OR: [{ reorderLevel: { gt: 0 } }, { minStock: { gt: 0 } }] },
      select: { id: true, code: true, name: true, reorderLevel: true, minStock: true, maxStock: true, costRate: true, ptr: true, pts: true, manufacturerId: true },
    });
    const stock = await this.prisma.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId: user.companyId, productId: { in: products.map((p) => p.id) } }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } });
    const pending = await this.prisma.purchaseOrderLine.findMany({ where: { productId: { in: products.map((p) => p.id) }, order: { companyId: user.companyId, status: 'SAVED' } }, select: { id: true, productId: true, qty: true } });
    const got = await this.receivedByLine(this.prisma, pending.map((p) => p.id));
    // Last purchase rate from this supplier (or anyone) for each product
    const last = await this.prisma.purchaseLine.findMany({
      where: { productId: { in: products.map((p) => p.id) }, purchase: { companyId: user.companyId, status: 'SAVED', ...(supplierId ? { supplierId } : {}) } },
      orderBy: [{ purchase: { docDate: 'desc' } }, { id: 'desc' }],
      select: { productId: true, rate: true },
    });
    return products
      .map((p) => {
        const s = stock.find((x) => x.productId === p.id)?._sum;
        const qty = s ? Number(s.qtyIn ?? 0) + Number(s.freeIn ?? 0) - Number(s.qtyOut ?? 0) - Number(s.freeOut ?? 0) : 0;
        const onOrder = pending.filter((x) => x.productId === p.id).reduce((t, x) => t + Math.max(0, Number(x.qty) - (got.get(x.id)?.qty ?? 0)), 0);
        const trigger = Math.max(Number(p.reorderLevel), Number(p.minStock));
        const target = Number(p.maxStock) > 0 ? Number(p.maxStock) : trigger * 2;
        const suggest = q3(Math.max(0, target - qty - onOrder));
        const rate = Number(last.find((x) => x.productId === p.id)?.rate ?? 0) || Number(p.ptr) || Number(p.costRate);
        return { productId: p.id, code: p.code, name: p.name, stock: q3(qty), onOrder: q3(onOrder), reorderLevel: trigger, maxStock: Number(p.maxStock), suggestQty: suggest, rate };
      })
      .filter((p) => p.stock + p.onOrder <= p.reorderLevel && p.suggestQty > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async prepare(user: SessionUser, input: PoInput, before: Awaited<ReturnType<PurchaseOrderService['get']>> | null) {
    const errors: string[] = [];
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    const docDate = day(input?.docDate);
    if (!docDate) errors.push('Order date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Order date must be inside financial year ${year.name}.`);
    const deliveryDate = day(input?.deliveryDate);
    if (deliveryDate === undefined) errors.push('Delivery date looks wrong.');
    else if (deliveryDate && docDate && deliveryDate < docDate) errors.push('Delivery date is before the order date.');
    const supplier = input?.supplierId ? await this.prisma.party.findFirst({ where: { id: Number(input.supplierId), companyId: user.companyId, type: 'SUPPLIER' } }) : null;
    if (!supplier) errors.push('Select a supplier.');
    else if (before && before.purchases.length && supplier.id !== before.supplierId) errors.push('The order is already received; its supplier cannot change.');
    else if (!supplier.isActive) errors.push(`${supplier.name} is inactive.`);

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
      else if (!p.isActive || !p.allowPurchase) errors.push(`${label}: product is not allowed for purchase.`);
      if (l.id && !old) errors.push(`${label}: not a line of this order.`);
      if (old && old.receivedQty > 0 && old.productId !== Number(l.productId)) errors.push(`${label}: already received, so its product cannot change.`);
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      if (old && qty < old.receivedQty - 0.0005) errors.push(`${label}: ${old.receivedQty} already received; the order cannot be less.`);
      if (!(rate > 0)) errors.push(`${label}: rate is required.`);
      if (freeQty < 0 || !(discPct >= 0 && discPct <= 100)) errors.push(`${label}: free quantity / discount out of range.`);
      if (old) seen.add(old.id);
      return { id: old?.id ?? null, lineNo: i + 1, productId: Number(l.productId), qty: D(qty), freeQty: D(freeQty), rate: D(rate), discPct: D(discPct), amount: D(r2(qty * rate * (1 - discPct / 100))) };
    });
    for (const old of before?.lines ?? []) {
      if (!seen.has(old.id) && old.receivedQty > 0) errors.push(`${old.product.name}: already received (${old.receivedQty}); it cannot be removed from the order.`);
    }
    if (errors.length) throw new BadRequestException(errors);
    return {
      header: {
        docDate: docDate!, supplierId: supplier!.id, supplierName: supplier!.name, deliveryDate: deliveryDate ?? null,
        reference: String(input.reference ?? '').trim() || null, remarks: String(input.remarks ?? '').trim() || null,
        amount: D(r2(lines.reduce((s, l) => s + Number(l.amount), 0))),
      },
      lines,
    };
  }
}
