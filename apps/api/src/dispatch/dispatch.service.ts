import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const MENU = 'inventory.dispatch';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const n = (v: unknown) => Number(v ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
type Source = 'SALE' | 'DELIVERY_CHALLAN';
/** Trips whose items still count as "on the way" (an item not delivered goes back to the pending list once the trip closes). */
const LIVE = ['PLANNED', 'LOADED', 'OUT'];

/** A bill or challan on a trip that has not come back cannot be cancelled (take it off the trip first). */
export async function assertNotOnTrip(db: PrismaService | Prisma.TransactionClient, sourceType: Source, sourceId: number, docNo: string) {
  const on = await db.dispatchItem.findFirst({ where: { sourceType, sourceId, dispatch: { status: { in: LIVE } } }, include: { dispatch: { select: { docNo: true, status: true } } } });
  if (on) throw new BadRequestException(`${docNo} is on delivery trip ${on.dispatch.docNo} (${on.dispatch.status.toLowerCase()}). Take it off the trip, or close the trip as not delivered, first.`);
}

export interface DispatchInput {
  docDate: string;
  vehicleNo?: string;
  driverName?: string;
  driverMobile?: string;
  deliveryBy?: string;
  route?: string;
  remarks?: string;
  items: { sourceType: Source; sourceId: number; packages?: number | string }[];
}

interface PendingDoc {
  sourceType: Source; sourceId: number; docNo: string; docDate: Date; partyId: number; partyName: string; address: string;
  area: string; areaId: number | null; rep: string; repId: number | null; amount: number; items: number; units: number;
}

/**
 * Dispatch & logistics (module 36): bills and challans waiting to go out, delivery trips (load sheets) on a vehicle,
 * pick slips by rack / product / invoice, checking and packing, sending out, and delivery acknowledgement.
 */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly seq: DocSequenceService,
  ) {}

  /** Documents already on a live trip, or delivered on a closed one. */
  private async taken(sources: { sourceType: string; sourceId: number }[], excludeDispatchId?: number) {
    if (!sources.length) return new Map<string, string>();
    const items = await this.prisma.dispatchItem.findMany({
      where: {
        OR: sources.map((s) => ({ sourceType: s.sourceType, sourceId: s.sourceId })),
        dispatch: { status: { not: 'CANCELLED' }, ...(excludeDispatchId ? { id: { not: excludeDispatchId } } : {}) },
      },
      include: { dispatch: { select: { docNo: true, status: true } } },
    });
    const map = new Map<string, string>();
    for (const i of items) {
      const live = LIVE.includes(i.dispatch.status);
      if (live || i.status === 'DELIVERED') map.set(`${i.sourceType}:${i.sourceId}`, `${i.dispatch.docNo} (${live ? i.dispatch.status.toLowerCase() : 'delivered'})`);
    }
    return map;
  }

  /** Saved bills (whose goods leave with the bill) and challans not yet sent out or delivered. */
  async pending(user: SessionUser, opts: { from?: string; to?: string; areaId?: number; repId?: number; q?: string }) {
    await this.permissions.require(user, MENU, 'view');
    const c = user.companyId;
    const f = day(opts.from), t = day(opts.to);
    const date = f || t ? { docDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {};
    const party = { ...(opts.areaId ? { areaId: opts.areaId } : {}), ...(opts.repId ? { repId: opts.repId } : {}) };
    const like = opts.q?.trim() ? opts.q.trim() : null;
    const [sales, challans] = await Promise.all([
      this.prisma.sale.findMany({
        where: {
          companyId: c, status: 'SAVED', ...date, ...(Object.keys(party).length ? { customer: party } : {}),
          // Bills made only from challans move no goods: the challan was dispatched instead.
          lines: { some: { dcLineId: null } },
          ...(like ? { OR: [{ docNo: { contains: like, mode: 'insensitive' } }, { customerName: { contains: like, mode: 'insensitive' } }] } : {}),
        },
        include: { customer: { include: { area: true, rep: true } }, lines: { where: { dcLineId: null }, select: { qty: true, freeQty: true } } },
        orderBy: [{ docDate: 'asc' }, { id: 'asc' }],
        take: 1000,
      }),
      this.prisma.deliveryChallan.findMany({
        where: {
          companyId: c, status: 'SAVED', ...date, ...(Object.keys(party).length ? { customer: party } : {}),
          ...(like ? { OR: [{ docNo: { contains: like, mode: 'insensitive' } }, { customerName: { contains: like, mode: 'insensitive' } }] } : {}),
        },
        include: { customer: { include: { area: true, rep: true } }, lines: { select: { qty: true, freeQty: true, rate: true, discPct: true } } },
        orderBy: [{ docDate: 'asc' }, { id: 'asc' }],
        take: 1000,
      }),
    ]);
    const addr = (p: { address1: string | null; address2: string | null; city: string | null }) => [p.address1, p.address2, p.city].filter(Boolean).join(', ');
    const docs: PendingDoc[] = [
      ...sales.map((s) => ({
        sourceType: 'SALE' as Source, sourceId: s.id, docNo: s.docNo, docDate: s.docDate, partyId: s.customerId, partyName: s.customerName, address: addr(s.customer),
        area: s.customer.area?.name ?? '', areaId: s.customer.areaId, rep: s.customer.rep?.name ?? '', repId: s.customer.repId,
        amount: n(s.netAmount), items: s.lines.length, units: q3(s.lines.reduce((x, l) => x + n(l.qty) + n(l.freeQty), 0)),
      })),
      ...challans.map((d) => ({
        sourceType: 'DELIVERY_CHALLAN' as Source, sourceId: d.id, docNo: d.docNo, docDate: d.docDate, partyId: d.customerId, partyName: d.customerName, address: addr(d.customer),
        area: d.customer.area?.name ?? '', areaId: d.customer.areaId, rep: d.customer.rep?.name ?? '', repId: d.customer.repId,
        amount: r2(d.lines.reduce((x, l) => x + n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100), 0)), items: d.lines.length,
        units: q3(d.lines.reduce((x, l) => x + n(l.qty) + n(l.freeQty), 0)),
      })),
    ];
    const busy = await this.taken(docs);
    return docs
      .filter((d) => !busy.has(`${d.sourceType}:${d.sourceId}`))
      .sort((a, b) => a.area.localeCompare(b.area) || a.partyName.localeCompare(b.partyName) || a.docNo.localeCompare(b.docNo));
  }

  async list(user: SessionUser, opts: { status?: string; from?: string; to?: string; q?: string }) {
    await this.permissions.require(user, MENU, 'view');
    const f = day(opts.from), t = day(opts.to);
    const rows = await this.prisma.dispatch.findMany({
      where: {
        companyId: user.companyId,
        ...(opts.status === 'OPEN' ? { status: { in: LIVE } } : opts.status ? { status: opts.status } : {}),
        ...(f || t ? { docDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}),
        ...(opts.q?.trim() ? { OR: [{ docNo: { contains: opts.q.trim(), mode: 'insensitive' } }, { vehicleNo: { contains: opts.q.trim(), mode: 'insensitive' } }, { driverName: { contains: opts.q.trim(), mode: 'insensitive' } }, { route: { contains: opts.q.trim(), mode: 'insensitive' } }] } : {}),
      },
      include: { items: true },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return rows.map(({ items, ...d }) => ({
      ...d, docs: items.length, amount: r2(items.reduce((s, i) => s + n(i.amount), 0)), packages: items.reduce((s, i) => s + i.packages, 0),
      delivered: items.filter((i) => i.status === 'DELIVERED').length, notDelivered: items.filter((i) => i.status === 'NOT_DELIVERED').length,
      collected: r2(items.reduce((s, i) => s + n(i.collected), 0)),
    }));
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const d = await this.prisma.dispatch.findFirst({ where: { id, companyId: user.companyId }, include: { items: { orderBy: { seq: 'asc' } } } });
    if (!d) throw new NotFoundException('Trip not found');
    const parties = await this.prisma.party.findMany({ where: { id: { in: d.items.map((i) => i.partyId) } }, include: { area: true } });
    const items = d.items.map((i) => {
      const p = parties.find((x) => x.id === i.partyId);
      return { ...i, address: p ? [p.address1, p.address2, p.city].filter(Boolean).join(', ') : '', mobile: p?.mobile ?? null, area: p?.area?.name ?? '' };
    });
    return {
      ...d, items,
      totals: { amount: r2(items.reduce((s, i) => s + n(i.amount), 0)), packages: items.reduce((s, i) => s + i.packages, 0), collected: r2(items.reduce((s, i) => s + n(i.collected), 0)) },
    };
  }

  private async prepare(user: SessionUser, input: DispatchInput, existingId: number | null) {
    const errors: string[] = [];
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const docDate = day(input?.docDate);
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);
    const raw = (input?.items ?? []).filter((i) => i && i.sourceId && (i.sourceType === 'SALE' || i.sourceType === 'DELIVERY_CHALLAN'));
    if (!raw.length) errors.push('Add at least one bill or challan to the trip.');
    const seen = new Set<string>();
    for (const i of raw) {
      const k = `${i.sourceType}:${i.sourceId}`;
      if (seen.has(k)) errors.push('The same document is on the trip twice.');
      seen.add(k);
    }
    const [sales, challans] = await Promise.all([
      this.prisma.sale.findMany({ where: { companyId: user.companyId, id: { in: raw.filter((i) => i.sourceType === 'SALE').map((i) => Number(i.sourceId)) } } }),
      this.prisma.deliveryChallan.findMany({ where: { companyId: user.companyId, id: { in: raw.filter((i) => i.sourceType === 'DELIVERY_CHALLAN').map((i) => Number(i.sourceId)) } }, include: { lines: true } }),
    ]);
    const busy = await this.taken(raw.map((i) => ({ sourceType: i.sourceType, sourceId: Number(i.sourceId) })), existingId ?? undefined);
    const items = raw.map((i, idx) => {
      const id = Number(i.sourceId);
      const doc = i.sourceType === 'SALE' ? sales.find((s) => s.id === id) : challans.find((s) => s.id === id);
      if (!doc) { errors.push(`Document ${id} not found.`); return null; }
      if (doc.status !== 'SAVED') errors.push(`${doc.docNo} is cancelled.`);
      const on = busy.get(`${i.sourceType}:${id}`);
      if (on) errors.push(`${doc.docNo} is already on trip ${on}.`);
      const packages = Math.max(0, Math.round(n(i.packages)));
      const amount = i.sourceType === 'SALE'
        ? n((doc as (typeof sales)[number]).netAmount)
        : r2((doc as (typeof challans)[number]).lines.reduce((x, l) => x + n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100), 0));
      return {
        seq: idx + 1, sourceType: i.sourceType, sourceId: id, docNo: doc.docNo, packages, amount: D(amount),
        partyId: 'customerId' in doc ? doc.customerId : 0, partyName: doc.customerName,
      };
    });
    if (errors.length) throw new BadRequestException([...new Set(errors)]);
    return {
      header: {
        docDate: docDate!, vehicleNo: input.vehicleNo?.replace(/[\s-]/g, '').toUpperCase() || null, driverName: input.driverName?.trim() || null,
        driverMobile: input.driverMobile?.trim() || null, deliveryBy: input.deliveryBy?.trim() || null, route: input.route?.trim() || null,
        remarks: input.remarks?.trim() || null,
      },
      items: items as NonNullable<(typeof items)[number]>[],
    };
  }

  async create(user: SessionUser, input: DispatchInput) {
    await this.permissions.require(user, MENU, 'add');
    const p = await this.prepare(user, input, null);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'DISPATCH');
      return tx.dispatch.create({ data: { ...p.header, docNo, companyId: user.companyId, fyId: user.fyId, createdBy: user.userId, items: { create: p.items } } });
    });
    await this.audit.log(user, 'Dispatch', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, docs: p.items.length, vehicle: saved.vehicleNo });
    return this.get(user, saved.id);
  }

  async update(user: SessionUser, id: number, input: DispatchInput) {
    await this.permissions.require(user, MENU, 'edit');
    const before = await this.get(user, id);
    if (before.status !== 'PLANNED') throw new BadRequestException(`Trip ${before.docNo} is ${before.status.toLowerCase()}; only a planned trip can be changed.`);
    const p = await this.prepare(user, input, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.dispatchItem.deleteMany({ where: { dispatchId: id } });
      await tx.dispatch.update({ where: { id }, data: { ...p.header, updatedBy: user.userId, items: { create: p.items } } });
    });
    await this.audit.log(user, 'Dispatch', String(id), 'UPDATE', { docs: before.items.length }, { docs: p.items.length });
    return this.get(user, id);
  }

  /** Checking & packing: every document ticked as checked, with its package count; the trip is then loaded. */
  async load(user: SessionUser, id: number, items: { id: number; checked?: boolean; packages?: number | string }[]) {
    await this.permissions.require(user, MENU, 'edit');
    const d = await this.get(user, id);
    if (d.status !== 'PLANNED' && d.status !== 'LOADED') throw new BadRequestException(`Trip ${d.docNo} is already ${d.status.toLowerCase()}.`);
    const byId = new Map((items ?? []).map((i) => [Number(i.id), i]));
    const missing = d.items.filter((i) => !(byId.get(i.id)?.checked ?? i.checked)).map((i) => i.docNo);
    if (missing.length) throw new BadRequestException(`Tick every document as checked before loading: ${missing.join(', ')}.`);
    await this.prisma.$transaction(async (tx) => {
      for (const i of d.items) {
        const u = byId.get(i.id);
        await tx.dispatchItem.update({ where: { id: i.id }, data: { checked: true, packages: u?.packages !== undefined ? Math.max(0, Math.round(n(u.packages))) : i.packages } });
      }
      await tx.dispatch.update({ where: { id }, data: { status: 'LOADED', loadedAt: new Date(), updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Dispatch', String(id), 'LOAD', { status: d.status }, { status: 'LOADED' });
    return this.get(user, id);
  }

  async send(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'edit');
    const d = await this.get(user, id);
    if (d.status !== 'LOADED') throw new BadRequestException(d.status === 'PLANNED' ? `Check and load trip ${d.docNo} first.` : `Trip ${d.docNo} is ${d.status.toLowerCase()}.`);
    if (!d.vehicleNo) throw new BadRequestException('Enter the vehicle number before sending the trip out.');
    await this.prisma.dispatch.update({ where: { id }, data: { status: 'OUT', dispatchedAt: new Date(), updatedBy: user.userId } });
    await this.audit.log(user, 'Dispatch', String(id), 'SEND', { status: 'LOADED' }, { status: 'OUT' });
    return this.get(user, id);
  }

  /** Delivery acknowledgement per document: delivered (received by, money collected) or not delivered (reason). */
  async deliver(user: SessionUser, id: number, items: { id: number; status: string; receivedBy?: string; collected?: number | string; reason?: string }[]) {
    await this.permissions.require(user, MENU, 'edit');
    const d = await this.get(user, id);
    if (d.status !== 'OUT') throw new BadRequestException(d.status === 'CLOSED' ? `Trip ${d.docNo} is closed.` : `Send trip ${d.docNo} out before recording deliveries.`);
    const errors: string[] = [];
    const upd: { id: number; data: Prisma.DispatchItemUpdateInput }[] = [];
    for (const u of items ?? []) {
      const i = d.items.find((x) => x.id === Number(u.id));
      if (!i) { errors.push(`Item ${u.id} is not on this trip.`); continue; }
      const status = ['PENDING', 'DELIVERED', 'NOT_DELIVERED'].includes(u.status) ? u.status : null;
      if (!status) { errors.push(`${i.docNo}: status must be delivered or not delivered.`); continue; }
      const collected = r2(n(u.collected));
      if (collected < 0) errors.push(`${i.docNo}: amount collected cannot be negative.`);
      if (status === 'NOT_DELIVERED' && !u.reason?.trim()) errors.push(`${i.docNo}: give the reason it was not delivered.`);
      if (status === 'NOT_DELIVERED' && collected > 0) errors.push(`${i.docNo}: nothing can be collected on an undelivered document.`);
      upd.push({
        id: i.id,
        data: {
          status, collected: D(status === 'DELIVERED' ? collected : 0), receivedBy: status === 'DELIVERED' ? u.receivedBy?.trim() || null : null,
          reason: status === 'NOT_DELIVERED' ? u.reason?.trim() || null : null, deliveredAt: status === 'PENDING' ? null : i.deliveredAt ?? new Date(),
        },
      });
    }
    if (errors.length) throw new BadRequestException(errors);
    await this.prisma.$transaction(upd.map((x) => this.prisma.dispatchItem.update({ where: { id: x.id }, data: x.data })));
    await this.audit.log(user, 'Dispatch', String(id), 'DELIVERY', undefined, { updated: upd.length });
    return this.get(user, id);
  }

  /** Trip back: every document must be marked delivered or not delivered. Undelivered ones go back to the pending list. */
  async close(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'edit');
    const d = await this.get(user, id);
    if (d.status !== 'OUT') throw new BadRequestException(`Trip ${d.docNo} is ${d.status.toLowerCase()}; only a trip that is out can be closed.`);
    const open = d.items.filter((i) => i.status === 'PENDING').map((i) => i.docNo);
    if (open.length) throw new BadRequestException(`Mark these as delivered or not delivered first: ${open.join(', ')}.`);
    await this.prisma.dispatch.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), updatedBy: user.userId } });
    await this.audit.log(user, 'Dispatch', String(id), 'CLOSE', { status: 'OUT' }, { status: 'CLOSED', collected: d.totals.collected });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const d = await this.get(user, id);
    if (d.status !== 'PLANNED' && d.status !== 'LOADED') throw new BadRequestException(`Trip ${d.docNo} is ${d.status.toLowerCase()}; only a trip that has not left can be cancelled.`);
    await this.prisma.dispatch.update({ where: { id }, data: { status: 'CANCELLED', updatedBy: user.userId } });
    await this.audit.log(user, 'Dispatch', String(id), 'CANCEL', { status: d.status }, { status: 'CANCELLED' });
    return this.get(user, id);
  }

  /**
   * Pick slip: what to take off the shelves for a trip (or chosen documents), grouped by rack, product or document.
   * Bill lines made from challans are left out (those goods already left).
   */
  async pickSlip(user: SessionUser, opts: { dispatchId?: number; docs?: string; by?: string }) {
    await this.permissions.require(user, MENU, 'view');
    let sources: { sourceType: string; sourceId: number }[] = [];
    let trip: { docNo: string; vehicleNo: string | null; docDate: Date } | null = null;
    if (opts.dispatchId) {
      const d = await this.get(user, opts.dispatchId);
      trip = { docNo: d.docNo, vehicleNo: d.vehicleNo, docDate: d.docDate };
      sources = d.items.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId }));
    } else {
      sources = String(opts.docs ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
        const [t, id] = s.split(':');
        return { sourceType: t === 'DC' || t === 'DELIVERY_CHALLAN' ? 'DELIVERY_CHALLAN' : 'SALE', sourceId: Number(id) };
      }).filter((s) => s.sourceId > 0);
    }
    if (!sources.length) throw new BadRequestException('Choose the bills or challans for the pick slip.');
    const saleIds = sources.filter((s) => s.sourceType === 'SALE').map((s) => s.sourceId);
    const dcIds = sources.filter((s) => s.sourceType === 'DELIVERY_CHALLAN').map((s) => s.sourceId);
    const [saleLines, dcLines] = await Promise.all([
      this.prisma.saleLine.findMany({ where: { saleId: { in: saleIds }, dcLineId: null, sale: { companyId: user.companyId, status: 'SAVED' } }, include: { sale: { select: { docNo: true, customerName: true } }, product: { select: { code: true, name: true, rackNo: true, uom: true } }, batch: true } }),
      this.prisma.deliveryChallanLine.findMany({ where: { challanId: { in: dcIds }, challan: { companyId: user.companyId, status: 'SAVED' } }, include: { challan: { select: { docNo: true, customerName: true } }, product: { select: { code: true, name: true, rackNo: true, uom: true } }, batch: true } }),
    ]);
    const lines = [
      ...saleLines.map((l) => ({ doc: l.sale.docNo, party: l.sale.customerName, product: l.product, batch: l.batch, qty: n(l.qty), free: n(l.freeQty) })),
      ...dcLines.map((l) => ({ doc: l.challan.docNo, party: l.challan.customerName, product: l.product, batch: l.batch, qty: n(l.qty), free: n(l.freeQty) })),
    ];
    const by = opts.by === 'document' ? 'document' : opts.by === 'product' ? 'product' : 'rack';
    if (by === 'document') {
      const rows = lines
        .map((l) => ({ group: `${l.doc} · ${l.party}`, rack: l.product.rackNo ?? '', code: l.product.code, product: l.product.name, uom: l.product.uom, batchNo: l.batch.batchNo, expiryDate: l.batch.expiryDate, qty: q3(l.qty), free: q3(l.free), total: q3(l.qty + l.free), docs: l.doc }))
        .sort((a, b) => a.group.localeCompare(b.group) || a.rack.localeCompare(b.rack) || a.product.localeCompare(b.product));
      return { by, trip, documents: sources.length, rows };
    }
    // Rack / product: one line per product and batch with the documents it goes to.
    const m = new Map<string, { group: string; rack: string; code: string; product: string; uom: string; batchNo: string; expiryDate: Date | null; qty: number; free: number; total: number; docs: Set<string> }>();
    for (const l of lines) {
      const k = `${l.product.code}|${l.batch.id}`;
      const r = m.get(k) ?? { group: by === 'rack' ? l.product.rackNo || 'No rack' : l.product.name, rack: l.product.rackNo ?? '', code: l.product.code, product: l.product.name, uom: l.product.uom, batchNo: l.batch.batchNo, expiryDate: l.batch.expiryDate, qty: 0, free: 0, total: 0, docs: new Set<string>() };
      r.qty = q3(r.qty + l.qty);
      r.free = q3(r.free + l.free);
      r.total = q3(r.qty + r.free);
      r.docs.add(l.doc);
      m.set(k, r);
    }
    const rows = [...m.values()]
      .map((r) => ({ ...r, docs: [...r.docs].join(', ') }))
      .sort((a, b) => (by === 'rack' ? a.rack.localeCompare(b.rack) || a.group.localeCompare(b.group) : 0) || a.product.localeCompare(b.product) || a.batchNo.localeCompare(b.batchNo));
    return { by, trip, documents: sources.length, rows };
  }
}

@Controller('dispatch')
export class DispatchController {
  constructor(private readonly dispatch: DispatchService) {}

  @Get('pending')
  pending(@CurrentUser() user: SessionUser, @Query('from') from?: string, @Query('to') to?: string, @Query('areaId') areaId?: string, @Query('repId') repId?: string, @Query('q') q?: string) {
    return this.dispatch.pending(user, { from, to, areaId: areaId ? Number(areaId) : undefined, repId: repId ? Number(repId) : undefined, q });
  }

  @Get('pick-slip')
  pickSlip(@CurrentUser() user: SessionUser, @Query('dispatchId') dispatchId?: string, @Query('docs') docs?: string, @Query('by') by?: string) {
    return this.dispatch.pickSlip(user, { dispatchId: dispatchId ? Number(dispatchId) : undefined, docs, by });
  }

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('status') status?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('q') q?: string) {
    return this.dispatch.list(user, { status, from, to, q });
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.dispatch.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: DispatchInput) {
    return this.dispatch.create(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: DispatchInput) {
    return this.dispatch.update(user, id, body);
  }

  @Post(':id/load')
  load(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { items: { id: number; checked?: boolean; packages?: number }[] }) {
    return this.dispatch.load(user, id, body?.items ?? []);
  }

  @Post(':id/send')
  send(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.dispatch.send(user, id);
  }

  @Post(':id/deliver')
  deliver(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { items: { id: number; status: string; receivedBy?: string; collected?: number; reason?: string }[] }) {
    return this.dispatch.deliver(user, id, body?.items ?? []);
  }

  @Post(':id/close')
  close(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.dispatch.close(user, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.dispatch.cancel(user, id);
  }
}
