import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface BatchStock {
  batchId: number;
  batchNo: string;
  expiryDate: Date | null;
  mrp: string;
  saleRate: string;
  purchaseRate: string;
  costRate: string;
  qty: number; // billable + free stock together
}

/** Movements in saleable godowns (empty godown = the default main godown). Damaged / expired stock is excluded. */
export const SALEABLE: Prisma.StockMovementWhereInput = { OR: [{ godownId: null }, { godown: { isSaleable: true } }] };

/**
 * The stock ledger: every document writes movements here; stock is the sum of movements.
 * Godowns: a movement with no godown is in the company's default (main) godown.
 */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  async removeForSource(tx: Db, sourceType: string, sourceId: number) {
    await tx.stockMovement.deleteMany({ where: { sourceType, sourceId } });
  }

  async godowns(companyId: number) {
    return this.prisma.godown.findMany({ where: { companyId }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  }

  async defaultGodown(db: Db, companyId: number) {
    const g = await db.godown.findFirst({ where: { companyId, isDefault: true } });
    if (!g) throw new BadRequestException('No default godown is set up (Master → Godowns).');
    return g;
  }

  async damageGodown(db: Db, companyId: number) {
    const g = await db.godown.findFirst({ where: { companyId, kind: 'DAMAGE', isActive: true }, orderBy: { id: 'asc' } });
    if (!g) throw new BadRequestException('No expiry & damage godown is set up (Master → Godowns, kind "Damage").');
    return g;
  }

  /** Checks a godown belongs to the company; returns it (the default godown when none is given). */
  async resolveGodown(db: Db, companyId: number, godownId?: number | null) {
    if (!godownId) return this.defaultGodown(db, companyId);
    const g = await db.godown.findFirst({ where: { id: Number(godownId), companyId } });
    if (!g) throw new BadRequestException('Godown not found.');
    if (!g.isActive) throw new BadRequestException(`Godown ${g.name} is inactive.`);
    return g;
  }

  /**
   * Where-clause for one godown's movements (the default godown also owns movements with no godown),
   * or for all saleable godowns when no godown is given.
   */
  async godownWhere(db: Db, companyId: number, godownId?: number | null): Promise<Prisma.StockMovementWhereInput> {
    if (!godownId) return SALEABLE;
    const def = await this.defaultGodown(db, companyId);
    return Number(godownId) === def.id ? { OR: [{ godownId: null }, { godownId: def.id }] } : { godownId: Number(godownId) };
  }

  /** Godown id to stamp on a movement: the default godown is stored as empty, like existing stock. */
  async movementGodownId(db: Db, companyId: number, godownId?: number | null) {
    if (!godownId) return null;
    const def = await this.defaultGodown(db, companyId);
    return Number(godownId) === def.id ? null : Number(godownId);
  }

  /** Current stock per batch for the given batches (units, free included): one godown, or all saleable godowns. */
  async batchQty(tx: Db, companyId: number, batchIds: number[], godownId?: number | null): Promise<Map<number, number>> {
    if (!batchIds.length) return new Map();
    const where = await this.godownWhere(tx, companyId, godownId);
    const rows = await tx.stockMovement.groupBy({
      by: ['batchId'],
      where: { AND: [{ companyId, batchId: { in: batchIds } }, where] },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const map = new Map<number, number>(batchIds.map((id) => [id, 0]));
    for (const r of rows) {
      const s = r._sum;
      map.set(r.batchId, Number(s.qtyIn ?? 0) + Number(s.freeIn ?? 0) - Number(s.qtyOut ?? 0) - Number(s.freeOut ?? 0));
    }
    return map;
  }

  /** Stock of each batch in every godown (for checks that no godown goes below zero). */
  async batchQtyByGodown(tx: Db, companyId: number, batchIds: number[]) {
    if (!batchIds.length) return [];
    const def = await this.defaultGodown(tx, companyId);
    const rows = await tx.stockMovement.groupBy({
      by: ['batchId', 'godownId'],
      where: { companyId, batchId: { in: batchIds } },
      _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
    });
    const merged = new Map<string, { batchId: number; godownId: number; qty: number }>();
    for (const r of rows) {
      const g = r.godownId ?? def.id;
      const k = `${r.batchId}:${g}`;
      const q = Number(r._sum.qtyIn ?? 0) + Number(r._sum.freeIn ?? 0) - Number(r._sum.qtyOut ?? 0) - Number(r._sum.freeOut ?? 0);
      const cur = merged.get(k) ?? { batchId: r.batchId, godownId: g, qty: 0 };
      cur.qty += q;
      merged.set(k, cur);
    }
    return [...merged.values()];
  }

  /** Throws when any of these batches is below zero in any godown (call inside the transaction, after writing movements). */
  async assertNonNegative(tx: Db, companyId: number, batchIds: number[]) {
    const ids = [...new Set(batchIds)];
    const neg = (await this.batchQtyByGodown(tx, companyId, ids)).filter((r) => r.qty < -1e-9);
    if (!neg.length) return;
    const [bs, gs] = await Promise.all([
      tx.batch.findMany({ where: { id: { in: neg.map((r) => r.batchId) } }, include: { product: true } }),
      tx.godown.findMany({ where: { id: { in: neg.map((r) => r.godownId) } } }),
    ]);
    const text = neg.map((r) => {
      const b = bs.find((x) => x.id === r.batchId)!;
      const g = gs.find((x) => x.id === r.godownId);
      return `${b.product.name} batch ${b.batchNo} in ${g?.name ?? 'godown'} (${Math.round(r.qty * 1000) / 1000})`;
    });
    throw new ConflictException(`Not enough stock: ${text.join(', ')}.`);
  }

  /** Batches of a product with their current stock (one godown, or all saleable ones), earliest expiry first (FEFO). */
  async productBatches(companyId: number, productId: number, onlyInStock = false, godownId?: number | null): Promise<BatchStock[]> {
    const batches = await this.prisma.batch.findMany({
      where: { productId, product: { companyId } },
      orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
    });
    const qty = await this.batchQty(this.prisma, companyId, batches.map((b) => b.id), godownId);
    return batches
      .map((b) => ({
        batchId: b.id,
        batchNo: b.batchNo,
        expiryDate: b.expiryDate,
        mrp: b.mrp.toString(),
        saleRate: b.saleRate.toString(),
        purchaseRate: b.purchaseRate.toString(),
        costRate: b.costRate.toString(),
        qty: qty.get(b.id) ?? 0,
      }))
      .filter((b) => !onlyInStock || b.qty > 0);
  }
}
