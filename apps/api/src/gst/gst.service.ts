import { BadRequestException, Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const MENU = 'reports.gst-returns';
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
const n = (v: unknown) => Number(v ?? 0);
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Inter-state B2C invoices above this value are reported invoice by invoice (B2CL). */
const B2CL_LIMIT = 100000;
const ddmmyyyy = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');
/** Invoice numbers compare without spaces, slashes, dashes or leading zeros, in capitals. */
const normInv = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

interface Tax { txval: number; iamt: number; camt: number; samt: number; csamt: number }
const addTax = (a: Tax, l: { taxableAmount: unknown; igstAmount: unknown; cgstAmount: unknown; sgstAmount: unknown; cessAmount: unknown }, sign = 1) => {
  a.txval = r2(a.txval + sign * n(l.taxableAmount));
  a.iamt = r2(a.iamt + sign * n(l.igstAmount));
  a.camt = r2(a.camt + sign * n(l.cgstAmount));
  a.samt = r2(a.samt + sign * n(l.sgstAmount));
  a.csamt = r2(a.csamt + sign * n(l.cessAmount));
};
const zero = (): Tax => ({ txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 });

/** Line items of one document grouped by GST rate, as GSTR-1 wants them. */
function itemsByRate(lines: { gstPct: unknown; taxableAmount: unknown; igstAmount: unknown; cgstAmount: unknown; sgstAmount: unknown; cessAmount: unknown }[], inter: boolean) {
  const m = new Map<number, Tax>();
  for (const l of lines) {
    const k = n(l.gstPct);
    const t = m.get(k) ?? zero();
    addTax(t, l);
    m.set(k, t);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([rt, t], i) => ({
    num: i + 1,
    itm_det: inter ? { txval: t.txval, rt, iamt: t.iamt, csamt: t.csamt } : { txval: t.txval, rt, camt: t.camt, samt: t.samt, csamt: t.csamt },
  }));
}

/**
 * GST returns: GSTR-1 for a month as the JSON the GST portal's offline tool accepts, and GSTR-2B matching
 * (the supplier-filed invoices downloaded from the portal against the purchases entered here).
 */
@Injectable()
export class GstService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService) {}

  private period(month?: string) {
    if (!month || !/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Give the month as yyyy-mm.');
    const [y, m] = month.split('-').map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 0));
    return { from, to, fp: `${String(m).padStart(2, '0')}${y}` };
  }

  async gstr1(user: SessionUser, month?: string) {
    await this.permissions.require(user, MENU, 'view');
    const { from, to, fp } = this.period(month);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const warnings: string[] = [];
    if (!company.gstin || !GSTIN.test(company.gstin)) warnings.push(`Company GSTIN "${company.gstin ?? ''}" is not valid; set it in Company profile before filing.`);

    const sales = await this.prisma.sale.findMany({
      where: { companyId: user.companyId, docDate: { gte: from, lte: to } },
      orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }],
      include: { lines: { include: { product: { select: { name: true, uom: true, hsnCode: true } } } } },
    });
    const live = sales.filter((s) => s.status === 'SAVED');
    const returns = await this.prisma.returnDoc.findMany({
      where: { companyId: user.companyId, kind: 'SALES', status: 'SAVED', docDate: { gte: from, lte: to } },
      orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }],
      include: { lines: { include: { product: { select: { name: true, uom: true, hsnCode: true } } } } },
    });
    const pos = (code: string | null) => code ?? company.stateCode ?? '';

    // B2B: registered customers, invoice by invoice
    const b2bMap = new Map<string, unknown[]>();
    // B2CL: inter-state unregistered above the limit; B2CS: the rest of B2C, summed by place of supply and rate
    const b2clMap = new Map<string, unknown[]>();
    const b2cs = new Map<string, Tax & { sply_ty: string; pos: string; rt: number }>();
    for (const s of live) {
      const gstin = (s.customerGstin ?? '').toUpperCase();
      if (gstin && !GSTIN.test(gstin)) warnings.push(`${s.docNo}: customer GSTIN "${gstin}" is not valid; it is reported as B2C.`);
      for (const l of s.lines) if (!l.hsnCode && !l.product.hsnCode) warnings.push(`${s.docNo}: ${l.product.name} has no HSN code.`);
      const inv = { inum: s.docNo, idt: ddmmyyyy(s.docDate), val: n(s.netAmount), pos: pos(s.placeOfSupply), rchrg: 'N', inv_typ: 'R', itms: itemsByRate(s.lines, s.isInterState) };
      if (gstin && GSTIN.test(gstin)) b2bMap.set(gstin, [...(b2bMap.get(gstin) ?? []), inv]);
      else if (s.isInterState && n(s.netAmount) > B2CL_LIMIT) {
        const { pos: p, rchrg: _r, inv_typ: _t, ...rest } = inv;
        b2clMap.set(p, [...(b2clMap.get(p) ?? []), rest]);
      } else {
        for (const l of s.lines) {
          const key = `${s.isInterState ? 'INTER' : 'INTRA'}|${pos(s.placeOfSupply)}|${n(l.gstPct)}`;
          const t = b2cs.get(key) ?? { ...zero(), sply_ty: s.isInterState ? 'INTER' : 'INTRA', pos: pos(s.placeOfSupply), rt: n(l.gstPct) };
          addTax(t, l);
          b2cs.set(key, t);
        }
      }
    }

    // Sales returns: registered customers as credit notes (CDNR); unregistered ones reduce B2CS
    const cdnrMap = new Map<string, unknown[]>();
    for (const r of returns) {
      const gstin = (r.partyGstin ?? '').toUpperCase();
      const place = r.isInterState ? '' : (company.stateCode ?? '');
      if (gstin && GSTIN.test(gstin)) {
        cdnrMap.set(gstin, [...(cdnrMap.get(gstin) ?? []), {
          ntty: 'C', nt_num: r.docNo, nt_dt: ddmmyyyy(r.docDate), val: n(r.netAmount), pos: place || company.stateCode, rchrg: 'N', inv_typ: 'R', itms: itemsByRate(r.lines, r.isInterState),
        }]);
      } else {
        for (const l of r.lines) {
          const key = `${r.isInterState ? 'INTER' : 'INTRA'}|${place || company.stateCode}|${n(l.gstPct)}`;
          const t = b2cs.get(key) ?? { ...zero(), sply_ty: r.isInterState ? 'INTER' : 'INTRA', pos: place || company.stateCode || '', rt: n(l.gstPct) };
          addTax(t, l, -1);
          b2cs.set(key, t);
        }
      }
    }

    // HSN summary (sales less returns), by HSN, unit and rate
    const hsn = new Map<string, Tax & { hsn_sc: string; desc: string; uqc: string; qty: number; val: number; rt: number }>();
    const addHsn = (code: string, name: string, uom: string, rt: number, qty: number, val: number, l: Parameters<typeof addTax>[1], sign: number) => {
      const key = `${code}|${uom}|${rt}`;
      const t = hsn.get(key) ?? { ...zero(), hsn_sc: code, desc: name.slice(0, 30), uqc: uom.slice(0, 3).toUpperCase() || 'NOS', qty: 0, val: 0, rt };
      addTax(t, l, sign);
      t.qty = Math.round((t.qty + sign * qty) * 1000) / 1000;
      t.val = r2(t.val + sign * val);
      hsn.set(key, t);
    };
    for (const s of live) for (const l of s.lines) addHsn(l.hsnCode ?? l.product.hsnCode ?? '', l.product.name, l.product.uom, n(l.gstPct), n(l.qty) + n(l.freeQty), n(l.lineTotal), l, 1);
    for (const r of returns) for (const l of r.lines) addHsn(l.product.hsnCode ?? '', l.product.name, l.product.uom, n(l.gstPct), n(l.qty) + n(l.freeQty), n(l.lineTotal), l, -1);

    // Documents issued: invoice and credit note series with cancellations
    const series = (docs: { docNo: string; status: string }[]) => {
      if (!docs.length) return null;
      const sorted = [...docs].sort((a, b) => a.docNo.localeCompare(b.docNo));
      const cancelled = docs.filter((d) => d.status === 'CANCELLED').length;
      return { num: 1, from: sorted[0].docNo, to: sorted[sorted.length - 1].docNo, totnum: docs.length, cancel: cancelled, net_issue: docs.length - cancelled };
    };
    const allReturns = await this.prisma.returnDoc.findMany({ where: { companyId: user.companyId, kind: 'SALES', docDate: { gte: from, lte: to } }, select: { docNo: true, status: true } });
    const docIssue = [
      { doc_num: 1, doc_typ: 'Invoices for outward supply', docs: [series(sales)].filter(Boolean) },
      { doc_num: 5, doc_typ: 'Credit note', docs: [series(allReturns)].filter(Boolean) },
    ].filter((d) => d.docs.length);

    const json = {
      gstin: company.gstin ?? '', fp, version: 'GST3.1.6', hash: 'hash',
      b2b: [...b2bMap.entries()].map(([ctin, inv]) => ({ ctin, inv })),
      b2cl: [...b2clMap.entries()].map(([p, inv]) => ({ pos: p, inv })),
      b2cs: [...b2cs.values()].filter((t) => Math.abs(t.txval) > 0.004).map((t) => ({
        sply_ty: t.sply_ty, pos: t.pos, typ: 'OE', rt: t.rt, txval: t.txval, ...(t.sply_ty === 'INTER' ? { iamt: t.iamt } : { camt: t.camt, samt: t.samt }), csamt: t.csamt,
      })),
      cdnr: [...cdnrMap.entries()].map(([ctin, nt]) => ({ ctin, nt })),
      hsn: { data: [...hsn.values()].filter((h) => Math.abs(h.txval) > 0.004).map((h, i) => ({ num: i + 1, hsn_sc: h.hsn_sc, desc: h.desc, uqc: h.uqc, qty: h.qty, rt: h.rt, txval: h.txval, iamt: h.iamt, camt: h.camt, samt: h.samt, csamt: h.csamt })) },
      doc_issue: { doc_det: docIssue },
    };

    // Summary for the screen: count and tax per section; totals must equal the GST sales register less returns
    const sumItems = (invs: { itms: { itm_det: Partial<Tax> }[] }[]) =>
      invs.reduce((a, i) => { for (const it of i.itms) { a.txval += it.itm_det.txval ?? 0; a.tax += (it.itm_det.iamt ?? 0) + (it.itm_det.camt ?? 0) + (it.itm_det.samt ?? 0) + (it.itm_det.csamt ?? 0); } return a; }, { txval: 0, tax: 0 });
    const b2bInv = json.b2b.flatMap((x) => x.inv) as { itms: { itm_det: Partial<Tax> }[] }[];
    const b2clInv = json.b2cl.flatMap((x) => x.inv) as { itms: { itm_det: Partial<Tax> }[] }[];
    const cdnrNt = json.cdnr.flatMap((x) => x.nt) as { itms: { itm_det: Partial<Tax> }[] }[];
    const s1 = sumItems(b2bInv), s2 = sumItems(b2clInv), s3 = sumItems(cdnrNt);
    const s4 = [...b2cs.values()].filter((t) => Math.abs(t.txval) > 0.004).reduce((a, t) => ({ txval: a.txval + t.txval, tax: a.tax + t.iamt + t.camt + t.samt + t.csamt }), { txval: 0, tax: 0 });
    const summary = [
      { section: 'B2B', label: 'Registered customers (invoice-wise)', count: b2bInv.length, taxable: r2(s1.txval), tax: r2(s1.tax) },
      { section: 'B2CL', label: `Inter-state unregistered above ₹ ${B2CL_LIMIT.toLocaleString('en-IN')}`, count: b2clInv.length, taxable: r2(s2.txval), tax: r2(s2.tax) },
      { section: 'B2CS', label: 'Other unregistered (by state and rate, less their returns)', count: json.b2cs.length, taxable: r2(s4.txval), tax: r2(s4.tax) },
      { section: 'CDNR', label: 'Credit notes to registered customers (sales returns)', count: cdnrNt.length, taxable: r2(-s3.txval), tax: r2(-s3.tax) },
      { section: 'HSN', label: 'HSN summary rows', count: json.hsn.data.length, taxable: r2(json.hsn.data.reduce((a, h) => a + h.txval, 0)), tax: r2(json.hsn.data.reduce((a, h) => a + h.iamt + h.camt + h.samt + h.csamt, 0)) },
    ];
    const net = { taxable: r2(s1.txval + s2.txval + s4.txval - s3.txval), tax: r2(s1.tax + s2.tax + s4.tax - s3.tax) };
    return { month, fp, gstin: company.gstin, summary, net, warnings: [...new Set(warnings)].slice(0, 50), json };
  }

  /**
   * GSTR-2B matching. `data` is the 2B JSON downloaded from the GST portal (data.docdata.b2b[].inv[]) or a plain
   * list of {ctin, inum, dt, val, txval, tax}. Purchases are matched by supplier GSTIN + invoice number.
   */
  async match2b(user: SessionUser, body: { month?: string; data?: unknown }) {
    await this.permissions.require(user, MENU, 'view');
    const { from, to } = this.period(body?.month);
    const portal = this.read2b(body?.data);
    if (!portal.length) throw new BadRequestException('No B2B invoices found in that file. Download GSTR-2B as JSON from the GST portal and upload it here.');

    // Our purchases: the month's purchases plus any older unmatched ones the 2B may carry (by supplier GSTIN + invoice no.)
    const purchases = await this.prisma.purchase.findMany({
      where: { companyId: user.companyId, status: 'SAVED', OR: [{ supplierInvoiceDate: { gte: from, lte: to } }, { supplierInvoiceNo: { in: portal.map((p) => p.inum) } }] },
      include: { supplier: { select: { name: true, gstin: true } } },
    });
    const ours = purchases.map((p) => ({
      id: p.id, docNo: p.docNo, supplier: p.supplier.name, ctin: (p.supplier.gstin ?? '').toUpperCase(), inum: p.supplierInvoiceNo, dt: p.supplierInvoiceDate,
      val: n(p.netAmount), txval: n(p.taxableAmount), tax: r2(n(p.igstAmount) + n(p.cgstAmount) + n(p.sgstAmount) + n(p.cessAmount)), inMonth: p.supplierInvoiceDate >= from && p.supplierInvoiceDate <= to,
    }));
    const key = (ctin: string, inum: string) => `${ctin.toUpperCase()}|${normInv(inum)}`;
    const byKey = new Map(ours.map((o) => [key(o.ctin, o.inum), o]));
    const used = new Set<number>();
    const matched: unknown[] = [];
    const mismatched: unknown[] = [];
    const notInBooks: unknown[] = [];
    for (const p of portal) {
      const o = byKey.get(key(p.ctin, p.inum));
      if (!o) { notInBooks.push(p); continue; }
      used.add(o.id);
      const row = { ...p, purchaseId: o.id, docNo: o.docNo, supplier: o.supplier, booksTxval: o.txval, booksTax: o.tax, booksVal: o.val, diffTax: r2(p.tax - o.tax), diffTxval: r2(p.txval - o.txval) };
      // Within ₹ 1 is a match (rounding)
      if (Math.abs(p.tax - o.tax) <= 1 && Math.abs(p.txval - o.txval) <= 1) matched.push(row);
      else mismatched.push(row);
    }
    const notInPortal = ours.filter((o) => o.inMonth && !used.has(o.id));
    const t = (rows: { tax?: number; booksTax?: number }[], k: 'tax' | 'booksTax') => r2(rows.reduce((s, r) => s + (r[k] ?? 0), 0));
    return {
      month: body.month,
      totals: {
        portalInvoices: portal.length, portalTax: r2(portal.reduce((s, p) => s + p.tax, 0)),
        matched: matched.length, matchedTax: t(matched as { tax: number }[], 'tax'),
        mismatched: mismatched.length, notInBooks: notInBooks.length, notInBooksTax: t(notInBooks as { tax: number }[], 'tax'),
        notInPortal: notInPortal.length, notInPortalTax: r2(notInPortal.reduce((s, o) => s + o.tax, 0)),
      },
      matched, mismatched, notInBooks, notInPortal,
    };
  }

  private read2b(data: unknown): { ctin: string; trdnm: string; inum: string; dt: string; val: number; txval: number; tax: number }[] {
    const out: { ctin: string; trdnm: string; inum: string; dt: string; val: number; txval: number; tax: number }[] = [];
    if (Array.isArray(data)) {
      for (const r of data as Record<string, unknown>[]) {
        out.push({ ctin: String(r.ctin ?? '').toUpperCase(), trdnm: String(r.trdnm ?? ''), inum: String(r.inum ?? ''), dt: String(r.dt ?? ''), val: n(r.val), txval: n(r.txval), tax: n(r.tax) });
      }
      return out.filter((x) => x.ctin && x.inum);
    }
    const root = data as { data?: { docdata?: { b2b?: unknown[] } }; docdata?: { b2b?: unknown[] }; b2b?: unknown[] };
    const b2b = (root?.data?.docdata?.b2b ?? root?.docdata?.b2b ?? root?.b2b ?? []) as { ctin?: string; trdnm?: string; inv?: Record<string, unknown>[] }[];
    for (const s of b2b) {
      for (const inv of s.inv ?? []) {
        const items = (inv.items ?? inv.itms ?? []) as Record<string, unknown>[];
        const det = items.map((it) => ((it.itm_det as Record<string, unknown>) ?? it));
        const txval = det.reduce((a, d) => a + n(d.txval), 0);
        const tax = det.reduce((a, d) => a + n(d.igst ?? d.iamt) + n(d.cgst ?? d.camt) + n(d.sgst ?? d.samt) + n(d.cess ?? d.csamt), 0);
        out.push({ ctin: String(s.ctin ?? '').toUpperCase(), trdnm: String(s.trdnm ?? ''), inum: String(inv.inum ?? ''), dt: String(inv.dt ?? inv.idt ?? ''), val: n(inv.val), txval: r2(txval), tax: r2(tax) });
      }
    }
    return out.filter((x) => x.ctin && x.inum);
  }
}

@Controller('gst')
export class GstController {
  constructor(private readonly gst: GstService) {}

  @Get('gstr1')
  gstr1(@CurrentUser() user: SessionUser, @Query('month') month?: string) {
    return this.gst.gstr1(user, month);
  }

  @Post('gstr2b-match')
  match(@CurrentUser() user: SessionUser, @Body() body: { month?: string; data?: unknown }) {
    return this.gst.match2b(user, body);
  }
}
