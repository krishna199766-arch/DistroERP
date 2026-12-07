import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { DocSequenceService } from '../common/doc-sequence.service';
import { PeriodService } from '../common/period.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { StockService } from '../stock/stock.service';

const BOM_MENU = 'master.bom';
const MENU = 'inventory.production';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const n = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export interface BomInput {
  code?: string; name: string; productId: number; outputQty: number | string; labourCost?: number | string; overheadCost?: number | string;
  qcRequired?: boolean; isActive?: boolean; remarks?: string; lines: { productId: number; qty: number | string; scrapPct?: number | string }[];
}
export interface PlanInput { docDate: string; bomId: number; plannedQty: number | string; godownId?: number | null; remarks?: string }
export interface CompleteInput {
  producedQty: number | string; rejectedQty?: number | string; batchNo: string; expiryDate?: string | null; mfgDate?: string | null;
  mrp?: number | string; saleRate?: number | string; labourCost?: number | string; overheadCost?: number | string; qcNote?: string;
  /** Actual consumption, batch by batch. Empty = the standard quantity, earliest expiry first. */
  lines?: { productId: number; batchId: number; actualQty: number | string }[];
}

/**
 * Production, BOM & QC (module 29). A BOM says what one run of a finished product uses. A production run is planned
 * from it, then completed with what was really used (batch-wise), the quantity made, the quantity that failed QC
 * (it goes to the damage godown) and the new finished batch. Materials leave stock at cost; the finished batch
 * comes in at material + labour + overhead cost per unit. Standard vs actual consumption gives the variance.
 */
@Injectable()
export class ProductionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly seq: DocSequenceService,
    private readonly period: PeriodService,
    private readonly stock: StockService,
  ) {}

  // ───────────── BOM ─────────────

  async boms(user: SessionUser, q?: string) {
    await this.permissions.require(user, BOM_MENU, 'view');
    const rows = await this.prisma.bom.findMany({
      where: { companyId: user.companyId, ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }, { product: { name: { contains: q, mode: 'insensitive' } } }] } : {}) },
      include: { product: { select: { id: true, code: true, name: true, uom: true } }, lines: true },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ lines, ...b }) => ({ ...b, items: lines.length }));
  }

  async bom(user: SessionUser, id: number) {
    await this.permissions.require(user, BOM_MENU, 'view');
    const b = await this.prisma.bom.findFirst({
      where: { id, companyId: user.companyId },
      include: { product: { select: { id: true, code: true, name: true, uom: true } }, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { id: true, code: true, name: true, uom: true, costRate: true } } } } },
    });
    if (!b) throw new NotFoundException('BOM not found');
    // Standard cost of one run at today's average batch cost (or the product's cost rate).
    const costs = await this.avgCost(user.companyId, b.lines.map((l) => l.productId));
    const material = r2(b.lines.reduce((s, l) => s + n(l.qty) * (1 + n(l.scrapPct) / 100) * (costs.get(l.productId) || n(l.product.costRate)), 0));
    const total = r2(material + n(b.labourCost) + n(b.overheadCost));
    return { ...b, standard: { material, total, perUnit: n(b.outputQty) ? r4(total / n(b.outputQty)) : 0 } };
  }

  private async avgCost(companyId: number, productIds: number[]) {
    const rows = await this.prisma.stockMovement.groupBy({
      by: ['productId'], where: { companyId, productId: { in: productIds }, qtyIn: { gt: 0 } }, _sum: { qtyIn: true, freeIn: true, value: true },
    });
    return new Map(rows.map((r) => [r.productId, n(r._sum.qtyIn) + n(r._sum.freeIn) > 0 ? n(r._sum.value) / (n(r._sum.qtyIn) + n(r._sum.freeIn)) : 0]));
  }

  private async checkBom(user: SessionUser, input: BomInput, id: number | null) {
    const errors: string[] = [];
    const product = await this.prisma.product.findFirst({ where: { id: Number(input?.productId), companyId: user.companyId } });
    if (!product) errors.push('Choose the finished product.');
    if (!input?.name?.trim()) errors.push('Name is required.');
    const out = q3(n(input?.outputQty));
    if (!(out > 0)) errors.push('Output quantity must be more than 0.');
    if (n(input?.labourCost) < 0 || n(input?.overheadCost) < 0) errors.push('Costs cannot be negative.');
    const raw = (input?.lines ?? []).filter((l) => l && l.productId);
    if (!raw.length) errors.push('Add at least one material.');
    const mats = await this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: raw.map((l) => Number(l.productId)) } } });
    const seen = new Set<number>();
    const lines = raw.map((l, i) => {
      const p = mats.find((x) => x.id === Number(l.productId));
      const label = `Line ${i + 1}${p ? ` (${p.name})` : ''}`;
      if (!p) errors.push(`${label}: product not found.`);
      if (p && product && p.id === product.id) errors.push(`${label}: a product cannot be made from itself.`);
      if (p && seen.has(p.id)) errors.push(`${label}: listed twice.`);
      if (p) seen.add(p.id);
      const qty = q3(n(l.qty));
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      const scrap = n(l.scrapPct);
      if (scrap < 0 || scrap > 100) errors.push(`${label}: scrap % must be 0–100.`);
      return { lineNo: i + 1, productId: Number(l.productId), qty: D(qty), scrapPct: D(scrap) };
    });
    let code = String(input?.code ?? '').trim().toUpperCase();
    if (!code && !id) code = `BOM${String((await this.prisma.bom.count({ where: { companyId: user.companyId } })) + 1).padStart(4, '0')}`;
    if (code) {
      const dup = await this.prisma.bom.findFirst({ where: { companyId: user.companyId, code, ...(id ? { id: { not: id } } : {}) } });
      if (dup) errors.push(`Code ${code} is already used.`);
    }
    if (errors.length) throw new BadRequestException(errors);
    return {
      header: {
        ...(code ? { code } : {}), name: input.name.trim(), productId: product!.id, outputQty: D(out), labourCost: D(r2(n(input.labourCost))), overheadCost: D(r2(n(input.overheadCost))),
        qcRequired: input.qcRequired !== false, isActive: input.isActive !== false, remarks: input.remarks?.trim() || null,
      },
      lines,
    };
  }

  async createBom(user: SessionUser, input: BomInput) {
    await this.permissions.require(user, BOM_MENU, 'add');
    const p = await this.checkBom(user, input, null);
    const b = await this.prisma.bom.create({ data: { ...p.header, code: p.header.code!, companyId: user.companyId, lines: { create: p.lines } } });
    await this.audit.log(user, 'BOM', String(b.id), 'CREATE', undefined, { code: b.code, materials: p.lines.length });
    return this.bom(user, b.id);
  }

  async updateBom(user: SessionUser, id: number, input: BomInput) {
    await this.permissions.require(user, BOM_MENU, 'edit');
    const before = await this.bom(user, id);
    const p = await this.checkBom(user, input, id);
    await this.prisma.$transaction([
      this.prisma.bomLine.deleteMany({ where: { bomId: id } }),
      this.prisma.bom.update({ where: { id }, data: { ...p.header, lines: { create: p.lines } } }),
    ]);
    await this.audit.log(user, 'BOM', String(id), 'UPDATE', { materials: before.lines.length }, { materials: p.lines.length });
    return this.bom(user, id);
  }

  /** Materials for a quantity: standard need (with scrap), stock in the godown, and batches earliest expiry first. */
  async requirement(user: SessionUser, bomId: number, qty: number, godownId?: number) {
    await this.permissions.require(user, MENU, 'view');
    const b = await this.bom(user, bomId);
    const runs = qty / n(b.outputQty);
    const out = [];
    for (const l of b.lines) {
      const need = q3(n(l.qty) * runs * (1 + n(l.scrapPct) / 100));
      const batches = (await this.stock.productBatches(user.companyId, l.productId, true, godownId)).filter((x) => x.qty > 0);
      const stock = q3(batches.reduce((s, x) => s + x.qty, 0));
      out.push({ productId: l.productId, code: l.product.code, name: l.product.name, uom: l.product.uom, need, stock, short: q3(Math.max(0, need - stock)), batches });
    }
    return { bomId, qty, lines: out, standard: { perUnit: b.standard.perUnit, total: r2(b.standard.perUnit * qty) } };
  }

  // ───────────── production runs ─────────────

  async list(user: SessionUser, opts: { status?: string; from?: string; to?: string }) {
    await this.permissions.require(user, MENU, 'view');
    const f = day(opts.from), t = day(opts.to);
    const rows = await this.prisma.production.findMany({
      where: { companyId: user.companyId, ...(opts.status ? { status: opts.status } : {}), ...(f || t ? { docDate: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}) },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    const products = await this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, name: true } });
    return rows.map((r) => ({ ...r, productName: products.find((p) => p.id === r.productId)?.name ?? '?' }));
  }

  async get(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const p = await this.prisma.production.findFirst({ where: { id, companyId: user.companyId }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    if (!p) throw new NotFoundException('Production not found');
    const [product, bom, mats, batches] = await Promise.all([
      this.prisma.product.findUniqueOrThrow({ where: { id: p.productId }, select: { id: true, code: true, name: true, uom: true } }),
      this.prisma.bom.findUnique({ where: { id: p.bomId }, select: { id: true, code: true, name: true, outputQty: true } }),
      this.prisma.product.findMany({ where: { id: { in: p.lines.map((l) => l.productId) } }, select: { id: true, code: true, name: true, uom: true } }),
      this.prisma.batch.findMany({ where: { id: { in: p.lines.map((l) => l.batchId!).filter(Boolean) } }, select: { id: true, batchNo: true, expiryDate: true } }),
    ]);
    // Variance per material: standard for what was made vs what was used.
    const byProduct = new Map<number, { productId: number; name: string; uom: string; standardQty: number; actualQty: number; value: number; costRate: number }>();
    for (const l of p.lines) {
      const m = mats.find((x) => x.id === l.productId);
      const v = byProduct.get(l.productId) ?? { productId: l.productId, name: m?.name ?? '?', uom: m?.uom ?? '', standardQty: 0, actualQty: 0, value: 0, costRate: 0 };
      v.standardQty = Math.max(v.standardQty, n(l.standardQty)); // standard is repeated on each batch line of the product
      v.actualQty = q3(v.actualQty + n(l.actualQty));
      v.value = r2(v.value + n(l.value));
      v.costRate = v.actualQty ? r4(v.value / v.actualQty) : n(l.costRate);
      byProduct.set(l.productId, v);
    }
    const variance = [...byProduct.values()].map((v) => ({ ...v, diffQty: q3(v.actualQty - v.standardQty), diffValue: r2((v.actualQty - v.standardQty) * v.costRate), diffPct: v.standardQty ? r2(((v.actualQty - v.standardQty) / v.standardQty) * 100) : 0 }));
    return {
      ...p, product, bom,
      lines: p.lines.map((l) => ({ ...l, product: mats.find((x) => x.id === l.productId), batch: batches.find((b) => b.id === l.batchId) ?? null })),
      variance,
    };
  }

  async plan(user: SessionUser, input: PlanInput) {
    await this.permissions.require(user, MENU, 'add');
    const errors: string[] = [];
    const docDate = day(input?.docDate);
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    if (!docDate) errors.push('Date is required.');
    else if (docDate < year.startDate || docDate > year.endDate) errors.push(`Date must be inside financial year ${year.name}.`);
    if (docDate) await this.period.assertOpen(user.fyId, docDate);
    const bom = await this.prisma.bom.findFirst({ where: { id: Number(input?.bomId), companyId: user.companyId }, include: { lines: true } });
    if (!bom) errors.push('Choose a BOM.');
    else if (!bom.isActive) errors.push(`BOM ${bom.code} is inactive.`);
    const qty = q3(n(input?.plannedQty));
    if (!(qty > 0)) errors.push('Planned quantity must be more than 0.');
    const godown = await this.stock.resolveGodown(this.prisma, user.companyId, input?.godownId);
    if (!godown.isSaleable) errors.push(`${godown.name} holds damaged stock; produce in a normal godown.`);
    if (errors.length) throw new BadRequestException(errors);
    const runs = qty / n(bom!.outputQty);
    const saved = await this.prisma.$transaction(async (tx) => {
      const docNo = await this.seq.next(tx, user.companyId, user.fyId, 'PRODUCTION');
      return tx.production.create({
        data: {
          companyId: user.companyId, fyId: user.fyId, docNo, docDate: docDate!, bomId: bom!.id, productId: bom!.productId, plannedQty: D(qty), godownId: godown.id,
          labourCost: D(r2(n(bom!.labourCost) * runs)), overheadCost: D(r2(n(bom!.overheadCost) * runs)), remarks: input.remarks?.trim() || null, createdBy: user.userId,
          lines: { create: bom!.lines.map((l, i) => ({ lineNo: i + 1, productId: l.productId, standardQty: D(q3(n(l.qty) * runs * (1 + n(l.scrapPct) / 100))) })) },
        },
      });
    });
    await this.audit.log(user, 'Production', String(saved.id), 'CREATE', undefined, { docNo: saved.docNo, qty });
    return this.get(user, saved.id);
  }

  /** Completes the run: materials out, finished batch in (QC-failed units to the damage godown), costs worked out. */
  async complete(user: SessionUser, id: number, input: CompleteInput) {
    await this.permissions.require(user, MENU, 'edit');
    const p = await this.get(user, id);
    if (p.status !== 'PLANNED') throw new BadRequestException(`${p.docNo} is ${p.status.toLowerCase()}.`);
    await this.period.assertOpen(p.fyId, p.docDate);
    const bom = await this.prisma.bom.findUniqueOrThrow({ where: { id: p.bomId }, include: { lines: true } });
    const errors: string[] = [];
    const produced = q3(n(input?.producedQty));
    const rejected = q3(n(input?.rejectedQty));
    if (produced < 0 || rejected < 0) errors.push('Quantities cannot be negative.');
    if (!(produced + rejected > 0)) errors.push('Enter the quantity made.');
    const batchNo = String(input?.batchNo ?? '').trim().toUpperCase();
    if (!batchNo) errors.push('Give the finished goods a batch number.');
    const expiry = input?.expiryDate ? day(input.expiryDate) : null;
    const mfg = input?.mfgDate ? day(input.mfgDate) : p.docDate;
    if (input?.expiryDate && !expiry) errors.push('Expiry date is not valid.');
    if (expiry && expiry <= p.docDate) errors.push('Expiry must be after the production date.');
    const mrp = r2(n(input?.mrp));
    const saleRate = r2(n(input?.saleRate));
    if (mrp < 0 || saleRate < 0) errors.push('Rates cannot be negative.');
    if (bom.qcRequired && rejected > 0 && !input?.qcNote?.trim()) errors.push('Say why units failed QC.');
    const runs = (produced + rejected) / n(bom.outputQty);
    const standard = new Map(bom.lines.map((l) => [l.productId, q3(n(l.qty) * runs * (1 + n(l.scrapPct) / 100))]));
    const godownId = p.godownId ?? (await this.stock.defaultGodown(this.prisma, user.companyId)).id;
    const move = await this.stock.movementGodownId(this.prisma, user.companyId, godownId);

    // Consumption: given batch by batch, or the standard quantity earliest expiry first.
    let lines: { productId: number; batchId: number; qty: number }[] = [];
    if (input?.lines?.length) {
      lines = input.lines.filter((l) => n(l.actualQty) > 0).map((l) => ({ productId: Number(l.productId), batchId: Number(l.batchId), qty: q3(n(l.actualQty)) }));
      for (const l of lines) if (!standard.has(l.productId)) errors.push(`Product ${l.productId} is not in BOM ${bom.code}.`);
      const bs = await this.prisma.batch.findMany({ where: { id: { in: lines.map((l) => l.batchId) } } });
      for (const l of lines) if (bs.find((b) => b.id === l.batchId)?.productId !== l.productId) errors.push('A batch does not belong to its material.');
    } else {
      for (const [productId, need] of standard) {
        let left = need;
        for (const b of await this.stock.productBatches(user.companyId, productId, true, godownId)) {
          if (left <= 0.0005) break;
          const take = q3(Math.min(left, b.qty));
          if (take > 0) { lines.push({ productId, batchId: b.batchId, qty: take }); left = q3(left - take); }
        }
        if (left > 0.0005) {
          const prod = await this.prisma.product.findUnique({ where: { id: productId }, select: { name: true } });
          errors.push(`${prod?.name}: ${left} short in stock for the standard quantity.`);
        }
      }
    }
    for (const id2 of standard.keys()) if (!lines.some((l) => l.productId === id2) && (standard.get(id2) ?? 0) > 0 && input?.lines?.length) {
      const prod = await this.prisma.product.findUnique({ where: { id: id2 }, select: { name: true } });
      errors.push(`${prod?.name}: enter what was used (0 is not allowed for a BOM material; remove it from the BOM instead).`);
    }
    const existing = await this.prisma.batch.findFirst({ where: { productId: p.productId, batchNo, mrp: D(mrp) } });
    if (existing && (await this.prisma.stockMovement.count({ where: { batchId: existing.id } }))) errors.push(`Batch ${batchNo} already has stock; use a new batch number.`);
    if (errors.length) throw new BadRequestException([...new Set(errors)]);

    const batches = await this.prisma.batch.findMany({ where: { id: { in: lines.map((l) => l.batchId) } } });
    const material = r2(lines.reduce((s, l) => s + l.qty * n(batches.find((b) => b.id === l.batchId)!.costRate), 0));
    const labour = input?.labourCost !== undefined && input.labourCost !== '' ? r2(n(input.labourCost)) : r2(n(bom.labourCost) * runs);
    const overhead = input?.overheadCost !== undefined && input.overheadCost !== '' ? r2(n(input.overheadCost)) : r2(n(bom.overheadCost) * runs);
    const unitCost = r4((material + labour + overhead) / (produced + rejected));
    const damage = rejected > 0 ? await this.stock.damageGodown(this.prisma, user.companyId) : null;
    const damageMove = damage ? await this.stock.movementGodownId(this.prisma, user.companyId, damage.id) : null;
    const qcStatus = rejected <= 0 ? 'PASSED' : produced <= 0 ? 'FAILED' : 'PARTIAL';

    await this.prisma.$transaction(async (tx) => {
      await tx.productionLine.deleteMany({ where: { productionId: id } });
      let i = 0;
      for (const l of lines) {
        const b = batches.find((x) => x.id === l.batchId)!;
        const value = r2(l.qty * n(b.costRate));
        const line = await tx.productionLine.create({ data: { productionId: id, lineNo: ++i, productId: l.productId, batchId: l.batchId, standardQty: D(standard.get(l.productId) ?? 0), actualQty: D(l.qty), costRate: b.costRate, value: D(value) } });
        await tx.stockMovement.create({ data: { companyId: user.companyId, fyId: p.fyId, date: p.docDate, productId: l.productId, batchId: l.batchId, godownId: move, qtyOut: D(l.qty), value: D(value), sourceType: 'PRODUCTION', sourceId: id, sourceLine: line.id } });
      }
      const batch = existing
        ? await tx.batch.update({ where: { id: existing.id }, data: { expiryDate: expiry, mfgDate: mfg, saleRate: D(saleRate), purchaseRate: D(unitCost), costRate: D(unitCost) } })
        : await tx.batch.create({ data: { productId: p.productId, batchNo, mrp: D(mrp), expiryDate: expiry, mfgDate: mfg, saleRate: D(saleRate), purchaseRate: D(unitCost), costRate: D(unitCost) } });
      if (produced > 0) await tx.stockMovement.create({ data: { companyId: user.companyId, fyId: p.fyId, date: p.docDate, productId: p.productId, batchId: batch.id, godownId: move, qtyIn: D(produced), value: D(r2(produced * unitCost)), sourceType: 'PRODUCTION', sourceId: id } });
      if (rejected > 0) await tx.stockMovement.create({ data: { companyId: user.companyId, fyId: p.fyId, date: p.docDate, productId: p.productId, batchId: batch.id, godownId: damageMove, qtyIn: D(rejected), value: D(r2(rejected * unitCost)), sourceType: 'PRODUCTION', sourceId: id } });
      await this.stock.assertNonNegative(tx, user.companyId, lines.map((l) => l.batchId));
      await tx.production.update({
        where: { id },
        data: {
          status: 'COMPLETED', producedQty: D(produced), rejectedQty: D(rejected), batchNo, expiryDate: expiry, mfgDate: mfg, mrp: D(mrp), saleRate: D(saleRate),
          labourCost: D(labour), overheadCost: D(overhead), materialCost: D(material), unitCost: D(unitCost), outputBatchId: batch.id,
          qcStatus, qcNote: input.qcNote?.trim() || null, completedAt: new Date(), updatedBy: user.userId,
        },
      });
    });
    await this.audit.log(user, 'Production', String(id), 'COMPLETE', { status: 'PLANNED' }, { produced, rejected, unitCost, batchNo });
    return this.get(user, id);
  }

  async cancel(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'delete');
    const p = await this.get(user, id);
    if (p.status === 'CANCELLED') throw new BadRequestException('Already cancelled.');
    await this.period.assertOpen(p.fyId, p.docDate);
    await this.prisma.$transaction(async (tx) => {
      await this.stock.removeForSource(tx, 'PRODUCTION', id); // materials back, finished goods out (they must still be there)
      if (p.outputBatchId) await this.stock.assertNonNegative(tx, user.companyId, [p.outputBatchId]);
      await tx.production.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), updatedBy: user.userId } });
    });
    await this.audit.log(user, 'Production', String(id), 'CANCEL', { status: p.status }, { status: 'CANCELLED' });
    return this.get(user, id);
  }
}

@Controller('production')
export class ProductionController {
  constructor(private readonly prod: ProductionService) {}

  @Get('boms')
  boms(@CurrentUser() user: SessionUser, @Query('q') q?: string) {
    return this.prod.boms(user, q);
  }

  @Get('boms/:id')
  bom(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.prod.bom(user, id);
  }

  @Post('boms')
  createBom(@CurrentUser() user: SessionUser, @Body() body: BomInput) {
    return this.prod.createBom(user, body);
  }

  @Put('boms/:id')
  updateBom(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: BomInput) {
    return this.prod.updateBom(user, id, body);
  }

  @Get('boms/:id/requirement')
  requirement(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Query('qty') qty?: string, @Query('godownId') godownId?: string) {
    return this.prod.requirement(user, id, Number(qty) || 1, godownId ? Number(godownId) : undefined);
  }

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('status') status?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.prod.list(user, { status, from, to });
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.prod.get(user, id);
  }

  @Post()
  plan(@CurrentUser() user: SessionUser, @Body() body: PlanInput) {
    return this.prod.plan(user, body);
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: CompleteInput) {
    return this.prod.complete(user, id, body);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.prod.cancel(user, id);
  }
}
