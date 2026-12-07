import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PeriodService } from '../common/period.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { SALEABLE, StockService } from './stock.service';

const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const TRANSFER_MENU = 'inventory.stockTransfer';
const COUNT_MENU = 'inventory.stockCount';
const KINDS = ['COUNT', 'ADJUSTMENT', 'WRITE_OFF'] as const;
type CountKind = (typeof KINDS)[number];
const KIND_LABEL: Record<CountKind, string> = { COUNT: 'Stock count', ADJUSTMENT: 'Stock adjustment', WRITE_OFF: 'Write-off' };

export interface TransferInput {
  docDate: string;
  fromGodownId: number;
  toGodownId: number;
  reason?: string;
  remarks?: string;
  lines: { productId: number; batchId: number; qty: number | string }[];
}

export interface CountInput {
  kind?: string;
  docDate: string;
  godownId?: number | null;
  reason?: string;
  remarks?: string;
  /** COUNT: countedQty (blank = not counted). ADJUSTMENT: diffQty (+ found / − missing). WRITE_OFF: qty to destroy. */
  lines: { productId: number; batchId: number; countedQty?: number | string | null; diffQty?: number | string; qty?: number | string; note?: string }[];
}

/** Godown transfers (module 19), stock counts / adjustments / write-offs (modules 18 and 20). */
@Injectable()
export class StockDocsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly seq: DocSequenceService,
    private readonly stock: StockService,
    private readonly period: PeriodService,
  ) {}

  // ───────────── shared ─────────────

  private async loadLines(companyId: number, raw: { productId: number; batchId: number }[], errors: string[]) {
    const [products, batches] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId, id: { in: raw.map((l) => Number(l.productId)).filter(Boolean) } } }),
      this.prisma.batch.findMany({ where: { id: { in: raw.map((l) => Number(l.batchId)).filter(Boolean) }, product: { companyId } } }),
    ]);
    return raw.map((l, i) => {
      const p = products.find((x) => x.id === Number(l.productId));
      const b = batches.find((x) => x.id === Number(l.batchId));
      const label = `Line ${i + 1}${p ? ` (${p.name})` : ''}`;
      if (!p) errors.push(`${label}: product not found.`);
      if (!b || (p && b.productId !== p.id)) errors.push(`${label}: choose a batch.`);
      return { label, product: p!, batch: b! };
    });
  }

  /** Stock per batch in one godown as of a day (units incl. free). */
  private async qtyAsOf(db: Prisma.TransactionClient | PrismaService, companyId: number, godownId: number, batchIds: number[], asOf: Date) {
    const where = await this.stock.godownWhere(db, companyId, godownId);
    const rows = await db.stockMovement.groupBy({
      by: ['batchId'],
      where: { AND: [{ companyId, batchId: { in: batchIds }, date: { lte: asOf } }, where] },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const map = new Map<number, number>(batchIds.map((id) => [id, 0]));
    for (const r of rows) map.set(r.batchId, r3(Number(r._sum.qtyIn ?? 0) + Number(r._sum.freeIn ?? 0) - Number(r._sum.qtyOut ?? 0) - Number(r._sum.freeOut ?? 0)));
    return map;
  }

  // ───────────── transfers ─────────────

  async listTransfers(user: SessionUser, q?: string, from?: string, to?: string) {
    await this.permissions.require(user, TRANSFER_MENU, 'view');
    const f = day(from), t = day(to);
    const rows = await this.prisma.stockTransfer.findMany({
      where: {
        companyId: user.companyId, fyId: user.fyId,
        ...(f || t ? { docDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}),
        ...(q ? { OR: [{ docNo: { contains: q, mode: 'insensitive' } }, { reason: { contains: q, mode: 'insensitive' } }] } : {}),
      },
      include: { fromGodown: true, toGodown: true, lines: { include: { batch: true } } },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id, docNo: r.docNo, docDate: r.docDate, status: r.status, reason: r.reason,
      fromGodown: r.fromGodown.name, toGodown: r.toGodown.name, items: r.lines.length,
      qty: r3(r.lines.reduce((s, l) => s + Number(l.qty), 0)),
      value: r2(r.lines.reduce((s, l) => s + Number(l.qty) * Number(l.batch.costRate), 0)),
    }));
  }

  async getTransfer(user: SessionUser, id: number) {
    await this.permissions.require(user, TRANSFER_MENU, 'view');
    const t = await this.prisma.stockTransfer.findFirst({
      where: { id, companyId: user.companyId },
      include: { fromGodown: true, toGodown: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { code: true, name: true } }, batch: true } } },
    });
    if (!t) throw new NotFoundException('Transfer not found');
    return t;
  }

  async createTransfer(user: SessionUser, input: TransferInput) {
    await this.permissions.require(user, TRANSFER_MENU, 'add');
    const errors: string[] = [];
    const docDate = day(input?.docDate);
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);
    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    const fromG = await this.stock.resolveGodown(this.prisma, user.companyId, input?.fromGodownId);
    const toG = await this.stock.resolveGodown(this.prisma, user.companyId, input?.toGodownId);
    if (!input?.fromGodownId || !input?.toGodownId) errors.push('Choose the godown to move from and the godown to move to.');
    else if (fromG.id === toG.id) errors.push('"From" and "To" godown must be different.');
    const raw = (input?.lines ?? []).filter((l) => l && l.productId && num(l.qty) !== 0);
    if (!raw.length) errors.push('Enter at least one item to move.');
    const lines = (await this.loadLines(user.companyId, raw, errors)).map((x, i) => {
      const qty = r3(num(raw[i].qty));
      if (!(qty > 0)) errors.push(`${x.label}: quantity must be more than zero.`);
      return { ...x, qty };
    });
    // Enough stock in the "from" godown on that day and today
    if (docDate && !errors.length) {
      const need = new Map<number, number>();
      for (const l of lines) need.set(l.batch.id, (need.get(l.batch.id) ?? 0) + l.qty);
      const have = await this.qtyAsOf(this.prisma, user.companyId, fromG.id, [...need.keys()], docDate);
      for (const [b, want] of need) {
        const l = lines.find((x) => x.batch.id === b)!;
        if (want > (have.get(b) ?? 0) + 1e-9) errors.push(`${l.product.name} batch ${l.batch.batchNo}: only ${have.get(b) ?? 0} in ${fromG.name}, transfer needs ${want}.`);
      }
    }
    if (errors.length) throw new BadRequestException(errors);
    const [fromMove, toMove] = await Promise.all([
      this.stock.movementGodownId(this.prisma, user.companyId, fromG.id),
      this.stock.movementGodownId(this.prisma, user.companyId, toG.id),
    ]);

    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'TRANSFER');
      const doc = await tx.stockTransfer.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, docNo, docDate: docDate!, fromGodownId: fromG.id, toGodownId: toG.id,
          reason: input.reason?.trim() || null, remarks: input.remarks?.trim() || null, createdBy: user.userId,
        },
      });
      let n = 0;
      for (const l of lines) {
        const line = await tx.stockTransferLine.create({ data: { transferId: doc.id, lineNo: ++n, productId: l.product.id, batchId: l.batch.id, qty: D(l.qty) } });
        const value = D(r2(Number(l.batch.costRate) * l.qty));
        const base = { companyId: user.companyId, fyId: user.fyId, date: docDate!, productId: l.product.id, batchId: l.batch.id, value, sourceType: 'TRANSFER', sourceId: doc.id, sourceLine: line.id };
        await tx.stockMovement.create({ data: { ...base, godownId: fromMove, qtyOut: D(l.qty) } });
        await tx.stockMovement.create({ data: { ...base, godownId: toMove, qtyIn: D(l.qty) } });
      }
      await this.stock.assertNonNegative(tx, user.companyId, lines.map((l) => l.batch.id));
      return doc;
    });
    await this.audit.log(user, 'Stock transfer', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, from: fromG.name, to: toG.name });
    return this.getTransfer(user, saved.id);
  }

  async cancelTransfer(user: SessionUser, id: number) {
    await this.permissions.require(user, TRANSFER_MENU, 'delete');
    const t = await this.getTransfer(user, id);
    if (t.status === 'CANCELLED') throw new BadRequestException('This transfer is already cancelled.');
    await this.period.assertOpen(t.fyId, t.docDate);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'TRANSFER', id);
      // The goods must still be in the godown they were moved to.
      await this.stock.assertNonNegative(tx, user.companyId, t.lines.map((l) => l.batchId));
      await tx.stockTransfer.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Stock transfer', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED' });
    return this.getTransfer(user, id);
  }

  /** Saleable stock that has expired (or expires within `days`), per godown — to move to the damage godown. */
  async expiryCandidates(user: SessionUser, days = 0, godownId?: number) {
    await this.permissions.require(user, TRANSFER_MENU, 'view');
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const upto = new Date(today.getTime() + Math.max(0, days) * 86400000);
    const where: Prisma.StockMovementWhereInput = godownId ? await this.stock.godownWhere(this.prisma, user.companyId, godownId) : SALEABLE;
    const rows = await this.prisma.stockMovement.groupBy({
      by: ['batchId', 'godownId'],
      where: { AND: [{ companyId: user.companyId, batch: { expiryDate: { lte: upto } } }, where] },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const def = await this.stock.defaultGodown(this.prisma, user.companyId);
    const merged = new Map<string, { batchId: number; godownId: number; qty: number }>();
    for (const r of rows) {
      const g = r.godownId ?? def.id;
      const k = `${r.batchId}:${g}`;
      const cur = merged.get(k) ?? { batchId: r.batchId, godownId: g, qty: 0 };
      cur.qty = r3(cur.qty + Number(r._sum.qtyIn ?? 0) + Number(r._sum.freeIn ?? 0) - Number(r._sum.qtyOut ?? 0) - Number(r._sum.freeOut ?? 0));
      merged.set(k, cur);
    }
    const list = [...merged.values()].filter((r) => r.qty > 1e-9);
    const [batches, godowns] = await Promise.all([
      this.prisma.batch.findMany({ where: { id: { in: list.map((r) => r.batchId) } }, include: { product: { select: { id: true, code: true, name: true } } } }),
      this.prisma.godown.findMany({ where: { companyId: user.companyId } }),
    ]);
    return list
      .map((r) => {
        const b = batches.find((x) => x.id === r.batchId)!;
        const g = godowns.find((x) => x.id === r.godownId)!;
        return {
          godownId: g.id, godown: g.name, productId: b.product.id, productCode: b.product.code, productName: b.product.name,
          batchId: b.id, batchNo: b.batchNo, expiryDate: b.expiryDate, expired: !!b.expiryDate && b.expiryDate <= today,
          qty: r.qty, costRate: Number(b.costRate), value: r2(r.qty * Number(b.costRate)),
        };
      })
      .sort((a, b) => (a.expiryDate?.getTime() ?? 0) - (b.expiryDate?.getTime() ?? 0) || a.productName.localeCompare(b.productName));
  }

  // ───────────── stock counts, adjustments, write-offs ─────────────

  async listCounts(user: SessionUser, kind?: string, status?: string, from?: string, to?: string) {
    await this.permissions.require(user, COUNT_MENU, 'view');
    const f = day(from), t = day(to);
    const rows = await this.prisma.stockCount.findMany({
      where: {
        companyId: user.companyId, fyId: user.fyId,
        ...(kind ? { kind } : {}), ...(status ? { status } : {}),
        ...(f || t ? { docDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}),
      },
      include: { godown: true, lines: true },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return rows.map((r) => {
      const counted = r.lines.filter((l) => r.kind !== 'COUNT' || l.countedQty != null);
      return {
        id: r.id, docNo: r.docNo, docDate: r.docDate, kind: r.kind, status: r.status, reason: r.reason, godown: r.godown?.name ?? '',
        items: r.lines.length, counted: counted.length,
        excess: r2(r.lines.reduce((s, l) => s + Math.max(0, Number(l.diffQty)) * Number(l.costRate), 0)),
        shortage: r2(r.lines.reduce((s, l) => s + Math.max(0, -Number(l.diffQty)) * Number(l.costRate), 0)),
      };
    });
  }

  async getCount(user: SessionUser, id: number) {
    await this.permissions.require(user, COUNT_MENU, 'view');
    const c = await this.prisma.stockCount.findFirst({
      where: { id, companyId: user.companyId },
      include: { godown: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { code: true, name: true } }, batch: true } } },
    });
    if (!c) throw new NotFoundException('Stock count not found');
    return c;
  }

  /**
   * Count sheet: every batch with stock in the godown on the day (optionally one category / manufacturer),
   * for the user to fill in what was actually found.
   */
  async countSheet(user: SessionUser, godownId?: number, date?: string, categoryId?: number, manufacturerId?: number) {
    await this.permissions.require(user, COUNT_MENU, 'view');
    const g = await this.stock.resolveGodown(this.prisma, user.companyId, godownId);
    const asOf = day(date) ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const where = await this.stock.godownWhere(this.prisma, user.companyId, g.id);
    const rows = await this.prisma.stockMovement.groupBy({
      by: ['batchId'],
      where: {
        AND: [
          { companyId: user.companyId, date: { lte: asOf }, product: { ...(categoryId ? { categoryId } : {}), ...(manufacturerId ? { manufacturerId } : {}) } },
          where,
        ],
      },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const qty = new Map(rows.map((r) => [r.batchId, r3(Number(r._sum.qtyIn ?? 0) + Number(r._sum.freeIn ?? 0) - Number(r._sum.qtyOut ?? 0) - Number(r._sum.freeOut ?? 0))]));
    const ids = [...qty.entries()].filter(([, q]) => Math.abs(q) > 1e-9).map(([id]) => id);
    const batches = await this.prisma.batch.findMany({ where: { id: { in: ids } }, include: { product: { select: { id: true, code: true, name: true } } } });
    return {
      godown: { id: g.id, name: g.name },
      asOf,
      lines: batches
        .map((b) => ({
          productId: b.product.id, productCode: b.product.code, productName: b.product.name, batchId: b.id, batchNo: b.batchNo,
          expiryDate: b.expiryDate, systemQty: qty.get(b.id) ?? 0, costRate: Number(b.costRate),
        }))
        .sort((a, b) => a.productName.localeCompare(b.productName) || a.batchNo.localeCompare(b.batchNo)),
    };
  }

  private async prepareCount(user: SessionUser, input: CountInput) {
    const errors: string[] = [];
    const kind = (KINDS as readonly string[]).includes(String(input?.kind ?? 'COUNT')) ? (String(input?.kind ?? 'COUNT') as CountKind) : null;
    if (!kind) errors.push('Kind must be COUNT, ADJUSTMENT or WRITE_OFF.');
    const docDate = day(input?.docDate);
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);
    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    // A write-off destroys expired / damaged goods: from the damage godown unless another is chosen.
    const godown = kind === 'WRITE_OFF' && !input?.godownId
      ? await this.stock.damageGodown(this.prisma, user.companyId)
      : await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    if (kind !== 'COUNT' && !input?.reason?.trim()) errors.push('Enter the reason for the adjustment / write-off.');
    const raw = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!raw.length) errors.push('Add at least one item.');
    const seen = new Set<number>();
    const loaded = await this.loadLines(user.companyId, raw, errors);
    const lines = loaded.map((x, i) => {
      const l = raw[i];
      if (x.batch && seen.has(x.batch.id)) errors.push(`${x.label}: batch ${x.batch.batchNo} is listed twice.`);
      if (x.batch) seen.add(x.batch.id);
      let countedQty: number | null = null;
      let diffQty = 0;
      if (kind === 'COUNT') {
        countedQty = l.countedQty === '' || l.countedQty == null ? null : r3(Number(l.countedQty));
        if (countedQty != null && !(countedQty >= 0)) errors.push(`${x.label}: counted quantity cannot be negative.`);
      } else if (kind === 'ADJUSTMENT') {
        diffQty = r3(num(l.diffQty));
        if (!diffQty) errors.push(`${x.label}: enter the quantity to add (+) or remove (−).`);
      } else if (kind === 'WRITE_OFF') {
        const q = r3(num(l.qty ?? (l.diffQty != null ? -num(l.diffQty) : 0)));
        if (!(q > 0)) errors.push(`${x.label}: enter the quantity written off.`);
        diffQty = -q;
      }
      return { ...x, countedQty, diffQty, note: l.note?.trim() || null };
    });
    if (errors.length) throw new BadRequestException(errors);
    return { kind: kind!, docDate: docDate!, godown, lines, reason: input.reason?.trim() || null, remarks: input.remarks?.trim() || null };
  }

  /** Saves a draft (nothing changes in stock until it is posted). */
  async createCount(user: SessionUser, input: CountInput) {
    await this.permissions.require(user, COUNT_MENU, 'add');
    const p = await this.prepareCount(user, input);
    const sys = await this.qtyAsOf(this.prisma, user.companyId, p.godown.id, p.lines.map((l) => l.batch.id), p.docDate);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'STOCK_COUNT');
      return tx.stockCount.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, docNo, docDate: p.docDate, godownId: p.godown.id, kind: p.kind,
          reason: p.reason, remarks: p.remarks, createdBy: user.userId,
          lines: { create: p.lines.map((l, i) => this.lineData(i, l, sys.get(l.batch.id) ?? 0, p.kind)) },
        },
      });
    });
    await this.audit.log(user, KIND_LABEL[p.kind], String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, godown: p.godown.name });
    return this.getCount(user, saved.id);
  }

  async updateCount(user: SessionUser, id: number, input: CountInput) {
    await this.permissions.require(user, COUNT_MENU, 'edit');
    const before = await this.getCount(user, id);
    if (before.status !== 'DRAFT') throw new BadRequestException(`Only a draft can be changed; this one is ${before.status.toLowerCase()}.`);
    const p = await this.prepareCount(user, { ...input, kind: before.kind });
    const sys = await this.qtyAsOf(this.prisma, user.companyId, p.godown.id, p.lines.map((l) => l.batch.id), p.docDate);
    await this.prisma.$transaction(async (tx) => {
      await tx.stockCountLine.deleteMany({ where: { countId: id } });
      await tx.stockCount.update({
        where: { id },
        data: {
          docDate: p.docDate, godownId: p.godown.id, reason: p.reason, remarks: p.remarks, updatedBy: user.userId,
          lines: { create: p.lines.map((l, i) => this.lineData(i, l, sys.get(l.batch.id) ?? 0, p.kind)) },
        },
      });
    });
    await this.audit.log(user, KIND_LABEL[p.kind], String(id), 'UPDATE', { items: before.lines.length }, { items: p.lines.length });
    return this.getCount(user, id);
  }

  private lineData(i: number, l: { product: { id: number }; batch: { id: number; costRate: Prisma.Decimal }; countedQty: number | null; diffQty: number; note: string | null }, systemQty: number, kind: CountKind) {
    const diff = kind === 'COUNT' ? (l.countedQty == null ? 0 : r3(l.countedQty - systemQty)) : l.diffQty;
    return {
      lineNo: i + 1, productId: l.product.id, batchId: l.batch.id, systemQty: D(systemQty),
      countedQty: l.countedQty == null ? null : D(l.countedQty), diffQty: D(diff), costRate: l.batch.costRate, note: l.note,
    };
  }

  /** Posts the differences to stock: excess comes in, shortage / write-off goes out (at cost). */
  async postCount(user: SessionUser, id: number) {
    await this.permissions.require(user, COUNT_MENU, 'edit');
    const c = await this.getCount(user, id);
    if (c.status !== 'DRAFT') throw new BadRequestException(`This ${KIND_LABEL[c.kind as CountKind].toLowerCase()} is already ${c.status.toLowerCase()}.`);
    await this.period.assertOpen(c.fyId, c.docDate);
    const godownId = c.godownId!;
    const move = await this.stock.movementGodownId(this.prisma, user.companyId, godownId);
    await this.prisma.$transaction(async (tx) => {
      // Book stock is taken again at posting, so sales made after the sheet was printed are not counted as shortage.
      const sys = await this.qtyAsOf(tx, user.companyId, godownId, c.lines.map((l) => l.batchId), c.docDate);
      for (const l of c.lines) {
        const systemQty = sys.get(l.batchId) ?? 0;
        const diff = c.kind === 'COUNT' ? (l.countedQty == null ? 0 : r3(Number(l.countedQty) - systemQty)) : Number(l.diffQty);
        await tx.stockCountLine.update({ where: { id: l.id }, data: { systemQty: D(systemQty), diffQty: D(diff) } });
        if (Math.abs(diff) < 1e-9) continue;
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId, fyId: c.fyId, date: c.docDate, productId: l.productId, batchId: l.batchId, godownId: move,
            ...(diff > 0 ? { qtyIn: D(diff) } : { qtyOut: D(-diff) }),
            value: D(r2(Math.abs(diff) * Number(l.costRate))), sourceType: 'STOCK_COUNT', sourceId: id, sourceLine: l.id,
          },
        });
      }
      await this.stock.assertNonNegative(tx, user.companyId, c.lines.map((l) => l.batchId));
      await tx.stockCount.update({ where: { id }, data: { status: 'POSTED', postedAt: new Date(), updatedBy: user.userId } });
    });
    await this.audit.log(user, KIND_LABEL[c.kind as CountKind], String(id), 'POST', { status: 'DRAFT' }, { status: 'POSTED' });
    return this.getCount(user, id);
  }

  async cancelCount(user: SessionUser, id: number) {
    await this.permissions.require(user, COUNT_MENU, 'delete');
    const c = await this.getCount(user, id);
    if (c.status === 'CANCELLED') throw new BadRequestException('Already cancelled.');
    if (c.status === 'POSTED') await this.period.assertOpen(c.fyId, c.docDate);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'STOCK_COUNT', id);
      await this.stock.assertNonNegative(tx, user.companyId, c.lines.map((l) => l.batchId));
      await tx.stockCount.update({ where: { id }, data: { status: 'CANCELLED', updatedBy: user.userId } });
    });
    await this.audit.log(user, KIND_LABEL[c.kind as CountKind], String(id), 'CANCEL', { status: c.status }, { status: 'CANCELLED' });
    return this.getCount(user, id);
  }
}

@Controller('stock-transfers')
export class StockTransferController {
  constructor(private readonly docs: StockDocsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.docs.listTransfers(user, q, from, to);
  }

  @Get('expiry-candidates')
  expiry(@CurrentUser() user: SessionUser, @Query('days') days?: string, @Query('godownId') godownId?: string) {
    return this.docs.expiryCandidates(user, Number(days) || 0, godownId ? Number(godownId) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.docs.getTransfer(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: TransferInput) {
    return this.docs.createTransfer(user, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.docs.cancelTransfer(user, id);
  }
}

@Controller('stock-counts')
export class StockCountController {
  constructor(private readonly docs: StockDocsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('kind') kind?: string, @Query('status') status?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.docs.listCounts(user, kind, status, from, to);
  }

  @Get('sheet')
  sheet(
    @CurrentUser() user: SessionUser,
    @Query('godownId') godownId?: string,
    @Query('date') date?: string,
    @Query('categoryId') categoryId?: string,
    @Query('manufacturerId') manufacturerId?: string,
  ) {
    return this.docs.countSheet(user, godownId ? Number(godownId) : undefined, date, categoryId ? Number(categoryId) : undefined, manufacturerId ? Number(manufacturerId) : undefined);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.docs.getCount(user, id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() body: CountInput) {
    return this.docs.createCount(user, body);
  }

  @Put(':id')
  update(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: CountInput) {
    return this.docs.updateCount(user, id, body);
  }

  @Post(':id/post')
  post(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.docs.postCount(user, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.docs.cancelCount(user, id);
  }
}
