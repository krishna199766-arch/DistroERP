import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { LOCAL_PRODUCT_FIELDS } from './sync-guard.service';

/**
 * Module 32: the head-office masters as one payload keyed by codes (ids differ between databases), its version
 * (a hash: unchanged masters are not sent again), and how a branch applies it.
 *
 * Conflict rules when a branch applies the payload:
 * - Head office wins on everything it owns. A row changed at the branch since the last sync is overwritten and logged.
 * - A product's rack and stock levels are the branch's own and are never overwritten.
 * - Something at the branch that head office no longer has is switched off (never deleted: stock and history stay).
 * - Schemes for one customer or area are the branch's own and are left alone.
 */

const n = (v: unknown) => (v == null ? null : Number(v));
const d = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : null);

export interface MasterPayload {
  taxCodes: { code: string; name: string; igst: number; cgst: number; sgst: number; cess: number; isExempt: boolean; isActive: boolean }[];
  manufacturers: { code: string; name: string; shortName: string | null; retailMarginPct: number; wholesaleMarginPct: number; creditDays: number; allowBilling: boolean; isActive: boolean }[];
  categories: { name: string; isActive: boolean }[];
  products: Record<string, unknown>[];
  priceLevels: { code: string; name: string; discPct: number; isActive: boolean; rates: { productCode: string; rate: number }[] }[];
  schemes: Record<string, unknown>[];
}

/** Product fields that come from head office (everything except ids, the branch's own fields and the recent cost). */
const PRODUCT_FIELDS = [
  'name', 'altName', 'hsnCode', 'taxInclusive', 'uom', 'packSize', 'unitsPerCase', 'sellMultiples', 'mrp', 'saleRate', 'ptr', 'pts',
  'allowSale', 'allowPurchase', 'allowReturn', 'allowDiscount', 'maxDiscountPct', 'minMarginPct', 'shelfLifeDays', 'minShelfLifeDays',
  'scheduleH', 'barcode', 'allowOnline', 'isActive',
] as const;
const DECIMALS = new Set(['packSize', 'mrp', 'saleRate', 'ptr', 'pts', 'maxDiscountPct', 'minMarginPct']);

export async function buildMasters(prisma: PrismaService, companyId: number): Promise<{ version: string; masters: MasterPayload; counts: Record<string, number> }> {
  const c = companyId;
  const [taxes, mfrs, cats, products, levels, schemes] = await Promise.all([
    prisma.taxCode.findMany({ where: { companyId: c }, orderBy: { code: 'asc' } }),
    prisma.manufacturer.findMany({ where: { companyId: c }, orderBy: { code: 'asc' } }),
    prisma.productCategory.findMany({ where: { companyId: c }, orderBy: { name: 'asc' } }),
    prisma.product.findMany({ where: { companyId: c }, orderBy: { code: 'asc' }, include: { taxCode: { select: { code: true } }, manufacturer: { select: { code: true } }, category: { select: { name: true } } } }),
    prisma.priceLevel.findMany({ where: { companyId: c }, orderBy: { code: 'asc' }, include: { rates: { include: { product: { select: { code: true } } } } } }),
    // Schemes for everyone; schemes for one customer or area stay where they were made.
    prisma.scheme.findMany({
      where: { companyId: c, customerId: null, areaId: null }, orderBy: { code: 'asc' },
      include: { product: { select: { code: true } }, category: { select: { name: true } }, manufacturer: { select: { code: true } } },
    }),
  ]);
  const masters: MasterPayload = {
    taxCodes: taxes.map((t) => ({ code: t.code, name: t.name, igst: Number(t.igst), cgst: Number(t.cgst), sgst: Number(t.sgst), cess: Number(t.cess), isExempt: t.isExempt, isActive: t.isActive })),
    manufacturers: mfrs.map((m) => ({ code: m.code, name: m.name, shortName: m.shortName, retailMarginPct: Number(m.retailMarginPct), wholesaleMarginPct: Number(m.wholesaleMarginPct), creditDays: m.creditDays, allowBilling: m.allowBilling, isActive: m.isActive })),
    categories: cats.map((x) => ({ name: x.name, isActive: x.isActive })),
    products: products.map((p) => {
      const row: Record<string, unknown> = { code: p.code, taxCode: p.taxCode?.code ?? null, manufacturerCode: p.manufacturer?.code ?? null, categoryName: p.category?.name ?? null };
      for (const f of PRODUCT_FIELDS) row[f] = DECIMALS.has(f) ? n(p[f]) : p[f];
      return row;
    }),
    priceLevels: levels.map((l) => ({
      code: l.code, name: l.name, discPct: Number(l.discPct), isActive: l.isActive,
      rates: l.rates.map((r) => ({ productCode: r.product.code, rate: Number(r.rate) })).sort((a, b) => a.productCode.localeCompare(b.productCode)),
    })),
    schemes: schemes.map((s) => ({
      code: s.code, name: s.name, type: s.type, buyQty: Number(s.buyQty), freeQty: Number(s.freeQty), minQty: Number(s.minQty), discPct: Number(s.discPct),
      slabs: s.slabs ?? null, productCode: s.product?.code ?? null, categoryName: s.category?.name ?? null, manufacturerCode: s.manufacturer?.code ?? null,
      validFrom: d(s.validFrom), validTo: d(s.validTo), isActive: s.isActive, remarks: s.remarks,
    })),
  };
  const version = createHash('sha256').update(JSON.stringify(masters)).digest('hex').slice(0, 16);
  const counts = { taxCodes: taxes.length, manufacturers: mfrs.length, categories: cats.length, products: products.length, priceLevels: levels.length, schemes: schemes.length };
  return { version, masters, counts };
}

export interface ApplyResult {
  created: number;
  updated: number;
  switchedOff: number;
  conflicts: { entity: string; key: string; rule: string; detail?: string }[];
}

const differs = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => (v === undefined || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : v !== null && typeof v === 'object' && 'toFixed' in (v as object) ? Number(v) : v);
  const x = norm(a);
  const y = norm(b);
  if (typeof x === 'number' || typeof y === 'number') return Number(x ?? 0) !== Number(y ?? 0);
  if (x !== null && typeof x === 'object') return JSON.stringify(x) !== JSON.stringify(y);
  return String(x ?? '') !== String(y ?? '');
};
const changedFields = (row: Record<string, unknown>, want: Record<string, unknown>) => Object.keys(want).filter((k) => differs(row[k], want[k]));

/** Applies head office's masters at a branch. `since` = the last sync: rows changed here after it count as conflicts. */
export async function applyMasters(prisma: PrismaService, companyId: number, m: MasterPayload, since: Date | null): Promise<ApplyResult> {
  const c = companyId;
  const out: ApplyResult = { created: 0, updated: 0, switchedOff: 0, conflicts: [] };

  // Tax codes, manufacturers, categories: by code / name.
  const taxes = await prisma.taxCode.findMany({ where: { companyId: c } });
  for (const t of m.taxCodes) {
    const row = taxes.find((x) => x.code === t.code);
    const { code, ...want } = t;
    if (!row) { await prisma.taxCode.create({ data: { ...t, companyId: c } }); out.created++; continue; }
    if (changedFields(row, want).length) { await prisma.taxCode.update({ where: { id: row.id }, data: want }); out.updated++; }
    void code;
  }
  for (const row of taxes) if (row.isActive && !m.taxCodes.some((t) => t.code === row.code)) { await prisma.taxCode.update({ where: { id: row.id }, data: { isActive: false } }); out.switchedOff++; out.conflicts.push({ entity: 'GST rate', key: row.code, rule: 'Not at head office: switched off' }); }

  const mfrs = await prisma.manufacturer.findMany({ where: { companyId: c } });
  for (const x of m.manufacturers) {
    const row = mfrs.find((r) => r.code === x.code);
    const { code, ...want } = x;
    if (!row) { await prisma.manufacturer.create({ data: { ...x, companyId: c } }); out.created++; continue; }
    if (changedFields(row, want).length) { await prisma.manufacturer.update({ where: { id: row.id }, data: want }); out.updated++; }
    void code;
  }
  for (const row of mfrs) if (row.isActive && !m.manufacturers.some((x) => x.code === row.code)) { await prisma.manufacturer.update({ where: { id: row.id }, data: { isActive: false } }); out.switchedOff++; out.conflicts.push({ entity: 'Manufacturer', key: row.code, rule: 'Not at head office: switched off' }); }

  const cats = await prisma.productCategory.findMany({ where: { companyId: c } });
  for (const x of m.categories) {
    const row = cats.find((r) => r.name === x.name);
    if (!row) { await prisma.productCategory.create({ data: { ...x, companyId: c } }); out.created++; continue; }
    if (row.isActive !== x.isActive) { await prisma.productCategory.update({ where: { id: row.id }, data: { isActive: x.isActive } }); out.updated++; }
  }
  for (const row of cats) if (row.isActive && !m.categories.some((x) => x.name === row.name)) { await prisma.productCategory.update({ where: { id: row.id }, data: { isActive: false } }); out.switchedOff++; out.conflicts.push({ entity: 'Category', key: row.name, rule: 'Not at head office: switched off' }); }

  // Look-ups by code after the above.
  const [taxIds, mfrIds, catIds] = await Promise.all([
    prisma.taxCode.findMany({ where: { companyId: c }, select: { id: true, code: true } }).then((r) => new Map(r.map((x) => [x.code, x.id]))),
    prisma.manufacturer.findMany({ where: { companyId: c }, select: { id: true, code: true } }).then((r) => new Map(r.map((x) => [x.code, x.id]))),
    prisma.productCategory.findMany({ where: { companyId: c }, select: { id: true, name: true } }).then((r) => new Map(r.map((x) => [x.name, x.id]))),
  ]);

  // Products: head-office fields only; the branch's rack and stock levels stay.
  const products = await prisma.product.findMany({ where: { companyId: c } });
  const byCode = new Map(products.map((p) => [p.code, p]));
  for (const p of m.products) {
    const want: Record<string, unknown> = {};
    for (const f of PRODUCT_FIELDS) want[f] = p[f];
    want.taxCodeId = p.taxCode ? taxIds.get(String(p.taxCode)) ?? null : null;
    want.manufacturerId = p.manufacturerCode ? mfrIds.get(String(p.manufacturerCode)) ?? null : null;
    want.categoryId = p.categoryName ? catIds.get(String(p.categoryName)) ?? null : null;
    const row = byCode.get(String(p.code));
    if (!row) {
      await prisma.product.create({ data: { ...(want as Prisma.ProductUncheckedCreateInput), code: String(p.code), companyId: c } });
      out.created++;
      continue;
    }
    const changed = changedFields(row as unknown as Record<string, unknown>, want).filter((k) => !LOCAL_PRODUCT_FIELDS.includes(k));
    if (!changed.length) continue;
    if (since && row.updatedAt > since) out.conflicts.push({ entity: 'Product', key: row.code, rule: 'Changed here since the last sync: head office version kept', detail: changed.join(', ') });
    const data: Record<string, unknown> = {};
    for (const k of changed) data[k] = want[k];
    await prisma.product.update({ where: { id: row.id }, data });
    out.updated++;
  }
  for (const row of products) {
    if (row.isActive && !m.products.some((p) => p.code === row.code)) {
      await prisma.product.update({ where: { id: row.id }, data: { isActive: false } });
      out.switchedOff++;
      out.conflicts.push({ entity: 'Product', key: `${row.code} ${row.name}`, rule: 'Not in the head-office master: switched off (stock and history kept); ask head office to add it' });
    }
  }
  const prodIds = await prisma.product.findMany({ where: { companyId: c }, select: { id: true, code: true } }).then((r) => new Map(r.map((x) => [x.code, x.id])));

  // Price levels and their list rates (the list is head office's: rates not sent are removed).
  const levels = await prisma.priceLevel.findMany({ where: { companyId: c }, include: { rates: true } });
  for (const l of m.priceLevels) {
    let row = levels.find((x) => x.code === l.code);
    const want = { name: l.name, discPct: l.discPct, isActive: l.isActive };
    if (!row) { row = { ...(await prisma.priceLevel.create({ data: { ...want, code: l.code, companyId: c } })), rates: [] }; out.created++; }
    else if (changedFields(row, want).length) { await prisma.priceLevel.update({ where: { id: row.id }, data: want }); out.updated++; }
    const wantRates = new Map(l.rates.map((r) => [prodIds.get(r.productCode), r.rate]).filter(([id]) => id != null) as [number, number][]);
    let touched = false;
    for (const [productId, rate] of wantRates) {
      const have = row.rates.find((r) => r.productId === productId);
      if (have && Number(have.rate) === rate) continue;
      await prisma.priceListRate.upsert({ where: { priceLevelId_productId: { priceLevelId: row.id, productId } }, update: { rate }, create: { priceLevelId: row.id, productId, rate } });
      touched = true;
    }
    const gone = row.rates.filter((r) => !wantRates.has(r.productId)).map((r) => r.id);
    if (gone.length) { await prisma.priceListRate.deleteMany({ where: { id: { in: gone } } }); touched = true; }
    if (touched) out.updated++;
  }
  for (const row of levels) if (row.isActive && !m.priceLevels.some((l) => l.code === row.code)) { await prisma.priceLevel.update({ where: { id: row.id }, data: { isActive: false } }); out.switchedOff++; out.conflicts.push({ entity: 'Price level', key: row.code, rule: 'Not at head office: switched off' }); }

  // Schemes for everyone (the branch's own schemes for one customer or area are not touched).
  const schemes = await prisma.scheme.findMany({ where: { companyId: c, customerId: null, areaId: null } });
  for (const s of m.schemes) {
    const want: Record<string, unknown> = {
      name: s.name, type: s.type, buyQty: s.buyQty, freeQty: s.freeQty, minQty: s.minQty, discPct: s.discPct, slabs: s.slabs ?? Prisma.JsonNull,
      productId: s.productCode ? prodIds.get(String(s.productCode)) ?? null : null,
      categoryId: s.categoryName ? catIds.get(String(s.categoryName)) ?? null : null,
      manufacturerId: s.manufacturerCode ? mfrIds.get(String(s.manufacturerCode)) ?? null : null,
      validFrom: new Date(`${s.validFrom}T00:00:00Z`), validTo: new Date(`${s.validTo}T00:00:00Z`), isActive: s.isActive, remarks: s.remarks ?? null,
    };
    const row = schemes.find((x) => x.code === s.code);
    if (!row) {
      // A branch scheme for one customer may already use this code: head office's code wins, the branch one is renamed.
      const clash = await prisma.scheme.findFirst({ where: { companyId: c, code: String(s.code) } });
      if (clash) {
        await prisma.scheme.update({ where: { id: clash.id }, data: { code: `${clash.code}-B${clash.id}` } });
        out.conflicts.push({ entity: 'Scheme', key: String(s.code), rule: `Code used by a branch scheme: head office keeps it, the branch one is now ${clash.code}-B${clash.id}` });
      }
      await prisma.scheme.create({ data: { ...(want as Prisma.SchemeUncheckedCreateInput), code: String(s.code), companyId: c } });
      out.created++;
      continue;
    }
    const cmp = { ...want, slabs: s.slabs ?? null };
    const changed = changedFields(row as unknown as Record<string, unknown>, cmp);
    if (!changed.length) continue;
    if (since && row.updatedAt > since) out.conflicts.push({ entity: 'Scheme', key: row.code, rule: 'Changed here since the last sync: head office version kept', detail: changed.join(', ') });
    await prisma.scheme.update({ where: { id: row.id }, data: want });
    out.updated++;
  }
  for (const row of schemes) if (row.isActive && !m.schemes.some((s) => s.code === row.code)) { await prisma.scheme.update({ where: { id: row.id }, data: { isActive: false } }); out.switchedOff++; out.conflicts.push({ entity: 'Scheme', key: row.code, rule: 'Not at head office: switched off' }); }

  return out;
}
