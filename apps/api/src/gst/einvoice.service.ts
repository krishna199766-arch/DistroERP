import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { SettingsService } from '../settings/settings.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const MENU = 'reports.einvoice';
const n = (v: unknown) => Number(v ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('/') : null);
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Product unit → GST unit quantity code (UQC). */
const UQC: Record<string, string> = {
  NOS: 'NOS', NO: 'NOS', PCS: 'PCS', PC: 'PCS', KG: 'KGS', KGS: 'KGS', G: 'GMS', GM: 'GMS', GMS: 'GMS', LTR: 'LTR', L: 'LTR', LT: 'LTR', ML: 'MLT', MLT: 'MLT',
  BOX: 'BOX', BOXES: 'BOX', PKT: 'PAC', PACK: 'PAC', PAC: 'PAC', DOZ: 'DOZ', DZ: 'DOZ', MTR: 'MTR', M: 'MTR', BTL: 'BTL', CTN: 'CTN', CASE: 'CTN', TIN: 'TIN', BAG: 'BAG',
  SET: 'SET', ROL: 'ROL', ROLL: 'ROL', TON: 'TON', QTL: 'QTL', UNT: 'UNT', UNIT: 'UNT', PRS: 'PRS', PAIR: 'PRS', TUB: 'TUB', CAN: 'CAN', JAR: 'NOS',
};
const uqc = (u?: string | null) => UQC[String(u ?? '').toUpperCase()] ?? 'OTH';
const pin = (p?: string | null) => (/^[1-9][0-9]{5}$/.test(String(p ?? '')) ? Number(p) : null);
const cut = (s: string | null | undefined, len: number) => (s ? String(s).slice(0, len) : null);

type SaleFull = NonNullable<Awaited<ReturnType<EinvoiceService['loadSale']>>>;

export interface TransportInput {
  transporterId?: string; transporterName?: string; transMode?: string; vehicleNo?: string; vehicleType?: string;
  transDocNo?: string; transDocDate?: string; distanceKm?: number | string;
}

/**
 * E-invoice and e-way bill (module 26). Builds the government JSON for each invoice (NIC e-invoice schema 1.1,
 * e-way bill bulk-generation format), records the IRN / acknowledgement / signed QR and the e-way bill number
 * returned by the portal (typed in or by uploading the portal's response file), and locks invoices that have an IRN.
 * Submitting to the portals directly needs GSP / API credentials; the files work with the free offline tools.
 */
@Injectable()
export class EinvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  loadSale(companyId: number, id: number) {
    return this.prisma.sale.findFirst({
      where: { id, companyId },
      include: { customer: true, lines: { orderBy: { lineNo: 'asc' }, include: { product: { select: { name: true, uom: true, barcode: true } } } } },
    });
  }

  private async rules(user: SessionUser) {
    const [enabled, threshold] = await Promise.all([this.settings.bool(user, 'gst.einvoiceEnabled', false), this.settings.get(user, 'gst.ewbThreshold')]);
    return { enabled, ewbThreshold: n(threshold ?? 50000) || 50000 };
  }

  /** B2B: a buyer with a GSTIN (registered, not composition-only rules aside). */
  private isB2B(s: { customerGstin: string | null }) {
    return !!s.customerGstin && GSTIN.test(s.customerGstin);
  }

  /** Bills with their e-invoice / e-way bill state, problems that would stop the JSON, and what is still to do. */
  async list(user: SessionUser, opts: { from?: string; to?: string; show?: string }) {
    await this.permissions.require(user, MENU, 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const f = day(opts.from) ?? year.startDate, t = day(opts.to) ?? year.endDate;
    const r = await this.rules(user);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const sales = await this.prisma.sale.findMany({
      where: { companyId: user.companyId, docDate: { gte: f, lte: t } },
      include: { customer: true, lines: { select: { hsnCode: true, product: { select: { uom: true } } } } },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 2000,
    });
    const rows = sales.map((s) => {
      const b2b = this.isB2B(s);
      const needsIrn = r.enabled && b2b && s.status === 'SAVED';
      const needsEwb = s.status === 'SAVED' && n(s.netAmount) >= r.ewbThreshold;
      const problems = this.problems(company, s, s.customer, s.lines.map((l) => ({ hsnCode: l.hsnCode })), b2b);
      const irnDone = s.irnStatus === 'GENERATED';
      return {
        id: s.id, docNo: s.docNo, docDate: s.docDate, customerName: s.customerName, gstin: s.customerGstin, status: s.status, netAmount: n(s.netAmount),
        b2b, needsIrn, needsEwb, irn: s.irn, ackNo: s.ackNo, ackDate: s.ackDate, irnStatus: s.irnStatus, ewbNo: s.ewbNo, ewbDate: s.ewbDate, ewbValidUpto: s.ewbValidUpto,
        vehicleNo: s.vehicleNo, distanceKm: s.distanceKm, problems,
        todo: [needsIrn && !irnDone && s.irnStatus !== 'CANCELLED' ? 'IRN' : null, needsEwb && !s.ewbNo ? 'EWB' : null].filter(Boolean),
        // An IRN on a cancelled bill must be cancelled on the portal too.
        warn: s.status === 'CANCELLED' && irnDone ? 'Bill cancelled but its IRN is not' : null,
      };
    });
    const out = opts.show === 'all' ? rows : rows.filter((x) => x.todo.length || x.warn);
    return { enabled: r.enabled, ewbThreshold: r.ewbThreshold, companyReady: !this.companyProblems(company).length, companyProblems: this.companyProblems(company), rows: out };
  }

  private companyProblems(c: { gstin: string | null; address1: string | null; city: string | null; pincode: string | null; stateCode: string | null }) {
    const p: string[] = [];
    if (!c.gstin || !GSTIN.test(c.gstin)) p.push('Company GSTIN is missing or wrong (Master → Company profile).');
    if (!c.address1) p.push('Company address is missing.');
    if (!pin(c.pincode)) p.push('Company PIN code is missing or not 6 digits.');
    if (!c.stateCode) p.push('Company state is missing.');
    return p;
  }

  private problems(
    company: { gstin: string | null; address1: string | null; city: string | null; pincode: string | null; stateCode: string | null },
    s: { customerGstin: string | null; placeOfSupply: string | null },
    cust: { address1: string | null; city: string | null; pincode: string | null; stateCode: string | null },
    lines: { hsnCode: string | null }[],
    b2b: boolean,
  ) {
    const p = this.companyProblems(company);
    if (s.customerGstin && !GSTIN.test(s.customerGstin)) p.push(`Customer GSTIN ${s.customerGstin} is not valid.`);
    if (!cust.address1 && !cust.city) p.push('Customer address is missing.');
    if (!pin(cust.pincode)) p.push('Customer PIN code is missing or not 6 digits.');
    if (!(s.placeOfSupply || cust.stateCode)) p.push('Place of supply (customer state) is missing.');
    const noHsn = lines.filter((l) => !/^[0-9]{4,8}$/.test(l.hsnCode ?? '')).length;
    if (noHsn) p.push(`${noHsn} line(s) without a 4–8 digit HSN code.`);
    if (!b2b && !s.customerGstin) p.push(''); // B2C: no IRN needed (filtered out below)
    return p.filter(Boolean);
  }

  private async saleOrThrow(user: SessionUser, id: number) {
    const s = await this.loadSale(user.companyId, id);
    if (!s) throw new NotFoundException('Invoice not found');
    return s;
  }

  // ───────────── e-invoice JSON ─────────────

  private einvoiceDoc(company: { name: string; gstin: string | null; address1: string | null; address2: string | null; city: string | null; pincode: string | null; stateCode: string | null; phone: string | null; email: string | null }, s: SaleFull) {
    const pos = s.placeOfSupply || s.customer.stateCode || '';
    const items = s.lines.map((l) => {
      const gross = r2(n(l.grossAmount));
      const taxable = r2(n(l.taxableAmount));
      const tax = r2(n(l.cgstAmount) + n(l.sgstAmount) + n(l.igstAmount) + n(l.cessAmount));
      return {
        SlNo: String(l.lineNo), PrdDesc: cut(l.product.name, 300), IsServc: 'N', HsnCd: l.hsnCode ?? '', Barcde: cut(l.product.barcode, 30),
        Qty: n(l.qty), FreeQty: n(l.freeQty), Unit: uqc(l.product.uom), UnitPrice: r2(n(l.rate)), TotAmt: gross, Discount: r2(gross - taxable),
        PreTaxVal: 0, AssAmt: taxable, GstRt: n(l.gstPct), IgstAmt: r2(n(l.igstAmount)), CgstAmt: r2(n(l.cgstAmount)), SgstAmt: r2(n(l.sgstAmount)),
        CesRt: n(l.cessPct), CesAmt: r2(n(l.cessAmount)), CesNonAdvlAmt: 0, StateCesRt: 0, StateCesAmt: 0, StateCesNonAdvlAmt: 0, OthChrg: 0,
        TotItemVal: r2(taxable + tax), BchDtls: { Nm: cut(l.batchNo, 20), ExpDt: dmy(l.expiryDate), WrDt: null },
      };
    });
    const other = r2(n(s.freightAmount) + n(s.otherCharges));
    const doc: Record<string, unknown> = {
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', EcmGstin: null, IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: s.docNo, Dt: dmy(s.docDate) },
      SellerDtls: {
        Gstin: company.gstin, LglNm: company.name, TrdNm: company.name, Addr1: cut(company.address1, 100), Addr2: cut(company.address2, 100),
        Loc: cut(company.city, 50) ?? '', Pin: pin(company.pincode), Stcd: company.stateCode, Ph: cut(company.phone?.replace(/\D/g, ''), 12), Em: cut(company.email, 100),
      },
      BuyerDtls: {
        Gstin: s.customerGstin, LglNm: s.customerName, TrdNm: s.customerName, Pos: pos, Addr1: cut(s.customer.address1 ?? s.customerAddress, 100), Addr2: cut(s.customer.address2, 100),
        Loc: cut(s.customer.city, 50) ?? '', Pin: pin(s.customer.pincode), Stcd: s.customer.stateCode ?? pos, Ph: cut(s.customer.mobile, 12), Em: cut(s.customer.email, 100),
      },
      ItemList: items,
      ValDtls: {
        AssVal: r2(n(s.taxableAmount)), CgstVal: r2(n(s.cgstAmount)), SgstVal: r2(n(s.sgstAmount)), IgstVal: r2(n(s.igstAmount)), CesVal: r2(n(s.cessAmount)),
        StCesVal: 0, Discount: 0, OthChrg: other, RndOffAmt: r2(n(s.roundOff)), TotInvVal: r2(n(s.netAmount)),
      },
    };
    // Part of the e-way bill can be made along with the IRN when transport details are known.
    if (s.distanceKm != null && (s.vehicleNo || s.transporterId)) {
      doc.EwbDtls = {
        TransId: s.transporterId || null, TransName: s.transporterName || null, Distance: s.distanceKm, TransDocNo: s.transDocNo || null,
        TransDocDt: dmy(s.transDocDate), VehNo: s.vehicleNo || null, VehType: s.vehicleNo ? s.vehicleType || 'R' : null, TransMode: s.vehicleNo || s.transDocNo ? s.transMode || '1' : null,
      };
    }
    return doc;
  }

  /** E-invoice JSON for one or more invoices (array, as the portal's bulk upload takes it), with per-invoice problems. */
  async einvoiceJson(user: SessionUser, ids: number[]) {
    await this.permissions.require(user, MENU, 'view');
    if (!ids.length) throw new BadRequestException('Choose the invoices.');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const documents: Record<string, unknown>[] = [];
    const errors: { docNo: string; problems: string[] }[] = [];
    for (const id of ids) {
      const s = await this.saleOrThrow(user, id);
      const p = this.problems(company, s, s.customer, s.lines, this.isB2B(s));
      if (s.status !== 'SAVED') p.push('The bill is cancelled.');
      if (!this.isB2B(s)) p.push('No customer GSTIN: e-invoice is only for B2B bills.');
      if (s.irnStatus === 'GENERATED') p.push(`IRN already generated (${s.irn?.slice(0, 12)}…).`);
      if (p.length) errors.push({ docNo: s.docNo, problems: p });
      else documents.push(this.einvoiceDoc(company, s));
    }
    return { documents, errors };
  }

  /** IRN typed in from the portal (or the offline tool's result). */
  async recordIrn(user: SessionUser, id: number, input: { irn?: string; ackNo?: string; ackDate?: string; signedQr?: string }) {
    await this.permissions.require(user, MENU, 'edit');
    const s = await this.saleOrThrow(user, id);
    const irn = String(input?.irn ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(irn)) throw new BadRequestException('IRN must be the 64-character code from the portal.');
    if (s.status !== 'SAVED') throw new BadRequestException(`${s.docNo} is cancelled.`);
    if (s.irnStatus === 'GENERATED' && s.irn !== irn) throw new BadRequestException(`${s.docNo} already has IRN ${s.irn}. Cancel it first.`);
    const ackNo = String(input?.ackNo ?? '').trim();
    if (!/^[0-9]{12,20}$/.test(ackNo)) throw new BadRequestException('Acknowledgement number is the 12–20 digit number from the portal.');
    const ackDate = input?.ackDate ? new Date(String(input.ackDate).replace(' ', 'T')) : new Date();
    if (Number.isNaN(ackDate.getTime())) throw new BadRequestException('Acknowledgement date is not valid.');
    const dup = await this.prisma.sale.findFirst({ where: { companyId: user.companyId, irn, id: { not: id } } });
    if (dup) throw new BadRequestException(`This IRN is already recorded on ${dup.docNo}.`);
    await this.prisma.sale.update({
      where: { id },
      data: { irn, ackNo, ackDate, signedQr: String(input?.signedQr ?? '').trim() || s.signedQr, irnStatus: 'GENERATED', irnCancelledAt: null, irnCancelReason: null },
    });
    await this.audit.log(user, 'E-invoice', String(id), 'IRN', { irn: s.irn }, { docNo: s.docNo, irn, ackNo });
    return this.status(user, id);
  }

  /** IRN cancelled on the portal (within 24 hours of generation): recorded here, the bill can then be cancelled. */
  async cancelIrn(user: SessionUser, id: number, reason?: string) {
    await this.permissions.require(user, MENU, 'edit');
    const s = await this.saleOrThrow(user, id);
    if (s.irnStatus !== 'GENERATED') throw new BadRequestException(`${s.docNo} has no IRN to cancel.`);
    if (!reason?.trim()) throw new BadRequestException('Give the reason used on the portal (duplicate, data entry mistake, order cancelled, other).');
    await this.prisma.sale.update({ where: { id }, data: { irnStatus: 'CANCELLED', irnCancelledAt: new Date(), irnCancelReason: reason.trim() } });
    await this.audit.log(user, 'E-invoice', String(id), 'IRN_CANCEL', { irn: s.irn }, { reason });
    return this.status(user, id);
  }

  /**
   * Upload the portal's response (bulk-upload result JSON or a single IRN response). Each result is matched to the
   * invoice by document number; IRN, acknowledgement, signed QR and any e-way bill number are recorded.
   */
  async importResponse(user: SessionUser, payload: unknown) {
    await this.permissions.require(user, MENU, 'edit');
    const list: Record<string, any>[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') {
        const o = x as Record<string, any>;
        if (o.Irn || o.irn) list.push(o);
        else Object.values(o).forEach(walk);
      }
    };
    walk(payload);
    if (!list.length) throw new BadRequestException('No IRN results found in that file.');
    const done: string[] = [];
    const failed: { docNo: string; error: string }[] = [];
    for (const o of list) {
      const docNo = String(o.DocDtls?.No ?? o.DocNo ?? o.docNo ?? o.Docno ?? '').trim();
      const s = docNo ? await this.prisma.sale.findFirst({ where: { companyId: user.companyId, docNo } }) : null;
      if (!s) { failed.push({ docNo: docNo || '?', error: 'No invoice with this number.' }); continue; }
      try {
        await this.recordIrn(user, s.id, { irn: o.Irn ?? o.irn, ackNo: String(o.AckNo ?? o.ackNo ?? ''), ackDate: o.AckDt ?? o.ackDt, signedQr: o.SignedQRCode ?? o.signedQRCode });
        const ewb = o.EwbNo ?? o.ewbNo;
        if (ewb) await this.recordEwb(user, s.id, { ewbNo: String(ewb), ewbDate: o.EwbDt ?? o.ewbDt, validUpto: o.EwbValidTill ?? o.ewbValidTill });
        done.push(s.docNo);
      } catch (e) {
        const r = (e as { getResponse?: () => { message?: string | string[] } }).getResponse?.();
        failed.push({ docNo, error: String(r?.message ?? (e as Error).message) });
      }
    }
    return { recorded: done, failed };
  }

  // ───────────── e-way bill ─────────────

  async setTransport(user: SessionUser, id: number, t: TransportInput) {
    await this.permissions.require(user, MENU, 'edit');
    const s = await this.saleOrThrow(user, id);
    const errors: string[] = [];
    const vehicleNo = String(t?.vehicleNo ?? '').replace(/[\s-]/g, '').toUpperCase();
    if (vehicleNo && !/^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$|^TM[A-Z0-9]{6}$/.test(vehicleNo)) errors.push('Vehicle number looks wrong (e.g. TN01AB1234).');
    const transporterId = String(t?.transporterId ?? '').trim().toUpperCase();
    if (transporterId && !GSTIN.test(transporterId) && !/^[0-9]{2}[A-Z0-9]{13}$/.test(transporterId)) errors.push('Transporter ID is the transporter\'s GSTIN or 15-character enrolment ID.');
    const mode = String(t?.transMode ?? '1');
    if (!['1', '2', '3', '4'].includes(mode)) errors.push('Mode is road, rail, air or ship.');
    const dist = t?.distanceKm === '' || t?.distanceKm == null ? null : Number(t.distanceKm);
    if (dist != null && !(Number.isInteger(dist) && dist >= 0 && dist <= 4000)) errors.push('Distance is in whole km, 0–4000 (0 lets the portal work it out from the PIN codes).');
    const transDocDate = t?.transDocDate ? day(t.transDocDate) : null;
    if (t?.transDocDate && !transDocDate) errors.push('Transport document date is not valid.');
    if (errors.length) throw new BadRequestException(errors);
    await this.prisma.sale.update({
      where: { id },
      data: {
        vehicleNo: vehicleNo || null, vehicleType: vehicleNo ? (t?.vehicleType === 'O' ? 'O' : 'R') : null, transMode: mode, transporterId: transporterId || null,
        transporterName: String(t?.transporterName ?? '').trim() || null, transDocNo: String(t?.transDocNo ?? '').trim() || null, transDocDate, distanceKm: dist,
      },
    });
    await this.audit.log(user, 'E-way bill', String(id), 'TRANSPORT', undefined, { docNo: s.docNo, vehicleNo, distanceKm: dist });
    return this.status(user, id);
  }

  /** E-way bill JSON (bulk generation format) for one or more invoices. */
  async ewbJson(user: SessionUser, ids: number[]) {
    await this.permissions.require(user, MENU, 'view');
    if (!ids.length) throw new BadRequestException('Choose the invoices.');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const billLists: Record<string, unknown>[] = [];
    const errors: { docNo: string; problems: string[] }[] = [];
    for (const id of ids) {
      const s = await this.saleOrThrow(user, id);
      const p = this.companyProblems(company);
      if (s.status !== 'SAVED') p.push('The bill is cancelled.');
      if (s.ewbNo) p.push(`E-way bill ${s.ewbNo} already made.`);
      if (!pin(s.customer.pincode)) p.push('Customer PIN code is missing or not 6 digits.');
      if (s.lines.some((l) => !/^[0-9]{4,8}$/.test(l.hsnCode ?? ''))) p.push('Every line needs a 4–8 digit HSN code.');
      if (s.distanceKm == null) p.push('Enter the distance (km) in the transport details.');
      if (!s.vehicleNo && !s.transporterId) p.push('Enter the vehicle number or the transporter ID.');
      if (p.length) { errors.push({ docNo: s.docNo, problems: p }); continue; }
      const toState = Number(s.placeOfSupply || s.customer.stateCode || company.stateCode);
      const other = r2(n(s.freightAmount) + n(s.otherCharges) + n(s.roundOff));
      billLists.push({
        userGstin: company.gstin, supplyType: 'O', subSupplyType: 1, subSupplyDesc: '', docType: 'INV', docNo: s.docNo, docDate: dmy(s.docDate), transType: 1,
        fromGstin: company.gstin, fromTrdName: company.name, fromAddr1: cut(company.address1, 120) ?? '', fromAddr2: cut(company.address2, 120) ?? '', fromPlace: cut(company.city, 50) ?? '',
        fromPincode: pin(company.pincode), fromStateCode: Number(company.stateCode), actualFromStateCode: Number(company.stateCode),
        toGstin: s.customerGstin && GSTIN.test(s.customerGstin) ? s.customerGstin : 'URP', toTrdName: s.customerName,
        toAddr1: cut(s.customer.address1 ?? s.customerAddress, 120) ?? '', toAddr2: cut(s.customer.address2, 120) ?? '', toPlace: cut(s.customer.city, 50) ?? '',
        toPincode: pin(s.customer.pincode), toStateCode: toState, actualToStateCode: toState,
        totalValue: r2(n(s.taxableAmount)), cgstValue: r2(n(s.cgstAmount)), sgstValue: r2(n(s.sgstAmount)), igstValue: r2(n(s.igstAmount)), cessValue: r2(n(s.cessAmount)),
        TotNonAdvolVal: 0, OthValue: other, totInvValue: r2(n(s.netAmount)),
        transMode: Number(s.transMode || 1), transDistance: String(s.distanceKm), transporterName: s.transporterName ?? '', transporterId: s.transporterId ?? '',
        transDocNo: s.transDocNo ?? '', transDocDate: dmy(s.transDocDate) ?? '', vehicleNo: s.vehicleNo ?? '', vehicleType: s.vehicleNo ? s.vehicleType || 'R' : '',
        itemList: s.lines.map((l, i) => ({
          itemNo: i + 1, productName: cut(l.product.name, 100), productDesc: cut(l.product.name, 100), hsnCode: Number(l.hsnCode), quantity: n(l.qty) + n(l.freeQty),
          qtyUnit: uqc(l.product.uom), taxableAmount: r2(n(l.taxableAmount)),
          sgstRate: s.isInterState ? 0 : n(l.gstPct) / 2, cgstRate: s.isInterState ? 0 : n(l.gstPct) / 2, igstRate: s.isInterState ? n(l.gstPct) : 0,
          cessRate: n(l.cessPct), cessNonAdvol: 0,
        })),
      });
    }
    return { json: { version: '1.0.0621', billLists }, errors };
  }

  async recordEwb(user: SessionUser, id: number, input: { ewbNo?: string; ewbDate?: string; validUpto?: string }) {
    await this.permissions.require(user, MENU, 'edit');
    const s = await this.saleOrThrow(user, id);
    const ewbNo = String(input?.ewbNo ?? '').replace(/\s/g, '');
    if (!/^[0-9]{12}$/.test(ewbNo)) throw new BadRequestException('E-way bill number is 12 digits.');
    const parse = (v?: string) => {
      if (!v) return null;
      const m = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?/i);
      if (m) {
        let h = Number(m[4] ?? 0);
        if (m[7]?.toUpperCase() === 'PM' && h < 12) h += 12;
        if (m[7]?.toUpperCase() === 'AM' && h === 12) h = 0;
        return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), h - 5, Number(m[5] ?? 0) - 30));
      }
      const d = new Date(String(v).replace(' ', 'T'));
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const ewbDate = parse(input?.ewbDate) ?? new Date();
    const valid = parse(input?.validUpto);
    if (valid === undefined) throw new BadRequestException('"Valid up to" is not a date.');
    const dup = await this.prisma.sale.findFirst({ where: { companyId: user.companyId, ewbNo, status: 'SAVED', id: { not: id } } });
    if (dup) throw new BadRequestException(`E-way bill ${ewbNo} is already recorded on ${dup.docNo}.`);
    await this.prisma.sale.update({ where: { id }, data: { ewbNo, ewbDate, ewbValidUpto: valid } });
    await this.audit.log(user, 'E-way bill', String(id), 'EWB', { ewbNo: s.ewbNo }, { docNo: s.docNo, ewbNo });
    return this.status(user, id);
  }

  async clearEwb(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'edit');
    const s = await this.saleOrThrow(user, id);
    await this.prisma.sale.update({ where: { id }, data: { ewbNo: null, ewbDate: null, ewbValidUpto: null } });
    await this.audit.log(user, 'E-way bill', String(id), 'EWB_CANCEL', { ewbNo: s.ewbNo }, { ewbNo: null });
    return this.status(user, id);
  }

  async status(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'view');
    const s = await this.saleOrThrow(user, id);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const r = await this.rules(user);
    const b2b = this.isB2B(s);
    return {
      id: s.id, docNo: s.docNo, docDate: s.docDate, status: s.status, customerName: s.customerName, gstin: s.customerGstin, netAmount: n(s.netAmount), b2b,
      needsIrn: r.enabled && b2b, needsEwb: n(s.netAmount) >= r.ewbThreshold,
      irn: s.irn, ackNo: s.ackNo, ackDate: s.ackDate, irnStatus: s.irnStatus, irnCancelledAt: s.irnCancelledAt, irnCancelReason: s.irnCancelReason, hasQr: !!s.signedQr,
      ewbNo: s.ewbNo, ewbDate: s.ewbDate, ewbValidUpto: s.ewbValidUpto,
      transport: { transporterId: s.transporterId, transporterName: s.transporterName, transMode: s.transMode, vehicleNo: s.vehicleNo, vehicleType: s.vehicleType, transDocNo: s.transDocNo, transDocDate: s.transDocDate, distanceKm: s.distanceKm },
      problems: this.problems(company, s, s.customer, s.lines, b2b),
    };
  }
}

@Controller('einvoice')
export class EinvoiceController {
  constructor(private readonly e: EinvoiceService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('from') from?: string, @Query('to') to?: string, @Query('show') show?: string) {
    return this.e.list(user, { from, to, show });
  }

  @Get('json')
  json(@CurrentUser() user: SessionUser, @Query('ids') ids?: string) {
    return this.e.einvoiceJson(user, String(ids ?? '').split(',').map(Number).filter((x) => x > 0));
  }

  @Get('ewb-json')
  ewbJson(@CurrentUser() user: SessionUser, @Query('ids') ids?: string) {
    return this.e.ewbJson(user, String(ids ?? '').split(',').map(Number).filter((x) => x > 0));
  }

  @Post('response')
  response(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    return this.e.importResponse(user, body);
  }

  @Get(':id')
  status(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.e.status(user, id);
  }

  @Post(':id/irn')
  irn(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { irn?: string; ackNo?: string; ackDate?: string; signedQr?: string }) {
    return this.e.recordIrn(user, id, body);
  }

  @Post(':id/irn/cancel')
  cancelIrn(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) {
    return this.e.cancelIrn(user, id, body?.reason);
  }

  @Post(':id/transport')
  transport(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: TransportInput) {
    return this.e.setTransport(user, id, body);
  }

  @Post(':id/ewb')
  ewb(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { ewbNo?: string; ewbDate?: string; validUpto?: string }) {
    return this.e.recordEwb(user, id, body);
  }

  @Post(':id/ewb/cancel')
  clearEwb(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.e.clearEwb(user, id);
  }
}
