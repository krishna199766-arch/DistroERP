import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { StockService } from '../stock/stock.service';
import { BooksService } from '../accounts/books.service';
import { r2 } from '../purchase/purchase-calc';

const STOCK_MENU = 'inventory.openingStock';
const BAL_MENU = 'accounts.openingBalances';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));

export interface OpeningStockLine { productId: number; batchNo?: string; expiryDate?: string | null; mrp?: number | string; costRate: number | string; qty: number | string }

/**
 * Figures carried in from before the books start:
 * - opening stock: stock movements of type OPENING dated the day before the first financial year;
 * - opening balances: the opening amount (Dr/Cr) on each ledger, edited together so they can be balanced.
 */
@Injectable()
export class OpeningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly stock: StockService,
    private readonly books: BooksService,
    private readonly audit: AuditService,
  ) {}

  /** The first financial year of the company and the date opening stock is held on (the day before it starts). */
  private async firstYear(companyId: number) {
    const year = await this.prisma.financialYear.findFirst({ where: { companyId }, orderBy: { startDate: 'asc' } });
    if (!year) throw new BadRequestException('Create a financial year first.');
    return { year, stockDate: new Date(year.startDate.getTime() - 86400000) };
  }

  // ---------- Opening stock ----------

  async products(user: SessionUser) {
    await this.permissions.require(user, STOCK_MENU, 'view');
    return this.prisma.product.findMany({
      where: { companyId: user.companyId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, uom: true, mrp: true, costRate: true, ptr: true },
    });
  }

  async getStock(user: SessionUser) {
    await this.permissions.require(user, STOCK_MENU, 'view');
    const { year, stockDate } = await this.firstYear(user.companyId);
    const moves = await this.prisma.stockMovement.findMany({
      where: { companyId: user.companyId, sourceType: 'OPENING' },
      orderBy: { sourceLine: 'asc' },
      include: { batch: true, product: { select: { id: true, code: true, name: true } } },
    });
    const lines = moves.map((m) => {
      const qty = Number(m.qtyIn);
      return {
        productId: m.productId, productName: m.product.name, productCode: m.product.code,
        batchNo: m.batch.batchNo, expiryDate: m.batch.expiryDate, mrp: Number(m.batch.mrp),
        costRate: qty ? r2(Number(m.value) / qty) : Number(m.batch.costRate), qty, value: Number(m.value),
      };
    });
    return { asOn: stockDate, booksStart: year.startDate, lines, total: r2(lines.reduce((s, l) => s + l.value, 0)) };
  }

  async saveStock(user: SessionUser, input: { lines: OpeningStockLine[] }) {
    await this.permissions.require(user, STOCK_MENU, 'edit');
    const { year, stockDate } = await this.firstYear(user.companyId);
    if (!Array.isArray(input?.lines)) throw new BadRequestException('Send the opening stock lines.');
    const raw = input.lines.filter((l) => l && l.productId);
    const ids = raw.map((l) => Number(l.productId)).filter((id) => Number.isInteger(id));
    const products = await this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: ids } } });
    const errors: string[] = [];
    const seen = new Set<string>();
    const lines = raw.map((l, i) => {
      const p = products.find((x) => x.id === Number(l.productId));
      const label = `Line ${i + 1}${p ? ` (${p.name})` : ''}`;
      if (!p) errors.push(`${label}: choose a product.`);
      const batchNo = String(l.batchNo ?? '').trim().toUpperCase() || 'OPENING';
      const mrp = r2(num(l.mrp ?? p?.mrp));
      const costRate = r2(num(l.costRate));
      const qty = Math.round(num(l.qty) * 1000) / 1000;
      const exp = l.expiryDate ? new Date(`${String(l.expiryDate).slice(0, 10)}T00:00:00Z`) : null;
      if (!(qty > 0)) errors.push(`${label}: quantity must be more than 0.`);
      if (costRate < 0 || mrp < 0) errors.push(`${label}: rates cannot be negative.`);
      if (!(costRate > 0)) errors.push(`${label}: enter the cost rate (stock is valued at cost).`);
      if (exp && Number.isNaN(exp.getTime())) errors.push(`${label}: expiry date looks wrong.`);
      const k = `${l.productId}|${batchNo}|${mrp}`;
      if (seen.has(k)) errors.push(`${label}: batch ${batchNo} at MRP ${mrp} is entered twice; put it on one line.`);
      seen.add(k);
      return { productId: Number(l.productId), batchNo, mrp, costRate, qty, expiryDate: exp, saleRate: p ? Number(p.saleRate) : 0 };
    });
    if (errors.length) throw new BadRequestException(errors);

    const before = await this.prisma.stockMovement.aggregate({ where: { companyId: user.companyId, sourceType: 'OPENING' }, _sum: { value: true } });
    await this.prisma.$transaction(async (tx) => {
      const old = await tx.stockMovement.findMany({ where: { companyId: user.companyId, sourceType: 'OPENING' }, select: { batchId: true } });
      await tx.stockMovement.deleteMany({ where: { companyId: user.companyId, sourceType: 'OPENING' } });
      const touched = new Set(old.map((o) => o.batchId));
      for (const [i, l] of lines.entries()) {
        let batch = await tx.batch.findUnique({ where: { productId_batchNo_mrp: { productId: l.productId, batchNo: l.batchNo, mrp: D(l.mrp) } } });
        if (!batch) {
          batch = await tx.batch.create({
            data: { productId: l.productId, batchNo: l.batchNo, mrp: D(l.mrp), expiryDate: l.expiryDate, saleRate: D(l.saleRate), purchaseRate: D(l.costRate), costRate: D(l.costRate) },
          });
        } else if (!(await tx.stockMovement.count({ where: { batchId: batch.id } }))) {
          // Nothing else uses this batch yet, so its rates can follow the opening stock.
          batch = await tx.batch.update({ where: { id: batch.id }, data: { expiryDate: l.expiryDate ?? batch.expiryDate, purchaseRate: D(l.costRate), costRate: D(l.costRate) } });
        }
        touched.add(batch.id);
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId, fyId: year.id, date: stockDate, productId: l.productId, batchId: batch.id,
            qtyIn: D(l.qty), value: D(r2(l.qty * l.costRate)), sourceType: 'OPENING', sourceId: user.companyId, sourceLine: i + 1,
          },
        });
      }
      // Stock already sold out of an opening batch cannot be taken away.
      const qty = await this.stock.batchQty(tx, user.companyId, [...touched]);
      const short = [...qty.entries()].filter(([, q]) => q < -0.0005);
      if (short.length) {
        const bs = await tx.batch.findMany({ where: { id: { in: short.map(([id]) => id) } }, include: { product: { select: { name: true } } } });
        throw new BadRequestException(
          short.map(([id, q]) => {
            const b = bs.find((x) => x.id === id)!;
            return `${b.product.name}, batch ${b.batchNo}: ${Math.abs(q)} more units have already been sold or returned than this leaves in stock.`;
          }),
        );
      }
    });
    const after = await this.getStock(user);
    await this.audit.log(user, 'Opening stock', String(user.companyId), 'UPDATE', { value: Number(before._sum.value ?? 0) }, { value: after.total, lines: after.lines.length });
    return after;
  }

  // ---------- Opening balances ----------

  async getBalances(user: SessionUser) {
    await this.permissions.require(user, BAL_MENU, 'view');
    const { year } = await this.firstYear(user.companyId);
    const [ledgers, chart, stock] = await Promise.all([
      this.prisma.party.findMany({
        where: { companyId: user.companyId },
        orderBy: [{ name: 'asc' }],
        select: { id: true, code: true, name: true, type: true, isActive: true, groupId: true, openingBalance: true, openingDrCr: true },
      }),
      this.books.chart(user.companyId),
      this.books.stockValue(user.companyId, year.startDate, false),
    ]);
    const rows = ledgers
      .map((l) => {
        const root = chart.root(l.groupId);
        return {
          id: l.id, code: l.code, name: l.name, type: l.type, isActive: l.isActive,
          group: chart.own(l.groupId) ?? 'Not grouped', root: root.name, nature: root.nature, sequence: root.sequence,
          amount: Number(l.openingBalance), drCr: l.openingDrCr === 'CR' ? 'CR' : 'DR',
        };
      })
      // Income and expense ledgers start every year at nil; they have no opening balance.
      .filter((r) => r.nature !== 'INCOME' && r.nature !== 'EXPENSE')
      .filter((r) => r.isActive || r.amount);
    const dr = r2(rows.filter((r) => r.drCr === 'DR').reduce((s, r) => s + r.amount, 0));
    const cr = r2(rows.filter((r) => r.drCr === 'CR').reduce((s, r) => s + r.amount, 0));
    return { booksStart: year.startDate, ledgers: rows, openingStock: stock.value, totalDebit: r2(dr + stock.value), totalCredit: cr, difference: r2(dr + stock.value - cr) };
  }

  async saveBalances(user: SessionUser, input: { rows: { id: number; amount: number | string; drCr: string }[] }) {
    await this.permissions.require(user, BAL_MENU, 'edit');
    const current = await this.getBalances(user);
    const errors: string[] = [];
    const changes = (input?.rows ?? [])
      .map((r) => {
        const l = current.ledgers.find((x) => x.id === Number(r.id));
        const amount = r2(num(r.amount));
        const drCr = r.drCr === 'CR' ? 'CR' : 'DR';
        if (!l) { errors.push(`Ledger ${r.id} cannot have an opening balance.`); return null; }
        if (amount < 0 || !Number.isFinite(amount)) errors.push(`${l.name}: amount cannot be negative.`);
        if (amount === l.amount && (drCr === l.drCr || amount === 0)) return null;
        return { l, amount, drCr };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);

    // A customer's or supplier's opening is a bill: it cannot drop below what receipts/payments have settled against it.
    const parties = changes.filter((c) => c.l.type === 'CUSTOMER' || c.l.type === 'SUPPLIER');
    if (parties.length) {
      const allocs = await this.prisma.voucherAllocation.findMany({
        where: { billType: 'OPENING', voucher: { companyId: user.companyId, status: 'SAVED', partyId: { in: parties.map((p) => p.l.id) } } },
        include: { voucher: { select: { partyId: true, docNo: true } } },
      });
      for (const c of parties) {
        const mine = allocs.filter((a) => a.voucher.partyId === c.l.id);
        const settled = r2(mine.reduce((s, a) => s + Number(a.amount), 0));
        const due = c.drCr === (c.l.type === 'CUSTOMER' ? 'DR' : 'CR') ? c.amount : -c.amount;
        if (settled > due + 0.004) {
          errors.push(`${c.l.name}: ${settled.toFixed(2)} of the opening balance is already settled (${[...new Set(mine.map((a) => a.voucher.docNo))].join(', ')}); re-adjust those first.`);
        }
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    await this.prisma.$transaction(
      changes.map((c) => this.prisma.party.update({ where: { id: c.l.id }, data: { openingBalance: D(c.amount), openingDrCr: c.drCr } })),
    );
    for (const c of changes) {
      await this.audit.log(user, 'Opening balance', String(c.l.id), 'UPDATE', { amount: c.l.amount, drCr: c.l.drCr }, { amount: c.amount, drCr: c.drCr });
    }
    return { changed: changes.length, ...(await this.getBalances(user)) };
  }
}
