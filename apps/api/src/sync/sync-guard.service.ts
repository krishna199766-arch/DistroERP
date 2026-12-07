import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';

/**
 * Module 32: at a branch, head office owns the product master and prices. This guard refuses changes to them made
 * here (screens, price lists, imports); the sync applies head office's version directly, without the guard.
 * A branch may still keep its own shelf and stock levels on a product (LOCAL_PRODUCT_FIELDS): sync never touches those.
 */
export const HQ_OWNED = ['taxCodes', 'manufacturers', 'productCategories', 'products', 'priceLevels', 'schemes'] as const;
export const LOCAL_PRODUCT_FIELDS = ['rackNo', 'reorderLevel', 'minStock', 'maxStock'];

const same = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => (v === '' || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' && v !== null && 'toFixed' in (v as object) ? Number(v) : v);
  const x = norm(a);
  const y = norm(b);
  if (typeof x === 'number' || typeof y === 'number') return Number(x ?? 0) === Number(y ?? 0);
  if (typeof x === 'object' || typeof y === 'object') return JSON.stringify(x) === JSON.stringify(y);
  return String(x ?? '') === String(y ?? '');
};

@Injectable()
export class SyncGuardService {
  constructor(private readonly prisma: PrismaService) {}

  async isBranch(companyId: number) {
    const c = await this.prisma.syncConfig.findUnique({ where: { companyId }, select: { role: true } });
    return c?.role === 'BRANCH';
  }

  /**
   * Refuses a create / change / delete of a head-office master at a branch. Schemes for one customer or area are the
   * branch's own; schemes for everyone come from head office. On a product, only the local fields may change.
   */
  async assertEditable(companyId: number, entity: string, op: 'create' | 'update' | 'delete', before: Record<string, unknown> | null, data: Record<string, unknown>) {
    if (!(HQ_OWNED as readonly string[]).includes(entity)) return;
    if (!(await this.isBranch(companyId))) return;
    if (entity === 'schemes') {
      const row = { ...(before ?? {}), ...data };
      const own = (r: Record<string, unknown>) => !!(r.customerId || r.areaId);
      // A branch's own scheme stays its own (it cannot turn into an all-customer scheme either).
      if (own(row) && (!before || own(before))) return;
      throw new ForbiddenException('Schemes for all customers come from head office. Here you can add schemes for one customer or area only.');
    }
    if (entity === 'products' && op === 'update' && before) {
      const changed = Object.keys(data).filter((k) => !LOCAL_PRODUCT_FIELDS.includes(k) && k in before && !same(before[k], data[k]));
      if (!changed.length) return;
      throw new ForbiddenException(`Products are managed by head office; ask them to change ${changed.slice(0, 4).join(', ')}. Here you can change only the rack and stock levels (reorder, min, max).`);
    }
    const what = { taxCodes: 'GST rates', manufacturers: 'Manufacturers', productCategories: 'Product categories', products: 'Products', priceLevels: 'Price levels and their rates' }[entity] ?? entity;
    throw new ForbiddenException(`${what} are managed by head office and come down with the sync. Ask head office to make this change.`);
  }

  async assertPricesEditable(companyId: number) {
    if (await this.isBranch(companyId)) throw new ForbiddenException('Price lists are managed by head office and come down with the sync. Ask head office to make this change.');
  }
}
