import { qrSvg } from './qr';
import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Query } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { SettingsService } from '../settings/settings.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { amountInWords } from '../purchase/purchase-calc';
import { SALEABLE } from '../stock/stock.service';

/** A column of the item table, and the print setting that can hide it. */
interface Col { key: string; label: string; align?: 'r'; hideWhen?: string }
type Cell = string | number | null;
export interface PrintDoc {
  type: string;
  id: number;
  title: string;
  subtitle: string | null;
  docNo: string;
  docDate: Date;
  status: string;
  /** Sales invoices use the invoice paper/copies; everything else the document paper. */
  isInvoice: boolean;
  party: { label: string; name: string; lines: string[] } | null;
  meta: [string, string][];
  columns: Col[];
  lines: Record<string, Cell>[];
  taxSummary: { rate: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number }[] | null;
  interState: boolean;
  totals: { label: string; value: number; grand?: boolean }[];
  amountInWords: string | null;
  notes: string[];
  /** Terms and bank details belong on invoices, orders and quotations. */
  showTerms: boolean;
  /** E-invoice signed QR as an SVG (printed with the IRN). */
  qrSvg?: string | null;
}

const MENU: Record<string, string> = {
  SALE: 'inventory.sale', PURCHASE: 'inventory.purchase', SALES_RETURN: 'inventory.salesReturn', PURCHASE_RETURN: 'inventory.purchaseReturn',
  RECEIPT: 'accounts.receipt', PAYMENT: 'accounts.payment', CREDIT_NOTE: 'accounts.creditNote', DEBIT_NOTE: 'accounts.debitNote',
  JOURNAL: 'accounts.journal', EXPENSE: 'accounts.expense', SALES_ORDER: 'inventory.salesOrder', QUOTATION: 'inventory.quotation', PURCHASE_ORDER: 'inventory.purchaseOrder',
  DELIVERY_CHALLAN: 'inventory.deliveryChallan', TRANSFER: 'inventory.stockTransfer', STOCK_COUNT: 'inventory.stockCount',
  DISPATCH: 'inventory.dispatch',
};
const n = (v: unknown) => Number(v ?? 0);
const MODE: Record<string, string> = { CASH: 'Cash', CHEQUE: 'Cheque', BANK: 'Bank transfer', UPI: 'UPI', NOTE: 'Adjustment' };
const exp = (d: Date | null) => (d ? `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(2)}` : '');
const dmy = (d: Date | null) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('/') : '');
const addr = (p: { address1?: string | null; address2?: string | null; city?: string | null; pincode?: string | null }) => [p.address1, p.address2, p.city, p.pincode].filter(Boolean).join(', ');

/** GST rate-wise totals of item lines. */
function taxSummary(lines: { gstPct: unknown; taxableAmount: unknown; cgstAmount: unknown; sgstAmount: unknown; igstAmount: unknown; cessAmount: unknown }[]) {
  const m = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number }>();
  for (const l of lines) {
    const k = n(l.gstPct);
    const t = m.get(k) ?? { rate: k, taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 };
    t.taxable += n(l.taxableAmount); t.cgst += n(l.cgstAmount); t.sgst += n(l.sgstAmount); t.igst += n(l.igstAmount); t.cess += n(l.cessAmount);
    m.set(k, t);
  }
  return [...m.values()].sort((a, b) => a.rate - b.rate);
}

/** Totals block of a GST document (sale, purchase, return). */
function gstTotals(d: { grossAmount: unknown; itemDiscAmount: unknown; cashDiscAmount: unknown; taxableAmount: unknown; cgstAmount: unknown; sgstAmount: unknown; igstAmount: unknown; cessAmount: unknown; roundOff: unknown; netAmount: unknown; freightAmount?: unknown; otherCharges?: unknown; isInterState: boolean }) {
  const t: PrintDoc['totals'] = [{ label: 'Gross', value: n(d.grossAmount) }];
  if (n(d.itemDiscAmount)) t.push({ label: 'Item discount', value: -n(d.itemDiscAmount) });
  if (n(d.cashDiscAmount)) t.push({ label: 'Cash discount', value: -n(d.cashDiscAmount) });
  t.push({ label: 'Taxable value', value: n(d.taxableAmount) });
  if (d.isInterState) t.push({ label: 'IGST', value: n(d.igstAmount) });
  else t.push({ label: 'CGST', value: n(d.cgstAmount) }, { label: 'SGST', value: n(d.sgstAmount) });
  if (n(d.cessAmount)) t.push({ label: 'Cess', value: n(d.cessAmount) });
  const other = n(d.freightAmount) + n(d.otherCharges);
  if (other) t.push({ label: 'Freight / other', value: other });
  if (n(d.roundOff)) t.push({ label: 'Round off', value: n(d.roundOff) });
  t.push({ label: 'Total', value: n(d.netAmount), grand: true });
  return t;
}

const ITEM_COLS: Col[] = [
  { key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'hsn', label: 'HSN', hideWhen: 'print.showHsn' },
  { key: 'batch', label: 'Batch', hideWhen: 'print.showBatch' }, { key: 'exp', label: 'Exp', hideWhen: 'print.showBatch' },
  { key: 'qty', label: 'Qty', align: 'r' }, { key: 'free', label: 'Free', align: 'r', hideWhen: 'print.showFree' },
  { key: 'mrp', label: 'MRP', align: 'r', hideWhen: 'print.showMrp' }, { key: 'rate', label: 'Rate', align: 'r' },
  { key: 'disc', label: 'Disc%', align: 'r', hideWhen: 'print.showDiscount' }, { key: 'taxable', label: 'Taxable', align: 'r' },
  { key: 'gst', label: 'GST%', align: 'r' }, { key: 'amount', label: 'Amount', align: 'r' },
];

/**
 * One print model for every document type. The web print page lays it out with the company's print settings
 * (paper, columns, copies, terms, bank details), so every document prints the same way.
 */
@Injectable()
export class PrintService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService, private readonly settings: SettingsService) {}

  async company(user: SessionUser) {
    return this.prisma.company.findUniqueOrThrow({
      where: { id: user.companyId },
      select: { name: true, address1: true, address2: true, city: true, pincode: true, stateCode: true, gstin: true, gstRegType: true, pan: true, fssai: true, phone: true, email: true },
    });
  }

  async one(user: SessionUser, type: string, id: number) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'print');
    const [company, settings, doc] = await Promise.all([this.company(user), this.settings.byPrefix(user, 'print.'), this.build(user, t, id)]);
    return { company, settings, docs: [doc] };
  }

  /** Customer portal (module 34): one invoice, with no staff right needed; the caller has checked it is the customer's own. */
  async invoiceForPortal(user: SessionUser, id: number) {
    const [company, settings, doc] = await Promise.all([this.company(user), this.settings.byPrefix(user, 'print.'), this.build(user, 'SALE', id)]);
    return { company, settings, docs: [doc] };
  }

  /** Every saved document of a type in a period (at most 200), for printing in one go. */
  async batch(user: SessionUser, type: string, from?: string, to?: string) {
    const t = this.type(type);
    await this.permissions.require(user, MENU[t], 'print');
    const f = from ? new Date(`${from.slice(0, 10)}T00:00:00Z`) : null;
    const e = to ? new Date(`${to.slice(0, 10)}T00:00:00Z`) : null;
    if (!f || !e || Number.isNaN(f.getTime()) || Number.isNaN(e.getTime())) throw new BadRequestException('Give a "from" and "to" date.');
    const where = { companyId: user.companyId, docDate: { gte: f, lte: e } };
    const ids = await this.idsFor(t, where);
    if (ids.length > 200) throw new BadRequestException(`${ids.length} documents in that period; print at most 200 at a time.`);
    const [company, settings] = await Promise.all([this.company(user), this.settings.byPrefix(user, 'print.')]);
    const docs: PrintDoc[] = [];
    for (const id of ids) docs.push(await this.build(user, t, id));
    return { company, settings, docs };
  }

  private type(type: string) {
    if (!MENU[type]) throw new BadRequestException(`Cannot print "${type}".`);
    return type;
  }

  private async idsFor(t: string, where: { companyId: number; docDate: { gte: Date; lte: Date } }) {
    const order = [{ docDate: 'asc' as const }, { id: 'asc' as const }];
    const pick = (rows: { id: number }[]) => rows.map((r) => r.id);
    const saved = { ...where, status: 'SAVED' };
    switch (t) {
      case 'SALE': return pick(await this.prisma.sale.findMany({ where: saved, orderBy: order, select: { id: true } }));
      case 'PURCHASE': return pick(await this.prisma.purchase.findMany({ where: saved, orderBy: order, select: { id: true } }));
      case 'SALES_RETURN': case 'PURCHASE_RETURN':
        return pick(await this.prisma.returnDoc.findMany({ where: { ...saved, kind: t === 'SALES_RETURN' ? 'SALES' : 'PURCHASE' }, orderBy: order, select: { id: true } }));
      case 'RECEIPT': case 'PAYMENT': case 'CREDIT_NOTE': case 'DEBIT_NOTE':
        return pick(await this.prisma.voucher.findMany({ where: { ...saved, type: t }, orderBy: order, select: { id: true } }));
      case 'JOURNAL': case 'EXPENSE': return pick(await this.prisma.journal.findMany({ where: { ...saved, type: t }, orderBy: order, select: { id: true } }));
      case 'SALES_ORDER': case 'QUOTATION':
        return pick(await this.prisma.salesOrder.findMany({ where: { ...where, status: { not: 'CANCELLED' }, kind: t === 'QUOTATION' ? 'QUOTE' : 'ORDER' }, orderBy: order, select: { id: true } }));
      case 'PURCHASE_ORDER': return pick(await this.prisma.purchaseOrder.findMany({ where: { ...where, status: { not: 'CANCELLED' } }, orderBy: order, select: { id: true } }));
      case 'DELIVERY_CHALLAN': return pick(await this.prisma.deliveryChallan.findMany({ where: saved, orderBy: order, select: { id: true } }));
      case 'TRANSFER': return pick(await this.prisma.stockTransfer.findMany({ where: saved, orderBy: order, select: { id: true } }));
      case 'DISPATCH': return pick(await this.prisma.dispatch.findMany({ where: { ...where, status: { not: 'CANCELLED' } }, orderBy: order, select: { id: true } }));
      case 'STOCK_COUNT': return pick(await this.prisma.stockCount.findMany({ where: { ...where, status: 'POSTED' }, orderBy: order, select: { id: true } }));
    }
    return [];
  }

  private notFound(): never {
    throw new NotFoundException('Document not found');
  }

  private async build(user: SessionUser, t: string, id: number): Promise<PrintDoc> {
    const c = user.companyId;
    const base = { type: t, id, notes: [] as string[], taxSummary: null, interState: false, amountInWords: null, showTerms: false, isInvoice: false, subtitle: null };

    if (t === 'SALE') {
      const s = await this.prisma.sale.findFirst({ where: { id, companyId: c }, include: { customer: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true } } } } } });
      if (!s) this.notFound();
      const company = await this.company(user);
      return {
        ...base, isInvoice: true, showTerms: true,
        title: company.gstRegType === 'COMPOSITION' ? 'BILL OF SUPPLY' : 'TAX INVOICE',
        subtitle: `${s.billType === 'CASH' ? 'Cash' : 'Credit'} bill`,
        docNo: s.docNo, docDate: s.docDate, status: s.status,
        party: {
          label: 'Bill to', name: s.customerName,
          lines: [s.customerAddress ?? '', s.customer.mobile ? `Ph ${s.customer.mobile}` : '', s.customerGstin ? `GSTIN ${s.customerGstin}` : 'Unregistered', s.customer.dlNo1 ? `DL ${s.customer.dlNo1}` : '', `Place of supply: ${s.placeOfSupply ?? ''}`].filter(Boolean),
        },
        meta: [
          ['Invoice no.', s.docNo], ['Date', dmy(s.docDate)], ...(s.dueDate ? [['Due date', dmy(s.dueDate)] as [string, string]] : []),
          ...(s.irnStatus === 'GENERATED' ? [['IRN', s.irn ?? ''], ['Ack no.', s.ackNo ?? ''], ['Ack date', dmy(s.ackDate)]] as [string, string][] : []),
          ...(s.ewbNo ? [['E-way bill', `${s.ewbNo}${s.ewbValidUpto ? ` (valid till ${dmy(s.ewbValidUpto)})` : ''}`]] as [string, string][] : []),
          ...(s.vehicleNo ? [['Vehicle', s.vehicleNo]] as [string, string][] : []),
        ],
        qrSvg: s.irnStatus === 'GENERATED' && s.signedQr ? qrSvg(s.signedQr) : null,
        columns: ITEM_COLS,
        lines: s.lines.map((l) => ({
          no: l.lineNo, item: l.product.name, hsn: l.hsnCode ?? '', batch: l.batchNo, exp: exp(l.expiryDate), qty: n(l.qty), free: n(l.freeQty) || null,
          mrp: n(l.mrp), rate: n(l.rate), disc: n(l.discPct) || null, taxable: n(l.taxableAmount), gst: n(l.gstPct), amount: n(l.lineTotal),
        })),
        taxSummary: taxSummary(s.lines), interState: s.isInterState, totals: gstTotals(s),
        amountInWords: amountInWords(n(s.netAmount)), notes: s.remarks ? [`Remarks: ${s.remarks}`] : [],
      };
    }

    if (t === 'PURCHASE') {
      const p = await this.prisma.purchase.findFirst({ where: { id, companyId: c }, include: { supplier: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true, hsnCode: true } } } } } });
      if (!p) this.notFound();
      return {
        ...base, title: 'PURCHASE', subtitle: 'Goods received note', docNo: p.docNo, docDate: p.docDate, status: p.status,
        party: { label: 'Supplier', name: p.supplier.name, lines: [addr(p.supplier), p.supplier.gstin ? `GSTIN ${p.supplier.gstin}` : 'Unregistered'].filter(Boolean) },
        meta: [['Purchase no.', p.docNo], ['Date', dmy(p.docDate)], ['Supplier invoice', p.supplierInvoiceNo], ['Invoice date', dmy(p.supplierInvoiceDate)]],
        columns: ITEM_COLS,
        lines: p.lines.map((l) => ({
          no: l.lineNo, item: l.product.name, hsn: l.product.hsnCode ?? '', batch: l.batchNo, exp: exp(l.expiryDate), qty: n(l.qty), free: n(l.freeQty) || null,
          mrp: n(l.mrp), rate: n(l.rate), disc: n(l.discPct) || null, taxable: n(l.taxableAmount), gst: n(l.gstPct), amount: n(l.lineTotal),
        })),
        taxSummary: taxSummary(p.lines), interState: p.isInterState, totals: gstTotals(p),
        amountInWords: amountInWords(n(p.netAmount)), notes: p.remarks ? [`Remarks: ${p.remarks}`] : [],
      };
    }

    if (t === 'SALES_RETURN' || t === 'PURCHASE_RETURN') {
      const r = await this.prisma.returnDoc.findFirst({ where: { id, companyId: c, kind: t === 'SALES_RETURN' ? 'SALES' : 'PURCHASE' }, include: { party: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true, hsnCode: true } } } } } });
      if (!r) this.notFound();
      const sales = t === 'SALES_RETURN';
      return {
        ...base, title: sales ? 'CREDIT NOTE' : 'DEBIT NOTE', subtitle: sales ? 'Sales return' : 'Purchase return', docNo: r.docNo, docDate: r.docDate, status: r.status,
        party: { label: sales ? 'Customer' : 'Supplier', name: r.partyName, lines: [addr(r.party), r.partyGstin ? `GSTIN ${r.partyGstin}` : 'Unregistered'].filter(Boolean) },
        meta: [['Return no.', r.docNo], ['Date', dmy(r.docDate)], ...(r.refBillNo ? [['Against', `${r.refBillNo}${r.refBillDate ? ` (${dmy(r.refBillDate)})` : ''}`] as [string, string]] : [])],
        columns: [...ITEM_COLS.filter((x) => x.key !== 'mrp'), { key: 'cond', label: 'Condition' }],
        lines: r.lines.map((l) => ({
          no: l.lineNo, item: l.product.name, hsn: l.product.hsnCode ?? '', batch: l.batchNo, exp: exp(l.expiryDate), qty: n(l.qty), free: n(l.freeQty) || null,
          rate: n(l.rate), disc: n(l.discPct) || null, taxable: n(l.taxableAmount), gst: n(l.gstPct), amount: n(l.lineTotal), cond: l.condition === 'SALEABLE' ? '' : l.condition.toLowerCase(),
        })),
        taxSummary: taxSummary(r.lines), interState: r.isInterState, totals: gstTotals(r),
        amountInWords: amountInWords(n(r.netAmount)), notes: r.remarks ? [`Remarks: ${r.remarks}`] : [],
      };
    }

    if (['RECEIPT', 'PAYMENT', 'CREDIT_NOTE', 'DEBIT_NOTE'].includes(t)) {
      const v = await this.prisma.voucher.findFirst({ where: { id, companyId: c, type: t }, include: { party: true, account: { select: { name: true } }, allocations: true } });
      if (!v) this.notFound();
      const title = { RECEIPT: 'RECEIPT', PAYMENT: 'PAYMENT VOUCHER', CREDIT_NOTE: 'CREDIT NOTE', DEBIT_NOTE: 'DEBIT NOTE' }[t]!;
      const meta: [string, string][] = [['Voucher no.', v.docNo], ['Date', dmy(v.docDate)]];
      if (v.mode !== 'NOTE') meta.push(['Mode', MODE[v.mode] ?? v.mode]);
      if (v.account) meta.push([t === 'RECEIPT' ? 'Received into' : 'Paid from', v.account.name]);
      if (v.chequeNo) meta.push(['Cheque', `${v.chequeNo}${v.chequeDate ? ` dt ${dmy(v.chequeDate)}` : ''}${v.bankName ? `, ${v.bankName}` : ''}`]);
      if (v.reference) meta.push(['Reference', v.reference]);
      const onAccount = n(v.amount) - v.allocations.reduce((s, a) => s + n(a.amount), 0);
      return {
        ...base, title, docNo: v.docNo, docDate: v.docDate, status: v.status,
        subtitle: t === 'RECEIPT' ? `Received with thanks from ${v.party.name}` : t === 'PAYMENT' ? `Paid to ${v.party.name}` : v.reason,
        party: { label: t === 'RECEIPT' || t === 'CREDIT_NOTE' ? 'Customer' : 'Supplier', name: v.party.name, lines: [addr(v.party), v.party.gstin ? `GSTIN ${v.party.gstin}` : ''].filter(Boolean) },
        meta, columns: [{ key: 'bill', label: 'Against bill' }, { key: 'amount', label: 'Amount', align: 'r' }],
        lines: [...v.allocations.map((a) => ({ bill: a.billNo, amount: n(a.amount) })), ...(onAccount > 0.004 ? [{ bill: 'On account (advance)', amount: Math.round(onAccount * 100) / 100 }] : [])],
        totals: [{ label: 'Amount', value: n(v.amount), grand: true }], amountInWords: amountInWords(n(v.amount)),
        notes: [v.reason && (t === 'CREDIT_NOTE' || t === 'DEBIT_NOTE') ? `Reason: ${v.reason}` : '', v.narration ? `Narration: ${v.narration}` : ''].filter(Boolean),
      };
    }

    if (t === 'JOURNAL' || t === 'EXPENSE') {
      const j = await this.prisma.journal.findFirst({ where: { id, companyId: c, type: t }, include: { account: { select: { name: true } }, lines: { orderBy: { lineNo: 'asc' }, include: { ledger: { select: { name: true } } } } } });
      if (!j) this.notFound();
      if (t === 'JOURNAL') {
        return {
          ...base, title: 'JOURNAL VOUCHER', docNo: j.docNo, docDate: j.docDate, status: j.status, party: null,
          meta: [['Voucher no.', j.docNo], ['Date', dmy(j.docDate)]],
          columns: [{ key: 'ledger', label: 'Account' }, { key: 'dr', label: 'Debit', align: 'r' }, { key: 'cr', label: 'Credit', align: 'r' }],
          lines: j.lines.map((l) => ({ ledger: l.ledger.name, dr: n(l.debit) || null, cr: n(l.credit) || null })),
          totals: [{ label: 'Total', value: n(j.amount), grand: true }], amountInWords: amountInWords(n(j.amount)), notes: j.narration ? [`Narration: ${j.narration}`] : [],
        };
      }
      return {
        ...base, title: 'EXPENSE VOUCHER', docNo: j.docNo, docDate: j.docDate, status: j.status, party: null,
        meta: [['Voucher no.', j.docNo], ['Date', dmy(j.docDate)], ['Paid by', MODE[j.mode ?? ''] ?? j.mode ?? ''], ['Paid from', j.account?.name ?? ''], ...(j.reference || j.chequeNo ? [['Reference', j.chequeNo ?? j.reference ?? ''] as [string, string]] : [])],
        columns: [{ key: 'ledger', label: 'Expense' }, { key: 'amount', label: 'Amount', align: 'r' }, { key: 'gst', label: 'GST%', align: 'r' }, { key: 'tax', label: 'GST', align: 'r' }, { key: 'total', label: 'Total', align: 'r' }],
        lines: j.lines.map((l) => ({ ledger: l.ledger.name, amount: n(l.debit), gst: n(l.gstPct) || null, tax: n(l.taxAmount) || null, total: n(l.debit) + n(l.taxAmount) })),
        totals: [{ label: 'Paid', value: n(j.amount), grand: true }], amountInWords: amountInWords(n(j.amount)), notes: j.narration ? [`Narration: ${j.narration}`] : [],
      };
    }

    // Orders and quotations: items with qty, rate and value before GST
    const orderCols: Col[] = [
      { key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', align: 'r' }, { key: 'free', label: 'Free', align: 'r', hideWhen: 'print.showFree' },
      { key: 'rate', label: 'Rate', align: 'r' }, { key: 'disc', label: 'Disc%', align: 'r', hideWhen: 'print.showDiscount' }, { key: 'amount', label: 'Amount', align: 'r' },
    ];
    if (t === 'DELIVERY_CHALLAN') {
      const d = await this.prisma.deliveryChallan.findFirst({
        where: { id, companyId: c },
        include: { customer: true, godown: { select: { name: true } }, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true, hsnCode: true } }, batch: true } } },
      });
      if (!d) this.notFound();
      const order = d.orderId ? await this.prisma.salesOrder.findUnique({ where: { id: d.orderId }, select: { docNo: true } }) : null;
      const value = d.lines.reduce((s, l) => s + n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100), 0);
      return {
        ...base, title: 'DELIVERY CHALLAN', subtitle: 'Goods sent for supply; tax invoice to follow', docNo: d.docNo, docDate: d.docDate, status: d.status,
        party: { label: 'Deliver to', name: d.customerName, lines: [addr(d.customer), d.customer.mobile ? `Ph ${d.customer.mobile}` : '', d.customer.gstin ? `GSTIN ${d.customer.gstin}` : 'Unregistered'].filter(Boolean) },
        meta: [['Challan no.', d.docNo], ['Date', dmy(d.docDate)], ...(d.vehicleNo ? [['Vehicle', d.vehicleNo] as [string, string]] : []), ...(order ? [['Against order', order.docNo] as [string, string]] : []), ...(d.godown ? [['From', d.godown.name] as [string, string]] : [])],
        columns: [
          { key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'hsn', label: 'HSN', hideWhen: 'print.showHsn' }, { key: 'batch', label: 'Batch', hideWhen: 'print.showBatch' },
          { key: 'exp', label: 'Exp', hideWhen: 'print.showBatch' }, { key: 'qty', label: 'Qty', align: 'r' }, { key: 'free', label: 'Free', align: 'r', hideWhen: 'print.showFree' },
          { key: 'mrp', label: 'MRP', align: 'r', hideWhen: 'print.showMrp' }, { key: 'rate', label: 'Rate', align: 'r' }, { key: 'amount', label: 'Value', align: 'r' },
        ],
        lines: d.lines.map((l) => ({
          no: l.lineNo, item: l.product.name, hsn: l.product.hsnCode ?? '', batch: l.batch.batchNo, exp: exp(l.batch.expiryDate), qty: n(l.qty), free: n(l.freeQty) || null,
          mrp: n(l.batch.mrp), rate: n(l.rate), amount: Math.round(n(l.qty) * n(l.rate) * (1 - n(l.discPct) / 100) * 100) / 100,
        })),
        totals: [{ label: 'Approx. value before GST', value: Math.round(value * 100) / 100, grand: true }],
        notes: [d.remarks ? `Remarks: ${d.remarks}` : '', 'Not a tax invoice. Received the above goods in good condition.', 'Receiver\'s signature: ____________________'].filter(Boolean),
      };
    }

    if (t === 'DISPATCH') {
      const d = await this.prisma.dispatch.findFirst({ where: { id, companyId: c }, include: { items: { orderBy: { seq: 'asc' } } } });
      if (!d) this.notFound();
      const parties = await this.prisma.party.findMany({ where: { id: { in: d.items.map((i) => i.partyId) } }, include: { area: true } });
      const total = d.items.reduce((s, i) => s + n(i.amount), 0);
      return {
        ...base, title: 'LOAD SHEET', subtitle: 'Delivery trip', docNo: d.docNo, docDate: d.docDate, status: d.status, party: null,
        meta: [
          ['Trip no.', d.docNo], ['Date', dmy(d.docDate)], ...(d.vehicleNo ? [['Vehicle', d.vehicleNo] as [string, string]] : []),
          ...(d.driverName ? [['Driver', `${d.driverName}${d.driverMobile ? ` · ${d.driverMobile}` : ''}`] as [string, string]] : []),
          ...(d.deliveryBy ? [['Delivery by', d.deliveryBy] as [string, string]] : []), ...(d.route ? [['Route', d.route] as [string, string]] : []),
        ],
        columns: [
          { key: 'no', label: '#' }, { key: 'doc', label: 'Bill / challan' }, { key: 'party', label: 'Customer' }, { key: 'area', label: 'Area' },
          { key: 'pkgs', label: 'Pkgs', align: 'r' }, { key: 'amount', label: 'Amount', align: 'r' }, { key: 'sign', label: 'Received by (sign) / collected' },
        ],
        lines: d.items.map((i) => {
          const p = parties.find((x) => x.id === i.partyId);
          return { no: i.seq, doc: i.docNo, party: i.partyName, area: p?.area?.name ?? p?.city ?? '', pkgs: i.packages || null, amount: n(i.amount), sign: '' };
        }),
        totals: [{ label: `${d.items.length} documents · ${d.items.reduce((s, i) => s + i.packages, 0)} packages`, value: Math.round(total * 100) / 100, grand: true }],
        notes: [d.remarks ? `Remarks: ${d.remarks}` : '', 'Loaded by: ____________     Driver: ____________     Checked on return: ____________'].filter(Boolean),
      };
    }

    if (t === 'TRANSFER') {
      const s = await this.prisma.stockTransfer.findFirst({ where: { id, companyId: c }, include: { fromGodown: true, toGodown: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true } }, batch: true } } } });
      if (!s) this.notFound();
      const value = s.lines.reduce((x, l) => x + n(l.qty) * n(l.batch.costRate), 0);
      return {
        ...base, title: 'STOCK TRANSFER', subtitle: `${s.fromGodown.name} → ${s.toGodown.name}`, docNo: s.docNo, docDate: s.docDate, status: s.status, party: null,
        meta: [['Transfer no.', s.docNo], ['Date', dmy(s.docDate)], ['From', s.fromGodown.name], ['To', s.toGodown.name], ...(s.reason ? [['Reason', s.reason] as [string, string]] : [])],
        columns: [{ key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'batch', label: 'Batch' }, { key: 'exp', label: 'Exp' }, { key: 'qty', label: 'Qty', align: 'r' }, { key: 'cost', label: 'Cost', align: 'r' }, { key: 'amount', label: 'Value', align: 'r' }],
        lines: s.lines.map((l) => ({ no: l.lineNo, item: l.product.name, batch: l.batch.batchNo, exp: exp(l.batch.expiryDate), qty: n(l.qty), cost: n(l.batch.costRate), amount: Math.round(n(l.qty) * n(l.batch.costRate) * 100) / 100 })),
        totals: [{ label: 'Value at cost', value: Math.round(value * 100) / 100, grand: true }],
        notes: [s.remarks ? `Remarks: ${s.remarks}` : '', 'Issued by: ____________     Received by: ____________'].filter(Boolean),
      };
    }

    if (t === 'STOCK_COUNT') {
      const k = await this.prisma.stockCount.findFirst({ where: { id, companyId: c }, include: { godown: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true } }, batch: true } } } });
      if (!k) this.notFound();
      const title = { COUNT: 'STOCK COUNT SHEET', ADJUSTMENT: 'STOCK ADJUSTMENT', WRITE_OFF: 'STOCK WRITE-OFF' }[k.kind] ?? 'STOCK COUNT';
      const net = k.lines.reduce((s, l) => s + n(l.diffQty) * n(l.costRate), 0);
      // A draft count prints as a blank sheet to count against (book stock hidden so the count is honest).
      const sheet = k.kind === 'COUNT' && k.status === 'DRAFT';
      return {
        ...base, title, subtitle: k.godown?.name ?? null, docNo: k.docNo, docDate: k.docDate, status: k.status, party: null,
        meta: [['No.', k.docNo], ['Date', dmy(k.docDate)], ['Godown', k.godown?.name ?? ''], ...(k.reason ? [['Reason', k.reason] as [string, string]] : [])],
        columns: sheet
          ? [{ key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'batch', label: 'Batch' }, { key: 'exp', label: 'Exp' }, { key: 'counted', label: 'Counted', align: 'r' }]
          : [{ key: 'no', label: '#' }, { key: 'item', label: 'Item' }, { key: 'batch', label: 'Batch' }, { key: 'exp', label: 'Exp' }, { key: 'system', label: 'Book', align: 'r' }, { key: 'counted', label: 'Counted', align: 'r' }, { key: 'diff', label: 'Diff', align: 'r' }, { key: 'amount', label: 'Value', align: 'r' }],
        lines: k.lines.map((l) => ({
          no: l.lineNo, item: l.product.name, batch: l.batch.batchNo, exp: exp(l.batch.expiryDate), system: n(l.systemQty),
          counted: sheet ? (l.countedQty == null ? '' : n(l.countedQty)) : l.countedQty == null ? null : n(l.countedQty), diff: n(l.diffQty) || null,
          amount: Math.round(n(l.diffQty) * n(l.costRate) * 100) / 100 || null,
        })),
        totals: sheet ? [] : [{ label: net >= 0 ? 'Net excess at cost' : 'Net shortage at cost', value: Math.round(Math.abs(net) * 100) / 100, grand: true }],
        notes: [k.remarks ? `Remarks: ${k.remarks}` : '', 'Counted by: ____________     Checked by: ____________'].filter(Boolean),
      };
    }

    if (t === 'SALES_ORDER' || t === 'QUOTATION') {
      const o = await this.prisma.salesOrder.findFirst({ where: { id, companyId: c, kind: t === 'QUOTATION' ? 'QUOTE' : 'ORDER' }, include: { customer: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true } } } } } });
      if (!o) this.notFound();
      const quote = t === 'QUOTATION';
      return {
        ...base, showTerms: true, title: quote ? 'QUOTATION' : 'SALES ORDER', subtitle: quote ? 'Prices before GST' : 'Order confirmation', docNo: o.docNo, docDate: o.docDate, status: o.status,
        party: { label: 'To', name: o.customerName, lines: [addr(o.customer), o.customer.gstin ? `GSTIN ${o.customer.gstin}` : ''].filter(Boolean) },
        meta: [[quote ? 'Quotation no.' : 'Order no.', o.docNo], ['Date', dmy(o.docDate)], ...(quote && o.validUntil ? [['Valid until', dmy(o.validUntil)] as [string, string]] : []), ...(!quote && o.deliveryDate ? [['Deliver by', dmy(o.deliveryDate)] as [string, string]] : []), ...(o.reference ? [['Your ref.', o.reference] as [string, string]] : [])],
        columns: orderCols,
        lines: o.lines.map((l) => ({ no: l.lineNo, item: l.product.name, qty: n(l.qty), free: n(l.freeQty) || null, rate: n(l.rate), disc: n(l.discPct) || null, amount: n(l.amount) })),
        totals: [{ label: 'Value before GST', value: n(o.amount), grand: true }], amountInWords: null,
        notes: [o.remarks ? `Remarks: ${o.remarks}` : '', 'GST extra as applicable.'].filter(Boolean),
      };
    }
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId: c }, include: { supplier: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true } } } } } });
    if (!po) this.notFound();
    return {
      ...base, showTerms: false, title: 'PURCHASE ORDER', docNo: po.docNo, docDate: po.docDate, status: po.status,
      party: { label: 'To', name: po.supplierName, lines: [addr(po.supplier), po.supplier.gstin ? `GSTIN ${po.supplier.gstin}` : ''].filter(Boolean) },
      meta: [['PO no.', po.docNo], ['Date', dmy(po.docDate)], ...(po.deliveryDate ? [['Deliver by', dmy(po.deliveryDate)] as [string, string]] : []), ...(po.reference ? [['Reference', po.reference] as [string, string]] : [])],
      columns: orderCols,
      lines: po.lines.map((l) => ({ no: l.lineNo, item: l.product.name, qty: n(l.qty), free: n(l.freeQty) || null, rate: n(l.rate), disc: n(l.discPct) || null, amount: n(l.amount) })),
      totals: [{ label: 'Value before GST', value: n(po.amount), grand: true }], amountInWords: null,
      notes: [po.remarks ? `Remarks: ${po.remarks}` : '', 'Please supply with batch numbers, expiry and MRP printed on the invoice.'].filter(Boolean),
    };
  }

  /** Products and batches for barcode labels (code = barcode, else product code). */
  async labelItems(user: SessionUser) {
    await this.permissions.require(user, 'master.product', 'view');
    const products = await this.prisma.product.findMany({
      where: { companyId: user.companyId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, barcode: true, mrp: true, batches: { select: { id: true, batchNo: true, expiryDate: true, mrp: true } } },
    });
    const stock = await this.prisma.stockMovement.groupBy({ by: ['batchId'], where: { AND: [{ companyId: user.companyId }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } });
    const qty = new Map(stock.map((s) => [s.batchId, n(s._sum.qtyIn) + n(s._sum.freeIn) - n(s._sum.qtyOut) - n(s._sum.freeOut)]));
    const [company, settings] = await Promise.all([this.company(user), this.settings.byPrefix(user, 'print.')]);
    return {
      company: company.name, settings,
      items: products.map((p) => ({
        productId: p.id, code: p.code, name: p.name, barcode: p.barcode || p.code, mrp: n(p.mrp),
        batches: p.batches.map((b) => ({ id: b.id, batchNo: b.batchNo, expiry: exp(b.expiryDate), mrp: n(b.mrp), stock: Math.round((qty.get(b.id) ?? 0) * 1000) / 1000 })).filter((b) => b.stock > 0),
      })),
    };
  }
}

@Controller('print')
export class PrintController {
  constructor(private readonly print: PrintService) {}

  @Get('labels')
  labels(@CurrentUser() user: SessionUser) {
    return this.print.labelItems(user);
  }

  @Get('batch/:type')
  batch(@CurrentUser() user: SessionUser, @Param('type') type: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.print.batch(user, type, from, to);
  }

  @Get(':type/:id')
  one(@CurrentUser() user: SessionUser, @Param('type') type: string, @Param('id', ParseIntPipe) id: number) {
    return this.print.one(user, type, id);
  }
}
