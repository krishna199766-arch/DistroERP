/**
 * Report engine definitions. Each report says which filters it takes, its columns (with totals, links to
 * documents and ratios such as margin %), the ways it can be grouped, and how to fetch its detail rows.
 * The web screen is generic: it renders any definition, groups and totals rows, and exports them.
 */
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { r2 } from '../purchase/purchase-calc';
import { SALEABLE } from '../stock/stock.service';

export type ColType = 'text' | 'date' | 'qty' | 'money' | 'pct' | 'int';
export interface ReportCol {
  key: string;
  label: string;
  type: ColType;
  /** Add up in group and grand totals. */
  total?: boolean;
  /** Not shown as a column (still usable to group by). */
  hidden?: boolean;
  /** Open a document: route from `type` or the row's `typeKey` value, id from the row's `idKey`. */
  link?: { idKey: string; type?: string; typeKey?: string };
  /** Computed for totals as num / den × 100 (e.g. margin %). */
  ratio?: { num: string; den: string };
}
export type FilterKey = 'period' | 'asOf' | 'customer' | 'supplier' | 'product' | 'category' | 'manufacturer' | 'expiryDays' | 'includeZero' | 'includeReturns' | 'godown';
export interface ReportFilters {
  from: Date; to: Date; asOf: Date;
  partyId?: number; productId?: number; categoryId?: number; manufacturerId?: number;
  expiryDays?: number; includeZero: boolean; includeReturns: boolean;
  /** One godown (stock reports); empty = all saleable godowns. */
  godownId?: number;
}
export type Row = Record<string, string | number | null>;
export interface ReportDef {
  key: string;
  title: string;
  section: 'Sales' | 'Purchase' | 'Stock' | 'GST';
  description: string;
  filters: FilterKey[];
  columns: ReportCol[];
  groupBy: { key: string; label: string }[];
  defaultGroup?: string;
  run(db: PrismaService, companyId: number, f: ReportFilters): Promise<Row[]>;
}

const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const month = (d: Date) => d.toISOString().slice(0, 7);
const rateLabel = (pct: number) => `${Number(pct)}%`;

const DOC_TYPE_LABEL: Record<string, string> = {
  OPENING: 'Opening stock', PURCHASE: 'Purchase', SALE: 'Sale', SALES_RETURN: 'Sales return', PURCHASE_RETURN: 'Purchase return',
  TRANSFER: 'Godown transfer', DELIVERY_CHALLAN: 'Delivery challan', STOCK_COUNT: 'Stock count / adjustment', PRODUCTION: 'Production',
};

/** Product names with their category, manufacturer and HSN, for any report. */
async function productInfo(db: PrismaService, companyId: number) {
  const rows = await db.product.findMany({
    where: { companyId },
    select: { id: true, code: true, name: true, hsnCode: true, uom: true, reorderLevel: true, isActive: true, categoryId: true, manufacturerId: true, category: { select: { name: true } }, manufacturer: { select: { name: true } } },
  });
  return new Map(rows.map((p) => [p.id, { ...p, categoryName: p.category?.name ?? 'No category', manufacturerName: p.manufacturer?.name ?? 'No manufacturer' }]));
}

const productWhere = (f: ReportFilters) => ({
  ...(f.productId ? { productId: f.productId } : {}),
  ...(f.categoryId || f.manufacturerId ? { product: { ...(f.categoryId ? { categoryId: f.categoryId } : {}), ...(f.manufacturerId ? { manufacturerId: f.manufacturerId } : {}) } } : {}),
});
const period = (f: ReportFilters) => ({ gte: f.from, lte: f.to });

/** Movements of one godown (the default godown also owns movements with no godown), or of all saleable godowns. */
async function godownWhere(db: PrismaService, companyId: number, godownId?: number): Promise<Prisma.StockMovementWhereInput> {
  if (!godownId) return SALEABLE;
  const def = await db.godown.findFirst({ where: { companyId, isDefault: true } });
  return def && def.id === godownId ? { OR: [{ godownId: null }, { godownId }] } : { godownId };
}

/** Quantity of every batch on a date (purchased + free − sold − free out), in one godown or all saleable ones. */
async function batchStock(db: PrismaService, companyId: number, asOf: Date, godownId?: number) {
  const moves = await db.stockMovement.groupBy({
    by: ['batchId', 'productId'],
    where: { AND: [{ companyId, date: { lte: asOf } }, await godownWhere(db, companyId, godownId)] },
    _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
  });
  return moves.map((m) => ({ batchId: m.batchId, productId: m.productId, qty: q3(n(m._sum.qtyIn) + n(m._sum.freeIn) - n(m._sum.qtyOut) - n(m._sum.freeOut)) }));
}

// ---------- GST rows shared by the GST registers and the summary ----------

async function outwardRows(db: PrismaService, companyId: number, f: ReportFilters): Promise<Row[]> {
  const prod = await productInfo(db, companyId);
  const sales = await db.saleLine.findMany({
    where: { sale: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) } },
    include: { sale: { select: { id: true, docNo: true, docDate: true, customerName: true, customerGstin: true, isInterState: true } } },
  });
  const rets = await db.returnLine.findMany({
    where: { doc: { companyId, kind: 'SALES', status: 'SAVED', docDate: period(f), ...(f.partyId ? { partyId: f.partyId } : {}) } },
    include: { doc: { select: { id: true, docNo: true, docDate: true, partyName: true, partyGstin: true, isInterState: true } } },
  });
  const row = (sign: number, docType: string, d: { id: number; docNo: string; docDate: Date; name: string; gstin: string | null; inter: boolean }, l: { productId: number; gstPct: Prisma.Decimal; taxableAmount: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal }, hsn: string | null): Row => {
    const tax = n(l.cgstAmount) + n(l.sgstAmount) + n(l.igstAmount) + n(l.cessAmount);
    return {
      docType, docId: d.id, date: iso(d.docDate), month: month(d.docDate), docNo: d.docNo, type: DOC_TYPE_LABEL[docType],
      party: d.name, gstin: d.gstin ?? '', b2b: d.gstin ? 'B2B (registered)' : 'B2C (unregistered)', supply: d.inter ? 'Inter-state' : 'Intra-state',
      hsn: hsn ?? prod.get(l.productId)?.hsnCode ?? '', rate: rateLabel(n(l.gstPct)),
      taxable: r2(sign * n(l.taxableAmount)), cgst: r2(sign * n(l.cgstAmount)), sgst: r2(sign * n(l.sgstAmount)), igst: r2(sign * n(l.igstAmount)), cess: r2(sign * n(l.cessAmount)), tax: r2(sign * tax),
    };
  };
  return [
    ...sales.map((l) => row(1, 'SALE', { id: l.sale.id, docNo: l.sale.docNo, docDate: l.sale.docDate, name: l.sale.customerName, gstin: l.sale.customerGstin, inter: l.sale.isInterState }, l, l.hsnCode)),
    ...rets.map((l) => row(-1, 'SALES_RETURN', { id: l.doc.id, docNo: l.doc.docNo, docDate: l.doc.docDate, name: l.doc.partyName, gstin: l.doc.partyGstin, inter: l.doc.isInterState }, l, null)),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.docNo).localeCompare(String(b.docNo)));
}

async function inwardRows(db: PrismaService, companyId: number, f: ReportFilters): Promise<Row[]> {
  const prod = await productInfo(db, companyId);
  const purchases = await db.purchaseLine.findMany({
    where: { purchase: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { supplierId: f.partyId } : {}) } },
    include: { purchase: { select: { id: true, docNo: true, docDate: true, supplierInvoiceNo: true, isInterState: true, supplier: { select: { name: true, gstin: true } } } } },
  });
  const rets = await db.returnLine.findMany({
    where: { doc: { companyId, kind: 'PURCHASE', status: 'SAVED', docDate: period(f), ...(f.partyId ? { partyId: f.partyId } : {}) } },
    include: { doc: { select: { id: true, docNo: true, docDate: true, partyName: true, partyGstin: true, isInterState: true } } },
  });
  const expenses = f.partyId
    ? []
    : await db.journalLine.findMany({
        where: { taxAmount: { gt: 0 }, journal: { companyId, type: 'EXPENSE', status: 'SAVED', docDate: period(f) } },
        include: { ledger: { select: { name: true } }, journal: { select: { id: true, docNo: true, docDate: true, isInterState: true } } },
      });
  const goods = (sign: number, docType: string, d: { id: number; docNo: string; docDate: Date; name: string; gstin: string | null; ref: string }, l: { productId: number; gstPct: Prisma.Decimal; taxableAmount: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal }): Row => ({
    docType, docId: d.id, date: iso(d.docDate), month: month(d.docDate), docNo: d.docNo, ref: d.ref, type: DOC_TYPE_LABEL[docType],
    party: d.name, gstin: d.gstin ?? '', hsn: prod.get(l.productId)?.hsnCode ?? '', rate: rateLabel(n(l.gstPct)), source: 'Goods',
    taxable: r2(sign * n(l.taxableAmount)), cgst: r2(sign * n(l.cgstAmount)), sgst: r2(sign * n(l.sgstAmount)), igst: r2(sign * n(l.igstAmount)), cess: r2(sign * n(l.cessAmount)),
    tax: r2(sign * (n(l.cgstAmount) + n(l.sgstAmount) + n(l.igstAmount) + n(l.cessAmount))),
  });
  return [
    ...purchases.map((l) => goods(1, 'PURCHASE', { id: l.purchase.id, docNo: l.purchase.docNo, docDate: l.purchase.docDate, name: l.purchase.supplier.name, gstin: l.purchase.supplier.gstin, ref: l.purchase.supplierInvoiceNo }, l)),
    ...rets.map((l) => goods(-1, 'PURCHASE_RETURN', { id: l.doc.id, docNo: l.doc.docNo, docDate: l.doc.docDate, name: l.doc.partyName, gstin: l.doc.partyGstin, ref: '' }, l)),
    ...expenses.map((l): Row => {
      const tax = n(l.taxAmount);
      const half = r2(tax / 2);
      return {
        docType: 'EXPENSE', docId: l.journal.id, date: iso(l.journal.docDate), month: month(l.journal.docDate), docNo: l.journal.docNo, ref: '', type: 'Expense',
        party: l.ledger.name, gstin: '', hsn: '', rate: rateLabel(n(l.gstPct)), source: 'Expenses / services',
        taxable: r2(n(l.debit)), cgst: l.journal.isInterState ? 0 : half, sgst: l.journal.isInterState ? 0 : r2(tax - half), igst: l.journal.isInterState ? r2(tax) : 0, cess: 0, tax: r2(tax),
      };
    }),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.docNo).localeCompare(String(b.docNo)));
}

const GST_COLS: ReportCol[] = [
  { key: 'taxable', label: 'Taxable', type: 'money', total: true },
  { key: 'cgst', label: 'CGST', type: 'money', total: true },
  { key: 'sgst', label: 'SGST', type: 'money', total: true },
  { key: 'igst', label: 'IGST', type: 'money', total: true },
  { key: 'cess', label: 'Cess', type: 'money', total: true },
  { key: 'tax', label: 'Total tax', type: 'money', total: true },
];

export const REPORTS: ReportDef[] = [
  // ---------------- Sales ----------------
  {
    key: 'sales-register',
    title: 'Sales register',
    section: 'Sales',
    description: 'Every invoice with tax split, cost and profit. Group by customer for customer-wise sales, by day or month for totals.',
    filters: ['period', 'customer'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Invoice', type: 'text', link: { idKey: 'saleId', type: 'SALE' } },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'gstin', label: 'GSTIN', type: 'text' },
      { key: 'billType', label: 'Cash / credit', type: 'text' },
      { key: 'area', label: 'Area', type: 'text', hidden: true },
      { key: 'rep', label: 'Rep', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'taxable', label: 'Taxable', type: 'money', total: true },
      { key: 'tax', label: 'GST', type: 'money', total: true },
      { key: 'other', label: 'Freight / other', type: 'money', total: true },
      { key: 'roundOff', label: 'Round off', type: 'money', total: true },
      { key: 'net', label: 'Bill amount', type: 'money', total: true },
      { key: 'cost', label: 'Cost', type: 'money', total: true },
      { key: 'profit', label: 'Profit', type: 'money', total: true },
      { key: 'margin', label: 'Margin %', type: 'pct', ratio: { num: 'profit', den: 'taxable' } },
    ],
    groupBy: [{ key: 'date', label: 'Day' }, { key: 'month', label: 'Month' }, { key: 'customer', label: 'Customer' }, { key: 'area', label: 'Area' }, { key: 'rep', label: 'Rep' }, { key: 'billType', label: 'Cash / credit' }],
    async run(db, companyId, f) {
      const [sales, reps] = await Promise.all([
        db.sale.findMany({
          where: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) },
          orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }],
          include: { customer: { select: { area: { select: { name: true } } } } },
        }),
        db.rep.findMany({ where: { companyId }, select: { id: true, name: true } }),
      ]);
      return sales.map((s) => {
        const taxable = n(s.taxableAmount);
        return {
          saleId: s.id, date: iso(s.docDate), month: month(s.docDate), docNo: s.docNo, customer: s.customerName, gstin: s.customerGstin ?? '',
          billType: s.billType === 'CASH' ? 'Cash' : 'Credit', area: s.customer.area?.name ?? 'No area', rep: reps.find((r) => r.id === s.repId)?.name ?? 'No rep',
          taxable, tax: r2(n(s.cgstAmount) + n(s.sgstAmount) + n(s.igstAmount) + n(s.cessAmount)), other: r2(n(s.freightAmount) + n(s.otherCharges)),
          roundOff: n(s.roundOff), net: n(s.netAmount), cost: n(s.costAmount), profit: r2(taxable - n(s.costAmount)), margin: null,
        };
      });
    },
  },
  {
    key: 'sales-items',
    title: 'Item-wise sales & profit',
    section: 'Sales',
    description: 'Sales lines with quantity, value, cost and profit, less sales returns. Group by product, customer, category or manufacturer.',
    filters: ['period', 'customer', 'product', 'category', 'manufacturer', 'includeReturns'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'category', label: 'Category', type: 'text', hidden: true },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'qty', label: 'Qty', type: 'qty', total: true },
      { key: 'free', label: 'Free', type: 'qty', total: true },
      { key: 'rate', label: 'Rate', type: 'money' },
      { key: 'taxable', label: 'Taxable', type: 'money', total: true },
      { key: 'tax', label: 'GST', type: 'money', total: true },
      { key: 'amount', label: 'Amount', type: 'money', total: true },
      { key: 'cost', label: 'Cost', type: 'money', total: true },
      { key: 'profit', label: 'Profit', type: 'money', total: true },
      { key: 'margin', label: 'Margin %', type: 'pct', ratio: { num: 'profit', den: 'taxable' } },
    ],
    groupBy: [{ key: 'product', label: 'Product' }, { key: 'customer', label: 'Customer' }, { key: 'category', label: 'Category' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'month', label: 'Month' }, { key: 'docNo', label: 'Invoice' }],
    defaultGroup: 'product',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.saleLine.findMany({
        where: { sale: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) }, ...productWhere(f) },
        include: { sale: { select: { id: true, docNo: true, docDate: true, customerName: true } } },
      });
      const rets = f.includeReturns
        ? await db.returnLine.findMany({
            where: { doc: { companyId, kind: 'SALES', status: 'SAVED', docDate: period(f), ...(f.partyId ? { partyId: f.partyId } : {}) }, ...productWhere(f) },
            include: { doc: { select: { id: true, docNo: true, docDate: true, partyName: true } } },
          })
        : [];
      const row = (sign: number, docType: string, d: { id: number; docNo: string; docDate: Date; name: string }, l: { productId: number; batchNo: string; qty: Prisma.Decimal; freeQty: Prisma.Decimal; rate: Prisma.Decimal; taxableAmount: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal; lineTotal: Prisma.Decimal; costRate: Prisma.Decimal }): Row => {
        const p = prod.get(l.productId);
        const taxable = r2(sign * n(l.taxableAmount));
        const cost = r2(sign * n(l.costRate) * (n(l.qty) + n(l.freeQty)));
        return {
          docType, docId: d.id, date: iso(d.docDate), month: month(d.docDate), docNo: d.docNo, type: sign > 0 ? 'Sale' : 'Return', customer: d.name,
          product: p?.name ?? '?', category: p?.categoryName ?? '', manufacturer: p?.manufacturerName ?? '', batch: l.batchNo,
          qty: q3(sign * n(l.qty)), free: q3(sign * n(l.freeQty)), rate: n(l.rate), taxable,
          tax: r2(sign * (n(l.cgstAmount) + n(l.sgstAmount) + n(l.igstAmount) + n(l.cessAmount))), amount: r2(sign * n(l.lineTotal)),
          cost, profit: r2(taxable - cost), margin: null,
        };
      };
      return [
        ...lines.map((l) => row(1, 'SALE', { id: l.sale.id, docNo: l.sale.docNo, docDate: l.sale.docDate, name: l.sale.customerName }, l)),
        ...rets.map((l) => row(-1, 'SALES_RETURN', { id: l.doc.id, docNo: l.doc.docNo, docDate: l.doc.docDate, name: l.doc.partyName }, l)),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.docNo).localeCompare(String(b.docNo)));
    },
  },
  {
    key: 'scheme-claims',
    title: 'Scheme claims',
    section: 'Sales',
    description: 'Free goods and discounts given under each scheme, valued at cost and at the bill rate, to claim from the manufacturer.',
    filters: ['period', 'customer', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Invoice', type: 'text', link: { idKey: 'saleId', type: 'SALE' } },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'scheme', label: 'Scheme', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'qty', label: 'Billed qty', type: 'qty', total: true },
      { key: 'free', label: 'Free qty', type: 'qty', total: true },
      { key: 'freeCost', label: 'Free goods at cost', type: 'money', total: true },
      { key: 'freeValue', label: 'Free goods at rate', type: 'money', total: true },
      { key: 'discPct', label: 'Scheme disc %', type: 'pct' },
      { key: 'discount', label: 'Scheme discount', type: 'money', total: true },
      { key: 'claim', label: 'Claim (cost + discount)', type: 'money', total: true },
    ],
    groupBy: [{ key: 'scheme', label: 'Scheme' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'customer', label: 'Customer' }, { key: 'product', label: 'Product' }, { key: 'month', label: 'Month' }],
    defaultGroup: 'scheme',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.saleLine.findMany({
        where: { schemeId: { not: null }, sale: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) }, ...productWhere(f) },
        include: { sale: { select: { id: true, docNo: true, docDate: true, customerName: true } }, scheme: { select: { code: true, name: true } } },
        orderBy: [{ sale: { docDate: 'asc' } }, { id: 'asc' }],
      });
      return lines.map((l) => {
        const p = prod.get(l.productId);
        const free = n(l.schemeFreeQty);
        const freeCost = r2(free * n(l.costRate));
        // The scheme's share of the line discount (the rest, if any, was given on top of the scheme).
        const discount = n(l.discPct) > 0 ? r2((n(l.discAmount) * n(l.schemeDiscPct)) / n(l.discPct)) : 0;
        return {
          saleId: l.sale.id, date: iso(l.sale.docDate), month: month(l.sale.docDate), docNo: l.sale.docNo, customer: l.sale.customerName,
          scheme: `${l.scheme!.code} · ${l.scheme!.name}`, product: p?.name ?? '?', manufacturer: p?.manufacturerName ?? '',
          qty: n(l.qty), free, freeCost, freeValue: r2(free * n(l.rate)), discPct: n(l.schemeDiscPct) || null, discount, claim: r2(freeCost + discount),
        };
      });
    },
  },
  {
    key: 'pending-orders',
    title: 'Pending sales orders',
    section: 'Sales',
    description: 'What customers have ordered but not yet been billed, line by line, with value and age. Group by product to see what to buy or pack.',
    filters: ['period', 'customer', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Order date', type: 'date' },
      { key: 'docNo', label: 'Order', type: 'text', link: { idKey: 'orderId', type: 'SALES_ORDER' } },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'delivery', label: 'Deliver by', type: 'date' },
      { key: 'ordered', label: 'Ordered', type: 'qty', total: true },
      { key: 'billed', label: 'Billed', type: 'qty', total: true },
      { key: 'pending', label: 'Pending', type: 'qty', total: true },
      { key: 'stock', label: 'In stock', type: 'qty' },
      { key: 'rate', label: 'Rate', type: 'money' },
      { key: 'value', label: 'Pending value', type: 'money', total: true },
      { key: 'age', label: 'Days old', type: 'int' },
    ],
    groupBy: [{ key: 'customer', label: 'Customer' }, { key: 'product', label: 'Product' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'docNo', label: 'Order' }],
    defaultGroup: 'customer',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.salesOrderLine.findMany({
        where: { order: { companyId, kind: 'ORDER', status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) }, ...productWhere(f) },
        include: { order: { select: { id: true, docNo: true, docDate: true, customerName: true, deliveryDate: true } } },
        orderBy: [{ order: { docDate: 'asc' } }, { lineNo: 'asc' }],
      });
      const ids = lines.map((l) => l.id);
      const billed = [
        ...(await db.saleLine.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: ids }, dcLineId: null, sale: { status: 'SAVED' } }, _sum: { qty: true } })),
        ...(await db.deliveryChallanLine.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: ids }, challan: { status: 'SAVED' } }, _sum: { qty: true } })),
      ];
      const stock = await db.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId, productId: { in: [...new Set(lines.map((l) => l.productId))] } }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } });
      const rows: Row[] = [];
      for (const l of lines) {
        const b = billed.filter((x) => x.orderLineId === l.id).reduce((s, x) => s + n(x._sum.qty), 0);
        const pending = q3(n(l.qty) - b);
        if (pending <= 0.0005) continue;
        const s = stock.find((x) => x.productId === l.productId)?._sum;
        const p = prod.get(l.productId);
        rows.push({
          orderId: l.order.id, date: iso(l.order.docDate), docNo: l.order.docNo, customer: l.order.customerName, product: p?.name ?? '?', manufacturer: p?.manufacturerName ?? '',
          delivery: iso(l.order.deliveryDate), ordered: n(l.qty), billed: q3(b), pending, stock: s ? q3(n(s.qtyIn) + n(s.freeIn) - n(s.qtyOut) - n(s.freeOut)) : 0,
          rate: n(l.rate), value: r2(pending * n(l.rate) * (1 - n(l.discPct) / 100)), age: Math.round((f.asOf.getTime() - l.order.docDate.getTime()) / 86400000),
        });
      }
      return rows;
    },
  },
  // ---------------- Purchase ----------------
  {
    key: 'pending-challans',
    title: 'Unbilled delivery challans',
    section: 'Sales',
    description: 'Goods delivered on challans and not yet invoiced, line by line, with their value and age. Bill them from Delivery challans.',
    filters: ['period', 'customer', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Challan date', type: 'date' },
      { key: 'docNo', label: 'Challan', type: 'text', link: { idKey: 'challanId', type: 'DELIVERY_CHALLAN' } },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'delivered', label: 'Delivered', type: 'qty', total: true },
      { key: 'billed', label: 'Billed', type: 'qty', total: true },
      { key: 'pending', label: 'To bill', type: 'qty', total: true },
      { key: 'rate', label: 'Rate', type: 'money' },
      { key: 'value', label: 'Value to bill', type: 'money', total: true },
      { key: 'age', label: 'Days old', type: 'int' },
    ],
    groupBy: [{ key: 'customer', label: 'Customer' }, { key: 'docNo', label: 'Challan' }, { key: 'product', label: 'Product' }, { key: 'manufacturer', label: 'Manufacturer' }],
    defaultGroup: 'customer',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.deliveryChallanLine.findMany({
        where: { ...productWhere(f), challan: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { customerId: f.partyId } : {}) } },
        include: { challan: { select: { id: true, docNo: true, docDate: true, customerName: true } }, batch: { select: { batchNo: true } } },
        orderBy: [{ challan: { docDate: 'asc' } }, { challanId: 'asc' }, { lineNo: 'asc' }],
      });
      const billed = lines.length
        ? await db.saleLine.groupBy({ by: ['dcLineId'], where: { dcLineId: { in: lines.map((l) => l.id) }, sale: { status: 'SAVED' } }, _sum: { qty: true, freeQty: true } })
        : [];
      const today = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
      const rows: Row[] = [];
      for (const l of lines) {
        const b = billed.find((x) => x.dcLineId === l.id)?._sum;
        const pending = q3(n(l.qty) - n(b?.qty));
        const pendingFree = q3(n(l.freeQty) - n(b?.freeQty));
        if (pending <= 0.0005 && pendingFree <= 0.0005) continue;
        const p = prod.get(l.productId);
        rows.push({
          challanId: l.challan.id, date: iso(l.challan.docDate), docNo: l.challan.docNo, customer: l.challan.customerName, product: p?.name ?? '?', manufacturer: p?.manufacturerName ?? '',
          batch: l.batch.batchNo, delivered: q3(n(l.qty) + n(l.freeQty)), billed: q3(n(b?.qty) + n(b?.freeQty)), pending: q3(pending + pendingFree), rate: n(l.rate),
          value: r2(Math.max(0, pending) * n(l.rate) * (1 - n(l.discPct) / 100)), age: Math.round((today - l.challan.docDate.getTime()) / 86400000),
        });
      }
      return rows;
    },
  },
  {
    key: 'deliveries',
    title: 'Deliveries (trips)',
    section: 'Sales',
    description: 'Every bill and challan sent out on a delivery trip: vehicle, delivery person, delivered or not (with the reason), received by, and money collected.',
    filters: ['period', 'customer'],
    columns: [
      { key: 'date', label: 'Trip date', type: 'date' },
      { key: 'trip', label: 'Trip', type: 'text' },
      { key: 'vehicle', label: 'Vehicle', type: 'text' },
      { key: 'deliveryBy', label: 'Delivery by', type: 'text' },
      { key: 'docNo', label: 'Bill / challan', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'customer', label: 'Customer', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'reason', label: 'Reason not delivered', type: 'text' },
      { key: 'receivedBy', label: 'Received by', type: 'text', hidden: true },
      { key: 'packages', label: 'Pkgs', type: 'int', total: true },
      { key: 'amount', label: 'Amount', type: 'money', total: true },
      { key: 'collected', label: 'Collected', type: 'money', total: true },
    ],
    groupBy: [{ key: 'trip', label: 'Trip' }, { key: 'vehicle', label: 'Vehicle' }, { key: 'deliveryBy', label: 'Delivery by' }, { key: 'status', label: 'Status' }, { key: 'customer', label: 'Customer' }],
    async run(db, companyId, f) {
      const items = await db.dispatchItem.findMany({
        where: { ...(f.partyId ? { partyId: f.partyId } : {}), dispatch: { companyId, status: { not: 'CANCELLED' }, docDate: period(f) } },
        include: { dispatch: true },
        orderBy: [{ dispatch: { docDate: 'asc' } }, { dispatchId: 'asc' }, { seq: 'asc' }],
      });
      const ST: Record<string, string> = { PENDING: 'On the way', DELIVERED: 'Delivered', NOT_DELIVERED: 'Not delivered' };
      return items.map((i) => ({
        date: iso(i.dispatch.docDate), trip: i.dispatch.docNo, vehicle: i.dispatch.vehicleNo ?? '', deliveryBy: i.dispatch.deliveryBy ?? i.dispatch.driverName ?? '',
        docType: i.sourceType, docId: i.sourceId, docNo: i.docNo, customer: i.partyName,
        status: i.dispatch.status === 'PLANNED' || i.dispatch.status === 'LOADED' ? 'Not sent yet' : ST[i.status] ?? i.status,
        reason: i.reason ?? '', receivedBy: i.receivedBy ?? '', packages: i.packages, amount: n(i.amount), collected: n(i.collected),
      }));
    },
  },
  {
    key: 'pending-purchase-orders',
    title: 'Pending purchase orders',
    section: 'Purchase',
    description: 'What has been ordered from suppliers but not yet received, line by line, with value and age.',
    filters: ['period', 'supplier', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Order date', type: 'date' },
      { key: 'docNo', label: 'PO', type: 'text', link: { idKey: 'orderId', type: 'PURCHASE_ORDER' } },
      { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'delivery', label: 'Due by', type: 'date' },
      { key: 'ordered', label: 'Ordered', type: 'qty', total: true },
      { key: 'received', label: 'Received', type: 'qty', total: true },
      { key: 'pending', label: 'Pending', type: 'qty', total: true },
      { key: 'rate', label: 'Rate', type: 'money' },
      { key: 'value', label: 'Pending value', type: 'money', total: true },
      { key: 'age', label: 'Days old', type: 'int' },
    ],
    groupBy: [{ key: 'supplier', label: 'Supplier' }, { key: 'product', label: 'Product' }, { key: 'docNo', label: 'PO' }],
    defaultGroup: 'supplier',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.purchaseOrderLine.findMany({
        where: { order: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { supplierId: f.partyId } : {}) }, ...productWhere(f) },
        include: { order: { select: { id: true, docNo: true, docDate: true, supplierName: true, deliveryDate: true } } },
        orderBy: [{ order: { docDate: 'asc' } }, { lineNo: 'asc' }],
      });
      const got = await db.purchaseLine.groupBy({ by: ['poLineId'], where: { poLineId: { in: lines.map((l) => l.id) }, purchase: { status: 'SAVED' } }, _sum: { qty: true } });
      const rows: Row[] = [];
      for (const l of lines) {
        const r = n(got.find((x) => x.poLineId === l.id)?._sum.qty);
        const pending = q3(n(l.qty) - r);
        if (pending <= 0.0005) continue;
        rows.push({
          orderId: l.order.id, date: iso(l.order.docDate), docNo: l.order.docNo, supplier: l.order.supplierName, product: prod.get(l.productId)?.name ?? '?',
          delivery: iso(l.order.deliveryDate), ordered: n(l.qty), received: q3(r), pending, rate: n(l.rate),
          value: r2(pending * n(l.rate) * (1 - n(l.discPct) / 100)), age: Math.round((f.asOf.getTime() - l.order.docDate.getTime()) / 86400000),
        });
      }
      return rows;
    },
  },
  {
    key: 'purchase-register',
    title: 'Purchase register',
    section: 'Purchase',
    description: 'Every purchase bill with the supplier invoice, tax split and bill amount. Group by supplier or month.',
    filters: ['period', 'supplier'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Purchase', type: 'text', link: { idKey: 'purchaseId', type: 'PURCHASE' } },
      { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'invoiceNo', label: 'Supplier invoice', type: 'text' },
      { key: 'invoiceDate', label: 'Invoice date', type: 'date' },
      { key: 'billType', label: 'Cash / credit', type: 'text' },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'taxable', label: 'Taxable', type: 'money', total: true },
      { key: 'cgst', label: 'CGST', type: 'money', total: true },
      { key: 'sgst', label: 'SGST', type: 'money', total: true },
      { key: 'igst', label: 'IGST', type: 'money', total: true },
      { key: 'cess', label: 'Cess', type: 'money', total: true },
      { key: 'other', label: 'Freight / other', type: 'money', total: true },
      { key: 'roundOff', label: 'Round off', type: 'money', total: true },
      { key: 'net', label: 'Bill amount', type: 'money', total: true },
    ],
    groupBy: [{ key: 'date', label: 'Day' }, { key: 'month', label: 'Month' }, { key: 'supplier', label: 'Supplier' }, { key: 'billType', label: 'Cash / credit' }],
    async run(db, companyId, f) {
      const rows = await db.purchase.findMany({
        where: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { supplierId: f.partyId } : {}) },
        orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }],
        include: { supplier: { select: { name: true } } },
      });
      return rows.map((p) => ({
        purchaseId: p.id, date: iso(p.docDate), month: month(p.docDate), docNo: p.docNo, supplier: p.supplier.name, invoiceNo: p.supplierInvoiceNo,
        invoiceDate: iso(p.supplierInvoiceDate), billType: p.billType === 'CASH' ? 'Cash' : 'Credit',
        taxable: n(p.taxableAmount), cgst: n(p.cgstAmount), sgst: n(p.sgstAmount), igst: n(p.igstAmount), cess: n(p.cessAmount),
        other: r2(n(p.freightAmount) + n(p.otherCharges)), roundOff: n(p.roundOff), net: n(p.netAmount),
      }));
    },
  },
  {
    key: 'purchase-items',
    title: 'Item-wise purchases',
    section: 'Purchase',
    description: 'Purchase lines with batch, quantity, rate and landed cost, less purchase returns. Group by product, supplier, category or manufacturer.',
    filters: ['period', 'supplier', 'product', 'category', 'manufacturer', 'includeReturns'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'category', label: 'Category', type: 'text', hidden: true },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'expiry', label: 'Expiry', type: 'date' },
      { key: 'qty', label: 'Qty', type: 'qty', total: true },
      { key: 'free', label: 'Free', type: 'qty', total: true },
      { key: 'rate', label: 'Rate', type: 'money' },
      { key: 'taxable', label: 'Taxable', type: 'money', total: true },
      { key: 'tax', label: 'GST', type: 'money', total: true },
      { key: 'amount', label: 'Amount', type: 'money', total: true },
      { key: 'costRate', label: 'Landed cost / unit', type: 'money' },
    ],
    groupBy: [{ key: 'product', label: 'Product' }, { key: 'supplier', label: 'Supplier' }, { key: 'category', label: 'Category' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'month', label: 'Month' }],
    defaultGroup: 'product',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.purchaseLine.findMany({
        where: { purchase: { companyId, status: 'SAVED', docDate: period(f), ...(f.partyId ? { supplierId: f.partyId } : {}) }, ...productWhere(f) },
        include: { purchase: { select: { id: true, docNo: true, docDate: true, supplier: { select: { name: true } } } } },
      });
      const rets = f.includeReturns
        ? await db.returnLine.findMany({
            where: { doc: { companyId, kind: 'PURCHASE', status: 'SAVED', docDate: period(f), ...(f.partyId ? { partyId: f.partyId } : {}) }, ...productWhere(f) },
            include: { doc: { select: { id: true, docNo: true, docDate: true, partyName: true } } },
          })
        : [];
      const row = (sign: number, docType: string, d: { id: number; docNo: string; docDate: Date; name: string }, l: { productId: number; batchNo: string; expiryDate: Date | null; qty: Prisma.Decimal; freeQty: Prisma.Decimal; rate: Prisma.Decimal; taxableAmount: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal; lineTotal: Prisma.Decimal; costRate: Prisma.Decimal }): Row => {
        const p = prod.get(l.productId);
        return {
          docType, docId: d.id, date: iso(d.docDate), month: month(d.docDate), docNo: d.docNo, type: sign > 0 ? 'Purchase' : 'Return', supplier: d.name,
          product: p?.name ?? '?', category: p?.categoryName ?? '', manufacturer: p?.manufacturerName ?? '', batch: l.batchNo, expiry: iso(l.expiryDate),
          qty: q3(sign * n(l.qty)), free: q3(sign * n(l.freeQty)), rate: n(l.rate), taxable: r2(sign * n(l.taxableAmount)),
          tax: r2(sign * (n(l.cgstAmount) + n(l.sgstAmount) + n(l.igstAmount) + n(l.cessAmount))), amount: r2(sign * n(l.lineTotal)), costRate: r2(n(l.costRate)),
        };
      };
      return [
        ...lines.map((l) => row(1, 'PURCHASE', { id: l.purchase.id, docNo: l.purchase.docNo, docDate: l.purchase.docDate, name: l.purchase.supplier.name }, l)),
        ...rets.map((l) => row(-1, 'PURCHASE_RETURN', { id: l.doc.id, docNo: l.doc.docNo, docDate: l.doc.docDate, name: l.doc.partyName }, l)),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.docNo).localeCompare(String(b.docNo)));
    },
  },
  // ---------------- Stock ----------------
  {
    key: 'current-stock',
    title: 'Current stock',
    section: 'Stock',
    description: 'Stock of every product on a date, valued at cost and at MRP, with products at or below their reorder level marked.',
    filters: ['asOf', 'godown', 'product', 'category', 'manufacturer', 'includeZero'],
    columns: [
      { key: 'code', label: 'Code', type: 'text' },
      { key: 'product', label: 'Product', type: 'text', link: { idKey: 'productId', type: 'PRODUCT' } },
      { key: 'category', label: 'Category', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text' },
      { key: 'batches', label: 'Batches', type: 'int', total: true },
      { key: 'qty', label: 'Stock', type: 'qty', total: true },
      { key: 'reorderLevel', label: 'Reorder level', type: 'qty' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'value', label: 'Value at cost', type: 'money', total: true },
      { key: 'mrpValue', label: 'Value at MRP', type: 'money', total: true },
    ],
    groupBy: [{ key: 'category', label: 'Category' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'status', label: 'Status' }],
    async run(db, companyId, f) {
      const [prod, stock] = await Promise.all([productInfo(db, companyId), batchStock(db, companyId, f.asOf, f.godownId)]);
      const batches = await db.batch.findMany({ where: { id: { in: stock.map((s) => s.batchId) } }, select: { id: true, costRate: true, mrp: true } });
      const byProduct = new Map<number, { qty: number; value: number; mrpValue: number; batches: number }>();
      for (const s of stock) {
        if (Math.abs(s.qty) < 0.0005) continue;
        const b = batches.find((x) => x.id === s.batchId)!;
        const t = byProduct.get(s.productId) ?? { qty: 0, value: 0, mrpValue: 0, batches: 0 };
        t.qty = q3(t.qty + s.qty);
        t.value = r2(t.value + s.qty * n(b.costRate));
        t.mrpValue = r2(t.mrpValue + s.qty * n(b.mrp));
        t.batches += 1;
        byProduct.set(s.productId, t);
      }
      const rows: Row[] = [];
      for (const p of prod.values()) {
        if (f.productId && p.id !== f.productId) continue;
        if (f.categoryId && p.categoryId !== f.categoryId) continue;
        if (f.manufacturerId && p.manufacturerId !== f.manufacturerId) continue;
        const t = byProduct.get(p.id);
        if (!t && (!f.includeZero || !p.isActive)) continue;
        const qty = t?.qty ?? 0;
        const reorder = n(p.reorderLevel);
        const status = qty < 0 ? 'Negative stock' : qty === 0 ? 'Out of stock' : reorder > 0 && qty <= reorder ? 'At / below reorder level' : 'In stock';
        rows.push({
          productId: p.id, code: p.code, product: p.name, category: p.categoryName, manufacturer: p.manufacturerName, batches: t?.batches ?? 0,
          qty, reorderLevel: reorder || null, status, value: t?.value ?? 0, mrpValue: t?.mrpValue ?? 0,
        });
      }
      return rows.sort((a, b) => String(a.product).localeCompare(String(b.product)));
    },
  },
  {
    key: 'batch-stock',
    title: 'Batch & expiry stock',
    section: 'Stock',
    description: 'Stock batch by batch with expiry and days left. Set "expiring within" to list what must be sold or returned soon (expired batches included).',
    filters: ['asOf', 'godown', 'expiryDays', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text' },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'expiry', label: 'Expiry', type: 'date' },
      { key: 'daysLeft', label: 'Days left', type: 'int' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'expiryMonth', label: 'Expiry month', type: 'text', hidden: true },
      { key: 'qty', label: 'Stock', type: 'qty', total: true },
      { key: 'mrp', label: 'MRP', type: 'money' },
      { key: 'costRate', label: 'Cost', type: 'money' },
      { key: 'value', label: 'Value at cost', type: 'money', total: true },
    ],
    groupBy: [{ key: 'status', label: 'Status' }, { key: 'product', label: 'Product' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'expiryMonth', label: 'Expiry month' }],
    async run(db, companyId, f) {
      const [prod, stock] = await Promise.all([productInfo(db, companyId), batchStock(db, companyId, f.asOf, f.godownId)]);
      const batches = await db.batch.findMany({ where: { id: { in: stock.map((s) => s.batchId) } } });
      const limit = f.expiryDays != null ? new Date(f.asOf.getTime() + f.expiryDays * 86400000) : null;
      const rows: Row[] = [];
      for (const s of stock) {
        if (Math.abs(s.qty) < 0.0005) continue;
        const p = prod.get(s.productId)!;
        if (f.productId && p.id !== f.productId) continue;
        if (f.categoryId && p.categoryId !== f.categoryId) continue;
        if (f.manufacturerId && p.manufacturerId !== f.manufacturerId) continue;
        const b = batches.find((x) => x.id === s.batchId)!;
        if (limit && (!b.expiryDate || b.expiryDate > limit)) continue;
        const days = b.expiryDate ? Math.round((b.expiryDate.getTime() - f.asOf.getTime()) / 86400000) : null;
        const status = days == null ? 'No expiry' : days < 0 ? 'Expired' : days <= 30 ? 'Expires within 30 days' : days <= 90 ? 'Expires within 90 days' : 'Good';
        rows.push({
          product: p.name, manufacturer: p.manufacturerName, batch: b.batchNo, expiry: iso(b.expiryDate), daysLeft: days, status,
          expiryMonth: b.expiryDate ? month(b.expiryDate) : 'No expiry', qty: s.qty, mrp: n(b.mrp), costRate: r2(n(b.costRate)), value: r2(s.qty * n(b.costRate)),
        });
      }
      return rows.sort((a, b) => (a.daysLeft ?? 99999) as number - ((b.daysLeft ?? 99999) as number) || String(a.product).localeCompare(String(b.product)));
    },
  },
  {
    key: 'stock-ledger',
    title: 'Stock ledger',
    section: 'Stock',
    description: 'Every stock movement of a product in a period with the opening, in, out and running balance. Pick a product to follow one item.',
    filters: ['period', 'godown', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'inQty', label: 'In', type: 'qty', total: true },
      { key: 'outQty', label: 'Out', type: 'qty', total: true },
      { key: 'balance', label: 'Balance', type: 'qty' },
    ],
    groupBy: [{ key: 'product', label: 'Product' }, { key: 'type', label: 'Type' }],
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const where: Prisma.StockMovementWhereInput = { AND: [{ companyId, ...productWhere(f) }, await godownWhere(db, companyId, f.godownId)] };
      const [before, moves] = await Promise.all([
        db.stockMovement.groupBy({ by: ['productId'], where: { ...where, date: { lt: f.from } }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
        db.stockMovement.findMany({ where: { ...where, date: period(f) }, orderBy: [{ date: 'asc' }, { id: 'asc' }], include: { batch: { select: { batchNo: true } } } }),
      ]);
      // Document numbers for each source.
      const ids = (t: string) => [...new Set(moves.filter((m) => m.sourceType === t).map((m) => m.sourceId))];
      const [sales, purchases, returns, transfers, challans, counts] = await Promise.all([
        db.sale.findMany({ where: { id: { in: ids('SALE') } }, select: { id: true, docNo: true, customerName: true } }),
        db.purchase.findMany({ where: { id: { in: ids('PURCHASE') } }, select: { id: true, docNo: true, supplier: { select: { name: true } } } }),
        db.returnDoc.findMany({ where: { id: { in: [...ids('SALES_RETURN'), ...ids('PURCHASE_RETURN')] } }, select: { id: true, docNo: true, partyName: true } }),
        db.stockTransfer.findMany({ where: { id: { in: ids('TRANSFER') } }, select: { id: true, docNo: true } }),
        db.deliveryChallan.findMany({ where: { id: { in: ids('DELIVERY_CHALLAN') } }, select: { id: true, docNo: true } }),
        db.stockCount.findMany({ where: { id: { in: ids('STOCK_COUNT') } }, select: { id: true, docNo: true } }),
      ]);
      const lookup: Record<string, { id: number; docNo: string }[]> = {
        SALE: sales, PURCHASE: purchases, SALES_RETURN: returns, PURCHASE_RETURN: returns, TRANSFER: transfers, DELIVERY_CHALLAN: challans, STOCK_COUNT: counts,
      };
      const docNo = (t: string, id: number) => (t === 'OPENING' ? 'Opening stock' : lookup[t]?.find((d) => d.id === id)?.docNo);
      const productIds = [...new Set([...before.map((b) => b.productId), ...moves.map((m) => m.productId)])]
        .sort((a, b) => (prod.get(a)?.name ?? '').localeCompare(prod.get(b)?.name ?? ''));
      const rows: Row[] = [];
      for (const pid of productIds) {
        const b = before.find((x) => x.productId === pid);
        let bal = b ? q3(n(b._sum.qtyIn) + n(b._sum.freeIn) - n(b._sum.qtyOut) - n(b._sum.freeOut)) : 0;
        const name = prod.get(pid)?.name ?? '?';
        rows.push({ product: name, date: iso(f.from), type: 'Opening', docType: null, docId: null, docNo: '', batch: '', inQty: 0, outQty: 0, balance: bal });
        for (const m of moves.filter((x) => x.productId === pid)) {
          const inQ = q3(n(m.qtyIn) + n(m.freeIn));
          const outQ = q3(n(m.qtyOut) + n(m.freeOut));
          bal = q3(bal + inQ - outQ);
          rows.push({
            product: name, date: iso(m.date), type: DOC_TYPE_LABEL[m.sourceType] ?? m.sourceType, docType: m.sourceType === 'OPENING' ? null : m.sourceType,
            docId: m.sourceType === 'OPENING' ? null : m.sourceId, docNo: docNo(m.sourceType, m.sourceId) ?? '', batch: m.batch.batchNo, inQty: inQ, outQty: outQ, balance: bal,
          });
        }
      }
      return rows;
    },
  },
  {
    key: 'production',
    title: 'Production register',
    section: 'Stock',
    description: 'Completed production runs: quantity made and rejected in QC, material, labour and overhead cost, and cost per unit of the finished batch.',
    filters: ['period', 'product'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Production', type: 'text', link: { idKey: 'productionId', type: 'PRODUCTION' } },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'qc', label: 'QC', type: 'text' },
      { key: 'planned', label: 'Planned', type: 'qty', total: true },
      { key: 'produced', label: 'Made (passed)', type: 'qty', total: true },
      { key: 'rejected', label: 'Rejected', type: 'qty', total: true },
      { key: 'yieldPct', label: 'Yield %', type: 'pct', ratio: { num: 'produced', den: 'planned' } },
      { key: 'material', label: 'Material', type: 'money', total: true },
      { key: 'conversion', label: 'Labour + overhead', type: 'money', total: true },
      { key: 'total', label: 'Total cost', type: 'money', total: true },
      { key: 'unitCost', label: 'Cost / unit', type: 'money' },
    ],
    groupBy: [{ key: 'product', label: 'Product' }, { key: 'qc', label: 'QC' }],
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const rows = await db.production.findMany({ where: { companyId, status: 'COMPLETED', docDate: period(f), ...(f.productId ? { productId: f.productId } : {}) }, orderBy: [{ docDate: 'asc' }, { id: 'asc' }] });
      const QC: Record<string, string> = { PASSED: 'Passed', PARTIAL: 'Part rejected', FAILED: 'Failed', PENDING: 'Pending' };
      return rows.map((p) => {
        const conversion = r2(n(p.labourCost) + n(p.overheadCost));
        return {
          productionId: p.id, date: iso(p.docDate), docNo: p.docNo, product: prod.get(p.productId)?.name ?? '?', batch: p.batchNo ?? '', qc: QC[p.qcStatus] ?? p.qcStatus,
          planned: n(p.plannedQty), produced: n(p.producedQty), rejected: n(p.rejectedQty), material: n(p.materialCost), conversion, total: r2(n(p.materialCost) + conversion), unitCost: n(p.unitCost),
        };
      });
    },
  },
  {
    key: 'material-variance',
    title: 'Material consumption & variance',
    section: 'Stock',
    description: 'Materials used in production against the BOM standard for what was made: extra (or less) used, and its value at cost.',
    filters: ['period', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Production', type: 'text', link: { idKey: 'productionId', type: 'PRODUCTION' } },
      { key: 'finished', label: 'Made', type: 'text' },
      { key: 'material', label: 'Material', type: 'text' },
      { key: 'standard', label: 'Standard', type: 'qty', total: true },
      { key: 'actual', label: 'Used', type: 'qty', total: true },
      { key: 'diff', label: 'Over (+) / under (−)', type: 'qty', total: true },
      { key: 'value', label: 'Value used', type: 'money', total: true },
      { key: 'diffValue', label: 'Variance value', type: 'money', total: true },
    ],
    groupBy: [{ key: 'material', label: 'Material' }, { key: 'finished', label: 'Finished product' }, { key: 'docNo', label: 'Production' }],
    defaultGroup: 'material',
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.productionLine.findMany({
        where: { ...productWhere(f), production: { companyId, status: 'COMPLETED', docDate: period(f) } },
        include: { production: { select: { id: true, docNo: true, docDate: true, productId: true } } },
        orderBy: [{ production: { docDate: 'asc' } }, { productionId: 'asc' }, { lineNo: 'asc' }],
      });
      // Several batches of one material on a run share its standard: count it once per run and material.
      const m = new Map<string, Row>();
      for (const l of lines) {
        const k = `${l.productionId}|${l.productId}`;
        const r = m.get(k) ?? {
          productionId: l.production.id, date: iso(l.production.docDate), docNo: l.production.docNo, finished: prod.get(l.production.productId)?.name ?? '?',
          material: prod.get(l.productId)?.name ?? '?', standard: n(l.standardQty), actual: 0, value: 0,
        };
        r.actual = q3(Number(r.actual) + n(l.actualQty));
        r.value = r2(Number(r.value) + n(l.value));
        m.set(k, r);
      }
      return [...m.values()].map((r) => {
        const rate = Number(r.actual) ? Number(r.value) / Number(r.actual) : 0;
        const diff = q3(Number(r.actual) - Number(r.standard));
        return { ...r, diff, diffValue: r2(diff * rate) };
      });
    },
  },
  {
    key: 'stock-adjustments',
    title: 'Stock adjustments (shortage / excess)',
    section: 'Stock',
    description: 'Posted stock counts, adjustments and write-offs: what was found short or in excess, and its value at cost.',
    filters: ['period', 'godown', 'product', 'category', 'manufacturer'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'countId', type: 'STOCK_COUNT' } },
      { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'godown', label: 'Godown', type: 'text' },
      { key: 'reason', label: 'Reason', type: 'text', hidden: true },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', hidden: true },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'result', label: 'Result', type: 'text' },
      { key: 'systemQty', label: 'Book stock', type: 'qty' },
      { key: 'countedQty', label: 'Counted', type: 'qty' },
      { key: 'diffQty', label: 'Difference', type: 'qty', total: true },
      { key: 'excess', label: 'Excess value', type: 'money', total: true },
      { key: 'shortage', label: 'Shortage value', type: 'money', total: true },
      { key: 'net', label: 'Net (+/−)', type: 'money', total: true },
    ],
    groupBy: [{ key: 'result', label: 'Result' }, { key: 'kind', label: 'Kind' }, { key: 'godown', label: 'Godown' }, { key: 'product', label: 'Product' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'docNo', label: 'Document' }],
    async run(db, companyId, f) {
      const prod = await productInfo(db, companyId);
      const lines = await db.stockCountLine.findMany({
        where: { ...productWhere(f), count: { companyId, status: 'POSTED', docDate: period(f), ...(f.godownId ? { godownId: f.godownId } : {}) }, NOT: { diffQty: 0 } },
        include: { count: { include: { godown: { select: { name: true } } } }, batch: { select: { batchNo: true } } },
        orderBy: [{ count: { docDate: 'asc' } }, { countId: 'asc' }, { lineNo: 'asc' }],
      });
      const KIND: Record<string, string> = { COUNT: 'Stock count', ADJUSTMENT: 'Adjustment', WRITE_OFF: 'Write-off' };
      return lines.map((l) => {
        const diff = n(l.diffQty);
        const value = r2(diff * n(l.costRate));
        const p = prod.get(l.productId);
        return {
          countId: l.countId, date: iso(l.count.docDate), docNo: l.count.docNo, kind: KIND[l.count.kind] ?? l.count.kind, godown: l.count.godown?.name ?? '',
          reason: l.count.reason ?? '', product: p?.name ?? '?', manufacturer: p?.manufacturerName ?? '', batch: l.batch.batchNo,
          result: l.count.kind === 'WRITE_OFF' ? 'Written off' : diff > 0 ? 'Excess' : 'Shortage',
          systemQty: n(l.systemQty), countedQty: l.countedQty == null ? null : n(l.countedQty), diffQty: diff,
          excess: value > 0 ? value : 0, shortage: value < 0 ? -value : 0, net: value,
        };
      });
    },
  },
  {
    key: 'expiry-damage',
    title: 'Expiry & damage register',
    section: 'Stock',
    description: 'Expired and damaged goods held in damage godowns, with the supplier they came from: what to send back or claim. Not part of saleable stock or stock value.',
    filters: ['asOf', 'supplier', 'product', 'manufacturer'],
    columns: [
      { key: 'godown', label: 'Godown', type: 'text', hidden: true },
      { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'batch', label: 'Batch', type: 'text' },
      { key: 'expiry', label: 'Expiry', type: 'date' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'qty', label: 'Qty', type: 'qty', total: true },
      { key: 'costRate', label: 'Cost', type: 'money' },
      { key: 'value', label: 'Value at cost', type: 'money', total: true },
      { key: 'mrpValue', label: 'Value at MRP', type: 'money', total: true },
    ],
    groupBy: [{ key: 'supplier', label: 'Supplier (to claim from)' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'status', label: 'Status' }, { key: 'godown', label: 'Godown' }],
    defaultGroup: 'supplier',
    async run(db, companyId, f) {
      const [prod, godowns] = await Promise.all([productInfo(db, companyId), db.godown.findMany({ where: { companyId, isSaleable: false } })]);
      if (!godowns.length) return [];
      const moves = await db.stockMovement.groupBy({
        by: ['batchId', 'productId', 'godownId'],
        where: { companyId, date: { lte: f.asOf }, godownId: { in: godowns.map((g) => g.id) }, ...productWhere(f) },
        _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true },
      });
      const held = moves.map((m) => ({ ...m, qty: q3(n(m._sum.qtyIn) + n(m._sum.freeIn) - n(m._sum.qtyOut) - n(m._sum.freeOut)) })).filter((m) => m.qty > 0.0005);
      const batchIds = held.map((m) => m.batchId);
      const [batches, lastBuy] = await Promise.all([
        db.batch.findMany({ where: { id: { in: batchIds } } }),
        db.purchaseLine.findMany({
          where: { batchId: { in: batchIds }, purchase: { status: 'SAVED' } },
          select: { batchId: true, purchase: { select: { docDate: true, supplierId: true, supplier: { select: { name: true } } } } },
          orderBy: { purchase: { docDate: 'desc' } },
        }),
      ]);
      const rows: Row[] = [];
      for (const m of held) {
        const buy = lastBuy.find((x) => x.batchId === m.batchId);
        if (f.partyId && buy?.purchase.supplierId !== f.partyId) continue;
        const b = batches.find((x) => x.id === m.batchId)!;
        const p = prod.get(m.productId);
        const expired = !!b.expiryDate && b.expiryDate <= f.asOf;
        rows.push({
          godown: godowns.find((g) => g.id === m.godownId)?.name ?? '', supplier: buy?.purchase.supplier.name ?? 'Not bought (opening stock)', manufacturer: p?.manufacturerName ?? '',
          product: p?.name ?? '?', batch: b.batchNo, expiry: iso(b.expiryDate), status: expired ? 'Expired' : 'Damaged / not expired',
          qty: m.qty, costRate: r2(n(b.costRate)), value: r2(m.qty * n(b.costRate)), mrpValue: r2(m.qty * n(b.mrp)),
        });
      }
      return rows.sort((a, b) => String(a.supplier).localeCompare(String(b.supplier)) || String(a.product).localeCompare(String(b.product)));
    },
  },
  // ---------------- GST ----------------
  {
    key: 'gst-outward',
    title: 'GST sales register (GSTR-1)',
    section: 'GST',
    description: 'Outward supplies line by line, sales returns as negatives. Group by rate, HSN (HSN summary) or B2B/B2C for GSTR-1.',
    filters: ['period', 'customer'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'party', label: 'Customer', type: 'text' },
      { key: 'gstin', label: 'GSTIN', type: 'text' },
      { key: 'b2b', label: 'B2B / B2C', type: 'text', hidden: true },
      { key: 'supply', label: 'Supply', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'hsn', label: 'HSN', type: 'text' },
      { key: 'rate', label: 'GST rate', type: 'text' },
      ...GST_COLS,
    ],
    groupBy: [{ key: 'rate', label: 'GST rate' }, { key: 'hsn', label: 'HSN (HSN summary)' }, { key: 'b2b', label: 'B2B / B2C' }, { key: 'supply', label: 'Intra / inter-state' }, { key: 'month', label: 'Month' }, { key: 'docNo', label: 'Document' }],
    defaultGroup: 'rate',
    run: outwardRows,
  },
  {
    key: 'gst-inward',
    title: 'GST purchase register (input credit)',
    section: 'GST',
    description: 'Inward supplies with input GST: purchases, purchase returns (negative) and expense vouchers with GST.',
    filters: ['period', 'supplier'],
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'docNo', label: 'Document', type: 'text', link: { idKey: 'docId', typeKey: 'docType' } },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'party', label: 'Supplier / expense', type: 'text' },
      { key: 'ref', label: 'Supplier invoice', type: 'text' },
      { key: 'gstin', label: 'GSTIN', type: 'text' },
      { key: 'source', label: 'Goods / services', type: 'text', hidden: true },
      { key: 'month', label: 'Month', type: 'text', hidden: true },
      { key: 'hsn', label: 'HSN', type: 'text' },
      { key: 'rate', label: 'GST rate', type: 'text' },
      ...GST_COLS,
    ],
    groupBy: [{ key: 'rate', label: 'GST rate' }, { key: 'party', label: 'Supplier / expense' }, { key: 'source', label: 'Goods / services' }, { key: 'hsn', label: 'HSN' }, { key: 'month', label: 'Month' }],
    defaultGroup: 'rate',
    run: inwardRows,
  },
  {
    key: 'gst-summary',
    title: 'GST summary (GSTR-3B)',
    section: 'GST',
    description: 'Month by month: output GST on sales, input GST on purchases and expenses, and the net GST payable.',
    filters: ['period'],
    columns: [
      { key: 'month', label: 'Month', type: 'text' },
      { key: 'outTaxable', label: 'Outward taxable', type: 'money', total: true },
      { key: 'outTax', label: 'Output GST', type: 'money', total: true },
      { key: 'inTaxable', label: 'Inward taxable', type: 'money', total: true },
      { key: 'inTax', label: 'Input GST (ITC)', type: 'money', total: true },
      { key: 'net', label: 'Net payable', type: 'money', total: true },
    ],
    groupBy: [],
    async run(db, companyId, f) {
      const [out, inw] = await Promise.all([outwardRows(db, companyId, f), inwardRows(db, companyId, f)]);
      const months = new Map<string, { outTaxable: number; outTax: number; inTaxable: number; inTax: number }>();
      const add = (m: string, k: 'outTaxable' | 'outTax' | 'inTaxable' | 'inTax', v: number) => {
        const t = months.get(m) ?? { outTaxable: 0, outTax: 0, inTaxable: 0, inTax: 0 };
        t[k] = r2(t[k] + v);
        months.set(m, t);
      };
      for (const r of out) { add(String(r.month), 'outTaxable', Number(r.taxable)); add(String(r.month), 'outTax', Number(r.tax)); }
      for (const r of inw) { add(String(r.month), 'inTaxable', Number(r.taxable)); add(String(r.month), 'inTax', Number(r.tax)); }
      return [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, t]) => ({ month: m, ...t, net: r2(t.outTax - t.inTax) }));
    },
  },
];
