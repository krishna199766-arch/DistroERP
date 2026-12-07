import { BadRequestException, Body, Controller, Get, Header, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { MastersService } from '../masters/masters.service';
import { SettingsService } from '../settings/settings.service';
import { OpeningService } from '../opening/opening.service';
import { SalesOrderService } from '../sales/sales-order.service';
import { SyncGuardService } from '../sync/sync-guard.service';
import { OutstandingService } from '../accounts/outstanding.service';

type Row = Record<string, string>;
type Entity = 'products' | 'customers' | 'suppliers';
const n = (v: unknown) => (v === '' || v == null ? 0 : Number(String(v).replace(/,/g, '')));
const r2 = (x: number) => Math.round(x * 100) / 100;
const yes = (v?: string) => /^(y|yes|true|1)$/i.test(String(v ?? '').trim());
const no = (v?: string) => /^(n|no|false|0)$/i.test(String(v ?? '').trim());
const clean = (v?: string) => String(v ?? '').trim();
/** dd-mm-yyyy, dd/mm/yyyy, yyyy-mm-dd or Excel serial → yyyy-mm-dd ('' when blank, null when unreadable). */
export function readDate(v?: string): string | null {
  const s = clean(v);
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{2,4})$/); // expiry as mm/yy or mm/yyyy → last day of month
  if (m) {
    const y = Number(m[2].length === 2 ? `20${m[2]}` : m[2]);
    return new Date(Date.UTC(y, Number(m[1]), 0)).toISOString().slice(0, 10);
  }
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10);
  return null;
}

/** Import columns per master: the template the user fills, and what each column means. */
export const IMPORT_COLUMNS: Record<Entity | 'opening-stock' | 'sales-orders' | 'purchase-invoice', { key: string; label: string; required?: boolean; hint?: string }[]> = {
  products: [
    { key: 'code', label: 'Code', hint: 'Existing code = update; blank = new with the next code' },
    { key: 'name', label: 'Name', required: true },
    { key: 'altName', label: 'Short / alternate name' },
    { key: 'category', label: 'Category', hint: 'Created if new' },
    { key: 'manufacturer', label: 'Manufacturer', hint: 'Created if new' },
    { key: 'hsnCode', label: 'HSN code' },
    { key: 'gstPct', label: 'GST %', required: true, hint: '0, 5, 12, 18 or 28 (must match a tax code)' },
    { key: 'uom', label: 'Unit', hint: 'NOS, KG, BOX …' },
    { key: 'packSize', label: 'Pack size' },
    { key: 'mrp', label: 'MRP' },
    { key: 'saleRate', label: 'Sale rate' },
    { key: 'ptr', label: 'PTR' },
    { key: 'costRate', label: 'Cost rate' },
    { key: 'reorderLevel', label: 'Reorder level' },
    { key: 'rackNo', label: 'Rack' },
    { key: 'barcode', label: 'Barcode' },
    { key: 'shelfLifeDays', label: 'Shelf life (days)' },
    { key: 'maxDiscountPct', label: 'Max discount %' },
    { key: 'isActive', label: 'Active (yes/no)' },
  ],
  customers: [
    { key: 'code', label: 'Code', hint: 'Existing code = update; blank = match by name, else new' },
    { key: 'name', label: 'Name', required: true },
    { key: 'contactPerson', label: 'Contact person' },
    { key: 'address1', label: 'Address 1' },
    { key: 'address2', label: 'Address 2' },
    { key: 'city', label: 'City' },
    { key: 'pincode', label: 'PIN code' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'E-mail' },
    { key: 'gstin', label: 'GSTIN', hint: 'State code is taken from the GSTIN' },
    { key: 'stateCode', label: 'State code', hint: 'Two digits, e.g. 33 (needed without GSTIN)' },
    { key: 'pan', label: 'PAN' },
    { key: 'dlNo1', label: 'Drug licence 1' },
    { key: 'fssai', label: 'FSSAI' },
    { key: 'creditLimit', label: 'Credit limit' },
    { key: 'creditDays', label: 'Credit days' },
    { key: 'area', label: 'Area', hint: 'Created if new' },
    { key: 'rep', label: 'Sales rep (code or name)' },
    { key: 'priceLevel', label: 'Price level (code or name)' },
    { key: 'billType', label: 'Bill type (CASH/CREDIT)' },
    { key: 'isActive', label: 'Active (yes/no)' },
  ],
  suppliers: [
    { key: 'code', label: 'Code', hint: 'Existing code = update; blank = match by name, else new' },
    { key: 'name', label: 'Name', required: true },
    { key: 'contactPerson', label: 'Contact person' },
    { key: 'address1', label: 'Address 1' },
    { key: 'address2', label: 'Address 2' },
    { key: 'city', label: 'City' },
    { key: 'pincode', label: 'PIN code' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'E-mail' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'stateCode', label: 'State code' },
    { key: 'pan', label: 'PAN' },
    { key: 'dlNo1', label: 'Drug licence 1' },
    { key: 'creditDays', label: 'Credit days' },
    { key: 'billType', label: 'Bill type (CASH/CREDIT)' },
    { key: 'isActive', label: 'Active (yes/no)' },
  ],
  'opening-stock': [
    { key: 'product', label: 'Product code / barcode / name', required: true },
    { key: 'batchNo', label: 'Batch' },
    { key: 'expiryDate', label: 'Expiry', hint: 'dd-mm-yyyy or mm/yy' },
    { key: 'mrp', label: 'MRP' },
    { key: 'costRate', label: 'Cost rate', required: true },
    { key: 'qty', label: 'Quantity', required: true },
  ],
  'sales-orders': [
    { key: 'customer', label: 'Customer code / name', required: true },
    { key: 'reference', label: "Customer's PO / order ref.", hint: 'Rows with the same customer and reference make one order' },
    { key: 'orderDate', label: 'Order date', hint: 'Blank = today' },
    { key: 'deliveryDate', label: 'Deliver by' },
    { key: 'product', label: 'Product code / barcode / name', required: true },
    { key: 'qty', label: 'Qty', required: true },
    { key: 'freeQty', label: 'Free' },
    { key: 'rate', label: 'Rate', hint: 'Blank = product sale rate' },
    { key: 'discPct', label: 'Disc %' },
  ],
  'purchase-invoice': [
    { key: 'invoiceNo', label: 'Supplier invoice no.' },
    { key: 'invoiceDate', label: 'Invoice date' },
    { key: 'supplierGstin', label: 'Supplier GSTIN' },
    { key: 'product', label: 'Product code / barcode / name', required: true },
    { key: 'hsnCode', label: 'HSN' },
    { key: 'batchNo', label: 'Batch', required: true },
    { key: 'expiryDate', label: 'Expiry' },
    { key: 'qty', label: 'Qty', required: true },
    { key: 'freeQty', label: 'Free' },
    { key: 'rate', label: 'Rate', required: true },
    { key: 'discPct', label: 'Disc %' },
    { key: 'mrp', label: 'MRP' },
    { key: 'saleRate', label: 'Sale rate' },
  ],
};
const MASTER_MENU: Record<Entity, string> = { products: 'master.product', customers: 'master.customer', suppliers: 'master.supplier' };
const MENU = 'tools.importExport';

export interface ImportResult { row: number; action: 'CREATE' | 'UPDATE' | 'ERROR'; key: string; errors: string[] }

/**
 * Import / export & integrations (module 38): masters, opening stock and sales orders from Excel/CSV rows,
 * supplier purchase invoices into a purchase entry, export to Tally (XML), and ready-to-send messages
 * (WhatsApp / e-mail / SMS text) for bills, receipts and payment reminders.
 */
@Injectable()
export class IoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly masters: MastersService,
    private readonly settings: SettingsService,
    private readonly opening: OpeningService,
    private readonly orders: SalesOrderService,
    private readonly outstanding: OutstandingService,
    private readonly syncGuard: SyncGuardService,
  ) {}

  // ───────────── product matching (shared) ─────────────

  private async productMatcher(companyId: number) {
    const products = await this.prisma.product.findMany({ where: { companyId }, select: { id: true, code: true, name: true, barcode: true, saleRate: true, mrp: true, hsnCode: true, isActive: true } });
    const byCode = new Map(products.map((p) => [p.code.toUpperCase(), p]));
    const byBarcode = new Map(products.filter((p) => p.barcode).map((p) => [p.barcode!.toUpperCase(), p]));
    const byName = new Map(products.map((p) => [p.name.toUpperCase(), p]));
    return (v?: string) => {
      const k = clean(v).toUpperCase();
      return k ? byCode.get(k) ?? byBarcode.get(k) ?? byName.get(k) ?? null : null;
    };
  }

  // ───────────── masters ─────────────

  /** Checks (dryRun) or imports master rows. Existing codes are updated; blank codes get the next code. */
  async importMasters(user: SessionUser, entity: string, rows: Row[], dryRun: boolean) {
    if (!['products', 'customers', 'suppliers'].includes(entity)) throw new NotFoundException('Nothing to import for that.');
    const e = entity as Entity;
    await this.permissions.require(user, MENU, 'add');
    await this.permissions.require(user, MASTER_MENU[e], 'add');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('No rows to import.');
    if (rows.length > 5000) throw new BadRequestException('At most 5000 rows at a time.');
    // At a branch the product master comes from head office (module 32).
    if (e === 'products') await this.syncGuard.assertEditable(user.companyId, 'products', 'create', null, {});
    const c = user.companyId;
    const type = e === 'customers' ? 'CUSTOMER' : 'SUPPLIER';
    const [taxCodes, categories, manufacturers, areas, reps, levels, existing] = await Promise.all([
      this.prisma.taxCode.findMany({ where: { companyId: c, isActive: true } }),
      this.prisma.productCategory.findMany({ where: { companyId: c } }),
      this.prisma.manufacturer.findMany({ where: { companyId: c } }),
      this.prisma.area.findMany({ where: { companyId: c } }),
      this.prisma.rep.findMany({ where: { companyId: c } }),
      this.prisma.priceLevel.findMany({ where: { companyId: c } }),
      e === 'products'
        ? this.prisma.product.findMany({ where: { companyId: c }, select: { id: true, code: true, name: true } })
        : this.prisma.party.findMany({ where: { companyId: c, type }, select: { id: true, code: true, name: true } }),
    ]);
    const findName = <T extends { name: string }>(list: T[], v: string) => list.find((x) => x.name.toLowerCase() === v.toLowerCase());
    const results: ImportResult[] = [];
    const seen = new Set<string>();
    const plans: { idx: number; id: number | null; body: Record<string, unknown>; newCategory?: string; newManufacturer?: string; newArea?: string }[] = [];

    rows.forEach((r, idx) => {
      const errors: string[] = [];
      const code = clean(r.code).toUpperCase();
      const name = clean(r.name);
      const match = code ? existing.find((x) => x.code.toUpperCase() === code) : e !== 'products' && name ? existing.find((x) => x.name.toLowerCase() === name.toLowerCase()) : undefined;
      const key = code || name.toUpperCase();
      if (!name && !match) errors.push('Name is required.');
      if (key && seen.has(key)) errors.push(`${code ? `Code ${code}` : `"${name}"`} appears twice in the file.`);
      if (key) seen.add(key);
      const body: Record<string, unknown> = {};
      const plan: (typeof plans)[number] = { idx, id: match?.id ?? null, body };
      for (const col of IMPORT_COLUMNS[e]) {
        const v = clean(r[col.key]);
        if (!(col.key in r) || v === '') continue;
        switch (col.key) {
          case 'gstPct': {
            const t = taxCodes.find((x) => Math.abs(n(x.igst) - n(v.replace('%', ''))) < 0.001 && !x.cess.gt(0)) ?? taxCodes.find((x) => Math.abs(n(x.igst) - n(v.replace('%', ''))) < 0.001);
            if (!t) errors.push(`No tax code with GST ${v}%.`);
            else body.taxCodeId = t.id;
            break;
          }
          case 'category': {
            const x = findName(categories, v);
            if (x) body.categoryId = x.id; else plan.newCategory = v;
            break;
          }
          case 'manufacturer': {
            const x = findName(manufacturers, v);
            if (x) body.manufacturerId = x.id; else plan.newManufacturer = v;
            break;
          }
          case 'area': {
            const x = findName(areas, v);
            if (x) body.areaId = x.id; else plan.newArea = v;
            break;
          }
          case 'rep': {
            const x = reps.find((y) => y.code.toLowerCase() === v.toLowerCase() || y.name.toLowerCase() === v.toLowerCase());
            if (!x) errors.push(`Sales rep "${v}" not found.`); else body.repId = x.id;
            break;
          }
          case 'priceLevel': {
            const x = levels.find((y) => y.code.toLowerCase() === v.toLowerCase() || y.name.toLowerCase() === v.toLowerCase());
            if (!x) errors.push(`Price level "${v}" not found.`); else body.priceLevelId = x.id;
            break;
          }
          case 'isActive':
            if (yes(v)) body.isActive = true; else if (no(v)) body.isActive = false; else errors.push('Active must be yes or no.');
            break;
          case 'billType':
            if (!['CASH', 'CREDIT'].includes(v.toUpperCase())) errors.push('Bill type must be CASH or CREDIT.'); else body.billType = v.toUpperCase();
            break;
          case 'gstin':
            body.gstin = v.toUpperCase();
            if (!clean(r.stateCode)) body.stateCode = v.slice(0, 2);
            body.gstRegType = 'REGULAR';
            break;
          case 'mobile':
            body.mobile = v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
            break;
          default:
            body[col.key] = ['mrp', 'saleRate', 'ptr', 'costRate', 'reorderLevel', 'packSize', 'maxDiscountPct', 'creditLimit'].includes(col.key) ? String(n(v)) : col.key === 'stateCode' ? v.padStart(2, '0') : v;
        }
      }
      if (code) body.code = code;
      if (name) body.name = name;
      if (e !== 'products' && !match && !body.stateCode) errors.push('State code (or GSTIN) is required for a new party.');
      if (e === 'products' && !match && !body.taxCodeId) errors.push('GST % is required for a new product.');
      // Same validation as the master screen (types, patterns such as GSTIN / PIN / mobile, cross-field rules).
      const v = this.masters.validate(e, { ...body, ...(body.categoryId === undefined && plan.newCategory ? {} : {}) }, !match);
      // Field-level messages from the master rules, minus ones already explained above (GST % → taxCodeId).
      errors.push(...v.filter((m) => !(m.startsWith('taxCodeId') && errors.some((x) => x.includes('GST')))).map((m) => m.replace(/^taxCodeId is required$/, 'GST % is required.')));
      results.push({ row: idx + 2, action: errors.length ? 'ERROR' : match ? 'UPDATE' : 'CREATE', key: code || name, errors });
      if (!errors.length) plans.push(plan);
    });

    const ok = !results.some((r) => r.action === 'ERROR');
    const summary = { creates: results.filter((r) => r.action === 'CREATE').length, updates: results.filter((r) => r.action === 'UPDATE').length, errors: results.filter((r) => r.action === 'ERROR').length };
    if (dryRun || !ok) return { dryRun: dryRun || !ok, imported: false, summary, results };

    // Write: new categories / manufacturers / areas first, then each row through the master service (audit, rules, auto codes).
    const cache = { cat: new Map<string, number>(), man: new Map<string, number>(), area: new Map<string, number>() };
    for (const p of plans) {
      if (p.newCategory) {
        const k = p.newCategory.toLowerCase();
        if (!cache.cat.has(k)) cache.cat.set(k, (await this.prisma.productCategory.create({ data: { companyId: c, name: p.newCategory } })).id);
        p.body.categoryId = cache.cat.get(k);
      }
      if (p.newManufacturer) {
        const k = p.newManufacturer.toLowerCase();
        if (!cache.man.has(k)) {
          const count = await this.prisma.manufacturer.count({ where: { companyId: c } });
          cache.man.set(k, (await this.prisma.manufacturer.create({ data: { companyId: c, code: `M${String(count + 1).padStart(4, '0')}${Math.random().toString(36).slice(2, 4).toUpperCase()}`, name: p.newManufacturer } })).id);
        }
        p.body.manufacturerId = cache.man.get(k);
      }
      if (p.newArea) {
        const k = p.newArea.toLowerCase();
        if (!cache.area.has(k)) cache.area.set(k, (await this.prisma.area.create({ data: { companyId: c, name: p.newArea, type: 'AREA' } })).id);
        p.body.areaId = cache.area.get(k);
      }
      try {
        if (p.id) await this.masters.update(e, user, p.id, p.body);
        else await this.masters.create(e, user, p.body);
      } catch (err) {
        const r = (err as { getResponse?: () => { message?: string | string[] } }).getResponse?.();
        const m = r?.message ?? (err as Error).message;
        const res = results.find((x) => x.row === p.idx + 2)!;
        res.action = 'ERROR';
        res.errors = Array.isArray(m) ? m : [String(m)];
      }
    }
    const failed = results.filter((r) => r.action === 'ERROR').length;
    await this.audit.log(user, 'Import', entity, 'IMPORT', undefined, { rows: rows.length, ...summary, failed });
    return { dryRun: false, imported: true, summary: { ...summary, errors: failed }, results };
  }

  /** Current masters in the import column layout (round trip: export, edit in Excel, import). */
  async exportMasters(user: SessionUser, entity: string) {
    if (!['products', 'customers', 'suppliers'].includes(entity)) throw new NotFoundException('Nothing to export for that.');
    const e = entity as Entity;
    await this.permissions.require(user, MASTER_MENU[e], 'view');
    const cols = IMPORT_COLUMNS[e];
    let rows: Row[];
    if (e === 'products') {
      const ps = await this.prisma.product.findMany({ where: { companyId: user.companyId }, include: { category: true, manufacturer: true, taxCode: true }, orderBy: { name: 'asc' } });
      rows = ps.map((p) => ({
        code: p.code, name: p.name, altName: p.altName ?? '', category: p.category?.name ?? '', manufacturer: p.manufacturer?.name ?? '', hsnCode: p.hsnCode ?? '',
        gstPct: p.taxCode ? String(n(p.taxCode.igst)) : '', uom: p.uom, packSize: String(n(p.packSize)), mrp: String(n(p.mrp)), saleRate: String(n(p.saleRate)), ptr: String(n(p.ptr)),
        costRate: String(n(p.costRate)), reorderLevel: String(n(p.reorderLevel)), rackNo: p.rackNo ?? '', barcode: p.barcode ?? '', shelfLifeDays: String(p.shelfLifeDays),
        maxDiscountPct: String(n(p.maxDiscountPct)), isActive: p.isActive ? 'yes' : 'no',
      }));
    } else {
      const ps = await this.prisma.party.findMany({ where: { companyId: user.companyId, type: e === 'customers' ? 'CUSTOMER' : 'SUPPLIER' }, include: { area: true, rep: true, priceLevel: true }, orderBy: { name: 'asc' } });
      rows = ps.map((p) => ({
        code: p.code, name: p.name, contactPerson: p.contactPerson ?? '', address1: p.address1 ?? '', address2: p.address2 ?? '', city: p.city ?? '', pincode: p.pincode ?? '',
        mobile: p.mobile ?? '', phone: p.phone ?? '', email: p.email ?? '', gstin: p.gstin ?? '', stateCode: p.stateCode ?? '', pan: p.pan ?? '', dlNo1: p.dlNo1 ?? '',
        fssai: p.fssai ?? '', creditLimit: String(n(p.creditLimit)), creditDays: String(p.creditDays), area: p.area?.name ?? '', rep: p.rep?.code ?? '',
        priceLevel: p.priceLevel?.code ?? '', billType: p.billType, isActive: p.isActive ? 'yes' : 'no',
      }));
    }
    return { columns: cols, rows };
  }

  // ───────────── opening stock ─────────────

  async importOpeningStock(user: SessionUser, rows: Row[], mode: string, dryRun: boolean) {
    await this.permissions.require(user, MENU, 'add');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('No rows to import.');
    const match = await this.productMatcher(user.companyId);
    const results: ImportResult[] = [];
    const lines = rows.map((r, i) => {
      const errors: string[] = [];
      const p = match(r.product);
      if (!p) errors.push(`Product "${clean(r.product)}" not found (code, barcode or exact name).`);
      const exp = readDate(r.expiryDate);
      if (exp === null) errors.push(`Expiry "${r.expiryDate}" is not a date.`);
      if (!(n(r.qty) > 0)) errors.push('Quantity must be more than 0.');
      if (!(n(r.costRate) > 0)) errors.push('Cost rate is required.');
      results.push({ row: i + 2, action: errors.length ? 'ERROR' : 'CREATE', key: p ? `${p.name} ${clean(r.batchNo)}` : clean(r.product), errors });
      return { productId: p?.id ?? 0, batchNo: clean(r.batchNo), expiryDate: exp || null, mrp: clean(r.mrp) ? n(r.mrp) : n(p?.mrp), costRate: n(r.costRate), qty: n(r.qty) };
    });
    const summary = { creates: results.filter((r) => r.action === 'CREATE').length, updates: 0, errors: results.filter((r) => r.action === 'ERROR').length };
    if (dryRun || summary.errors) return { dryRun: true, imported: false, summary, results };
    const current = mode === 'replace' ? [] : (await this.opening.getStock(user)).lines.map((l) => ({ productId: l.productId, batchNo: l.batchNo, expiryDate: l.expiryDate ? l.expiryDate.toISOString().slice(0, 10) : null, mrp: l.mrp, costRate: l.costRate, qty: l.qty }));
    const saved = await this.opening.saveStock(user, { lines: [...current, ...lines] });
    return { dryRun: false, imported: true, summary, results, total: saved.total };
  }

  // ───────────── sales orders ─────────────

  /** Rows grouped into one order per customer + reference. Dry run shows the orders; otherwise they are saved. */
  async importOrders(user: SessionUser, rows: Row[], dryRun: boolean) {
    await this.permissions.require(user, 'inventory.salesOrder', 'add');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('No rows to import.');
    const match = await this.productMatcher(user.companyId);
    const customers = await this.prisma.party.findMany({ where: { companyId: user.companyId, type: 'CUSTOMER' }, select: { id: true, code: true, name: true } });
    const today = new Date().toISOString().slice(0, 10);
    const results: ImportResult[] = [];
    const groups = new Map<string, { customerId: number; customer: string; reference: string; docDate: string; deliveryDate: string | null; rows: number[]; lines: { productId: number; qty: number; freeQty: number; rate: number; discPct: number }[] }>();
    rows.forEach((r, i) => {
      const errors: string[] = [];
      const cv = clean(r.customer).toLowerCase();
      const cust = customers.find((x) => x.code.toLowerCase() === cv) ?? customers.find((x) => x.name.toLowerCase() === cv);
      if (!cust) errors.push(`Customer "${clean(r.customer)}" not found.`);
      const p = match(r.product);
      if (!p) errors.push(`Product "${clean(r.product)}" not found.`);
      else if (!p.isActive) errors.push(`${p.name} is inactive.`);
      if (!(n(r.qty) > 0)) errors.push('Qty must be more than 0.');
      const d = readDate(r.orderDate);
      const dd = readDate(r.deliveryDate);
      if (d === null || dd === null) errors.push('A date is not readable.');
      results.push({ row: i + 2, action: errors.length ? 'ERROR' : 'CREATE', key: `${clean(r.customer)} · ${clean(r.product)}`, errors });
      if (errors.length) return;
      const k = `${cust!.id}|${clean(r.reference)}`;
      const g = groups.get(k) ?? { customerId: cust!.id, customer: cust!.name, reference: clean(r.reference), docDate: d || today, deliveryDate: dd || null, rows: [], lines: [] };
      g.rows.push(i + 2);
      g.lines.push({ productId: p!.id, qty: n(r.qty), freeQty: n(r.freeQty), rate: clean(r.rate) ? n(r.rate) : n(p!.saleRate), discPct: n(r.discPct) });
      groups.set(k, g);
    });
    const orders = [...groups.values()].map((g) => ({ customer: g.customer, reference: g.reference, docDate: g.docDate, items: g.lines.length, value: r2(g.lines.reduce((s, l) => s + l.qty * l.rate * (1 - l.discPct / 100), 0)), rows: g.rows }));
    const errors = results.filter((r) => r.action === 'ERROR').length;
    if (dryRun || errors) return { dryRun: true, imported: false, summary: { creates: orders.length, updates: 0, errors }, results, orders };
    const made: string[] = [];
    for (const g of groups.values()) {
      try {
        const o = await this.orders.create(user, { kind: 'ORDER', docDate: g.docDate, customerId: g.customerId, deliveryDate: g.deliveryDate, reference: g.reference || undefined, remarks: 'Imported', lines: g.lines });
        made.push(o.docNo);
      } catch (err) {
        const r = (err as { getResponse?: () => { message?: string | string[] } }).getResponse?.();
        const m = r?.message ?? (err as Error).message;
        for (const row of g.rows) {
          const res = results.find((x) => x.row === row)!;
          res.action = 'ERROR';
          res.errors = Array.isArray(m) ? m : [String(m)];
        }
      }
    }
    await this.audit.log(user, 'Import', 'sales-orders', 'IMPORT', undefined, { rows: rows.length, orders: made });
    return { dryRun: false, imported: true, summary: { creates: made.length, updates: 0, errors: results.filter((r) => r.action === 'ERROR').length }, results, orders, made };
  }

  // ───────────── supplier purchase invoice ─────────────

  /** Maps a supplier's invoice file to products and the supplier; the purchase screen opens with it filled in. */
  async purchasePreview(user: SessionUser, rows: Row[], supplierId?: number) {
    await this.permissions.require(user, 'inventory.purchase', 'add');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('No rows in the invoice file.');
    const match = await this.productMatcher(user.companyId);
    const gstin = clean(rows.find((r) => clean(r.supplierGstin))?.supplierGstin).toUpperCase();
    const supplier = supplierId
      ? await this.prisma.party.findFirst({ where: { id: supplierId, companyId: user.companyId, type: 'SUPPLIER' } })
      : gstin ? await this.prisma.party.findFirst({ where: { companyId: user.companyId, type: 'SUPPLIER', gstin } }) : null;
    const results: ImportResult[] = [];
    const lines = rows.map((r, i) => {
      const errors: string[] = [];
      const p = match(r.product);
      if (!p) errors.push(`Product "${clean(r.product)}" not found: add it in the product master (or its barcode/code) first.`);
      const exp = readDate(r.expiryDate);
      if (exp === null) errors.push(`Expiry "${r.expiryDate}" is not a date.`);
      if (!clean(r.batchNo)) errors.push('Batch is required.');
      if (!(n(r.qty) + n(r.freeQty) > 0)) errors.push('Qty is required.');
      if (!(n(r.rate) > 0)) errors.push('Rate is required.');
      if (p && clean(r.hsnCode) && p.hsnCode && clean(r.hsnCode) !== p.hsnCode) errors.push(`HSN ${clean(r.hsnCode)} on the invoice differs from ${p.hsnCode} in the product master.`);
      results.push({ row: i + 2, action: errors.length ? 'ERROR' : 'CREATE', key: p?.name ?? clean(r.product), errors });
      return {
        productId: p?.id ?? null, productName: p?.name ?? clean(r.product), batchNo: clean(r.batchNo).toUpperCase(), expiryDate: exp || '', qty: String(n(r.qty)), freeQty: n(r.freeQty) ? String(n(r.freeQty)) : '',
        rate: String(n(r.rate)), discPct: n(r.discPct) ? String(n(r.discPct)) : '', mrp: clean(r.mrp) ? String(n(r.mrp)) : String(n(p?.mrp)), saleRate: clean(r.saleRate) ? String(n(r.saleRate)) : String(n(p?.saleRate)),
      };
    });
    const first = rows[0];
    return {
      supplier: supplier ? { id: supplier.id, name: supplier.name } : null,
      supplierNote: supplier ? null : gstin ? `No supplier with GSTIN ${gstin}; choose the supplier on the purchase.` : 'Choose the supplier on the purchase.',
      invoiceNo: clean(first.invoiceNo), invoiceDate: readDate(first.invoiceDate) || '',
      lines: lines.filter((l) => l.productId), results,
      summary: { creates: lines.filter((l) => l.productId).length, updates: 0, errors: results.filter((r) => r.action === 'ERROR').length },
    };
  }

  // ───────────── Tally export ─────────────

  /**
   * Tally XML (Gateway of Tally → Import Data): ledger masters with their groups and the period's accounting vouchers
   * (each document's ledger entries, so it always balances). Items are not exported; vouchers go in "as voucher" mode.
   */
  async tallyXml(user: SessionUser, from?: string, to?: string, what = 'all') {
    await this.permissions.require(user, MENU, 'view');
    const c = user.companyId;
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const f = from ? new Date(`${from.slice(0, 10)}T00:00:00Z`) : year.startDate;
    const t = to ? new Date(`${to.slice(0, 10)}T00:00:00Z`) : year.endDate;
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || f > t) throw new BadRequestException('Give a valid period.');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: c } });
    const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const amt = (x: number) => x.toFixed(2);
    // Our account groups → Tally's predefined groups (others are created under their parent).
    const TALLY_GROUP: Record<string, string> = {
      'Sundry Debtors': 'Sundry Debtors', 'Sundry Creditors': 'Sundry Creditors', 'Bank Accounts': 'Bank Accounts', 'Cash-in-Hand': 'Cash-in-Hand', 'Cash in Hand': 'Cash-in-Hand',
      'Duties and Taxes': 'Duties & Taxes', 'Duties & Taxes': 'Duties & Taxes', 'Sales Accounts': 'Sales Accounts', 'Purchase Accounts': 'Purchase Accounts',
      'Direct Expenses': 'Direct Expenses', 'Indirect Expenses': 'Indirect Expenses', 'Direct Incomes': 'Direct Incomes', 'Indirect Incomes': 'Indirect Incomes',
      'Capital Account': 'Capital Account', 'Reserves and Surplus': 'Reserves & Surplus', 'Current Assets': 'Current Assets', 'Current Liabilities': 'Current Liabilities',
      'Fixed Assets': 'Fixed Assets', 'Loans (Liability)': 'Loans (Liability)', 'Secured Loans': 'Secured Loans', 'Unsecured Loans': 'Unsecured Loans',
      'Loans & Advances (Asset)': 'Loans & Advances (Asset)', 'Deposits (Asset)': 'Deposits (Asset)', 'Provisions': 'Provisions', 'Investments': 'Investments',
      'Stock-in-Hand': 'Stock-in-Hand', 'Bank OD A/c': 'Bank OD A/c', 'Suspense A/c': 'Suspense A/c', 'Misc. Expenses (ASSET)': 'Misc. Expenses (ASSET)',
    };
    const [groups, ledgers] = await Promise.all([
      this.prisma.accountGroup.findMany({ where: { companyId: c } }),
      this.prisma.party.findMany({ where: { companyId: c }, include: { group: true } }),
    ]);
    const groupName = (g: { name: string } | null | undefined) => (g ? TALLY_GROUP[g.name] ?? g.name : 'Suspense A/c');
    const fallback: Record<string, string> = { CUSTOMER: 'Sundry Debtors', SUPPLIER: 'Sundry Creditors', BANK: 'Bank Accounts', CASH: 'Cash-in-Hand', GENERAL: 'Indirect Expenses' };
    const parts: string[] = [];
    if (what !== 'vouchers') {
      for (const g of groups.filter((x) => !TALLY_GROUP[x.name])) {
        const parent = groups.find((x) => x.id === g.parentId);
        parts.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><GROUP NAME="${esc(g.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(g.name)}</NAME></NAME.LIST><PARENT>${esc(parent ? groupName(parent) : g.nature === 'LIABILITY' ? 'Current Liabilities' : g.nature === 'INCOME' ? 'Indirect Incomes' : g.nature === 'EXPENSE' ? 'Indirect Expenses' : 'Current Assets')}</PARENT></GROUP></TALLYMESSAGE>`);
      }
      for (const l of ledgers) {
        const parent = l.group ? groupName(l.group) : fallback[l.type] ?? 'Suspense A/c';
        const billwise = l.type === 'CUSTOMER' || l.type === 'SUPPLIER';
        // Tally: debit opening balances are negative.
        const opening = n(l.openingBalance) * (l.openingDrCr === 'CR' ? 1 : -1);
        parts.push(
          `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(l.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(l.name)}</NAME></NAME.LIST><PARENT>${esc(parent)}</PARENT>` +
          `<ISBILLWISEON>${billwise ? 'Yes' : 'No'}</ISBILLWISEON>${opening ? `<OPENINGBALANCE>${amt(opening)}</OPENINGBALANCE>` : ''}` +
          (l.address1 || l.city ? `<ADDRESS.LIST TYPE="String">${[l.address1, l.address2, l.city].filter(Boolean).map((a) => `<ADDRESS>${esc(a)}</ADDRESS>`).join('')}</ADDRESS.LIST>` : '') +
          (l.pincode ? `<PINCODE>${esc(l.pincode)}</PINCODE>` : '') + (l.gstin ? `<PARTYGSTIN>${esc(l.gstin)}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '') +
          (l.mobile ? `<LEDGERMOBILE>${esc(l.mobile)}</LEDGERMOBILE>` : '') + (l.email ? `<EMAIL>${esc(l.email)}</EMAIL>` : '') +
          `</LEDGER></TALLYMESSAGE>`,
        );
      }
    }
    let vouchers = 0;
    if (what !== 'masters') {
      const entries = await this.prisma.ledgerEntry.findMany({ where: { companyId: c, date: { gte: f, lte: t } }, include: { ledger: { select: { name: true, type: true } } }, orderBy: [{ date: 'asc' }, { id: 'asc' }] });
      const TYPE: Record<string, string> = {
        SALE: 'Sales', PURCHASE: 'Purchase', RECEIPT: 'Receipt', PAYMENT: 'Payment', CREDIT_NOTE: 'Credit Note', SALES_RETURN: 'Credit Note',
        DEBIT_NOTE: 'Debit Note', PURCHASE_RETURN: 'Debit Note', JOURNAL: 'Journal', EXPENSE: 'Payment', YEAR_CLOSE: 'Journal',
      };
      const docs = new Map<string, typeof entries>();
      for (const e of entries) {
        // A bounced cheque has two dates (payment and reversal): keep them as two vouchers.
        const k = `${e.sourceType}:${e.sourceId}:${e.date.toISOString().slice(0, 10)}`;
        docs.set(k, [...(docs.get(k) ?? []), e]);
      }
      for (const list of docs.values()) {
        const first = list[0];
        const vtype = TYPE[first.sourceType] ?? 'Journal';
        const partyEntry = list.find((e) => e.ledger.type === 'CUSTOMER' || e.ledger.type === 'SUPPLIER');
        const lines = list.map((e) => {
          const dr = n(e.debit) - n(e.credit);
          return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(e.ledger.name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(-dr)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
        });
        parts.push(
          `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${vtype}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${first.date.toISOString().slice(0, 10).replace(/-/g, '')}</DATE>` +
          `<VOUCHERTYPENAME>${vtype}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(first.docNo)}</VOUCHERNUMBER>${partyEntry ? `<PARTYLEDGERNAME>${esc(partyEntry.ledger.name)}</PARTYLEDGERNAME>` : ''}` +
          `<NARRATION>${esc(first.narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${lines.join('')}</VOUCHER></TALLYMESSAGE>`,
        );
        vouchers++;
      }
    }
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME>` +
      `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company.name)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>\n${parts.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
    await this.audit.log(user, 'Export', 'tally', 'EXPORT', undefined, { from: f.toISOString().slice(0, 10), to: t.toISOString().slice(0, 10), ledgers: what === 'vouchers' ? 0 : ledgers.length, vouchers });
    return { xml, ledgers: what === 'vouchers' ? 0 : ledgers.length, vouchers, file: `tally-${company.code}-${f.toISOString().slice(0, 10)}-to-${t.toISOString().slice(0, 10)}.xml` };
  }

  // ───────────── messages (WhatsApp / e-mail / SMS) ─────────────

  /** Text of a message from the company's template, with WhatsApp and e-mail links to send it from this device. */
  async share(user: SessionUser, type: string, id: number) {
    const c = user.companyId;
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: c } });
    const tpl = await this.settings.byPrefix(user, 'messages.');
    const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
    const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : '');
    const money = (x: unknown) => Number(x ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let party: { name: string; mobile: string | null; email: string | null; smsConsent: boolean };
    let text: string, subject: string;
    if (type === 'SALE') {
      await this.permissions.require(user, 'inventory.sale', 'view');
      const s = await this.prisma.sale.findFirst({ where: { id, companyId: c }, include: { customer: true } });
      if (!s) throw new NotFoundException('Invoice not found');
      party = s.customer;
      const o = await this.outstanding.forParty(this.prisma, c, 'CUSTOMER', s.customerId, new Date());
      const v = { party: s.customerName, docNo: s.docNo, date: dmy(s.docDate), amount: money(s.netAmount), dueDate: dmy(s.dueDate), balance: money(o?.balance ?? 0), company: company.name };
      text = fill(tpl['messages.invoice'] || 'Dear {party}, invoice {docNo} dated {date} for Rs {amount} is attached. Total due: Rs {balance}. – {company}', v);
      subject = `Invoice ${s.docNo} from ${company.name}`;
    } else if (type === 'RECEIPT') {
      await this.permissions.require(user, 'accounts.receipt', 'view');
      const r = await this.prisma.voucher.findFirst({ where: { id, companyId: c, type: 'RECEIPT' }, include: { party: true } });
      if (!r) throw new NotFoundException('Receipt not found');
      party = r.party;
      const o = await this.outstanding.forParty(this.prisma, c, 'CUSTOMER', r.partyId, new Date());
      const v = { party: r.party.name, docNo: r.docNo, date: dmy(r.docDate), amount: money(r.amount), balance: money(o?.balance ?? 0), company: company.name };
      text = fill(tpl['messages.receipt'] || 'Dear {party}, we received Rs {amount} on {date} (receipt {docNo}). Thank you. Balance due: Rs {balance}. – {company}', v);
      subject = `Receipt ${r.docNo} from ${company.name}`;
    } else if (type === 'REMINDER') {
      await this.permissions.require(user, 'accounts.outstanding', 'view');
      const p = await this.prisma.party.findFirst({ where: { id, companyId: c, type: 'CUSTOMER' } });
      if (!p) throw new NotFoundException('Customer not found');
      party = p;
      const o = await this.outstanding.forParty(this.prisma, c, 'CUSTOMER', p.id, new Date());
      const overdue = (o?.bills ?? []).filter((b) => b.daysOverdue > 0);
      const v = {
        party: p.name, balance: money(o?.balance ?? 0), overdue: money(overdue.reduce((s, b) => s + b.balance, 0)), bills: String(overdue.length),
        list: overdue.slice(0, 10).map((b) => `${b.billNo} (${dmy(b.billDate as unknown as Date)}) Rs ${money(b.balance)}`).join(', '), company: company.name,
      };
      // Nothing overdue yet: a plain statement of the balance instead of an overdue reminder.
      text = overdue.length
        ? fill(tpl['messages.reminder'] || 'Dear {party}, Rs {overdue} is overdue on {bills} bill(s): {list}. Total due Rs {balance}. Kindly arrange payment. – {company}', v)
        : fill('Dear {party}, your balance with us is Rs {balance}; nothing is overdue. Thank you. - {company}', v);
      subject = `Payment reminder from ${company.name}`;
    } else {
      throw new BadRequestException('Messages can be made for SALE, RECEIPT or REMINDER.');
    }
    const mobile = (party.mobile ?? '').replace(/\D/g, '').slice(-10);
    return {
      to: party.name, mobile: mobile || null, email: party.email, consent: party.smsConsent, subject, text,
      whatsappUrl: `https://wa.me/${mobile ? `91${mobile}` : ''}?text=${encodeURIComponent(text)}`,
      mailto: party.email ? `mailto:${party.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` : null,
      smsUrl: mobile ? `sms:+91${mobile}?body=${encodeURIComponent(text)}` : null,
    };
  }
}

@Controller('io')
export class IoController {
  constructor(private readonly io: IoService) {}

  @Get('columns/:entity')
  columns(@Param('entity') entity: string) {
    const cols = (IMPORT_COLUMNS as Record<string, unknown>)[entity];
    if (!cols) throw new NotFoundException('Unknown import');
    return cols;
  }

  @Post('import/opening-stock')
  openingStock(@CurrentUser() user: SessionUser, @Body() body: { rows: Row[]; mode?: string; dryRun?: boolean }) {
    return this.io.importOpeningStock(user, body?.rows, body?.mode ?? 'add', body?.dryRun !== false);
  }

  @Post('import/sales-orders')
  orders(@CurrentUser() user: SessionUser, @Body() body: { rows: Row[]; dryRun?: boolean }) {
    return this.io.importOrders(user, body?.rows, body?.dryRun !== false);
  }

  @Post('import/purchase-invoice')
  purchase(@CurrentUser() user: SessionUser, @Body() body: { rows: Row[]; supplierId?: number }) {
    return this.io.purchasePreview(user, body?.rows, body?.supplierId ? Number(body.supplierId) : undefined);
  }

  @Post('import/:entity')
  importMasters(@CurrentUser() user: SessionUser, @Param('entity') entity: string, @Body() body: { rows: Row[]; dryRun?: boolean }) {
    return this.io.importMasters(user, entity, body?.rows, body?.dryRun !== false);
  }

  @Get('export/:entity')
  exportMasters(@CurrentUser() user: SessionUser, @Param('entity') entity: string) {
    return this.io.exportMasters(user, entity);
  }

  @Get('tally')
  @Header('Cache-Control', 'no-store')
  async tally(@CurrentUser() user: SessionUser, @Res() res: Response, @Query('from') from?: string, @Query('to') to?: string, @Query('what') what?: string) {
    const r = await this.io.tallyXml(user, from, to, what);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.file}"`);
    res.setHeader('X-Tally-Ledgers', String(r.ledgers));
    res.setHeader('X-Tally-Vouchers', String(r.vouchers));
    res.setHeader('Access-Control-Expose-Headers', 'X-Tally-Ledgers, X-Tally-Vouchers, Content-Disposition');
    res.send(r.xml);
  }

  @Get('share/:type/:id')
  share(@CurrentUser() user: SessionUser, @Param('type') type: string, @Param('id', ParseIntPipe) id: number) {
    return this.io.share(user, type, id);
  }
}
