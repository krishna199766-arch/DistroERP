import {
  BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentPortal, CurrentUser, PortalRoute, PortalSession, Public, SessionUser } from '../auth/auth.types';
import { SettingsService } from '../settings/settings.service';
import { SALEABLE } from '../stock/stock.service';
import { SalesService } from '../sales/sales.service';
import { SalesOrderService } from '../sales/sales-order.service';
import { OutstandingService } from '../accounts/outstanding.service';
import { PrintService } from '../print/print.service';
import { bestScheme, normalRate, schemeCovers, schemeText } from '../sales/pricing-calc';
import { r2 } from '../purchase/purchase-calc';

/**
 * Module 34: customer web ordering. A customer given web access signs in with their own login id and password,
 * sees the catalogue at their own prices (special rate, price level, schemes), places orders (they become sales orders
 * marked "web"), follows them to the bill and the delivery, and sees their bills and what they owe.
 *
 * Portal tokens carry only the account, customer and company (kind PORTAL). The auth guard lets them open nothing but
 * @PortalRoute() routes. Every read here is filtered by the signed-in customer, so one customer never sees another's data.
 */

const ACCESS_MENU = 'master.portal';
const ORDERS_MENU = 'inventory.webOrders';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

export interface WebLine { productId: number; qty: number | string }
export interface WebOrderInput { lines: WebLine[]; reference?: string; remarks?: string; deliveryDate?: string | null }

/** How the customer sees their order. */
const webState = (o: { state: string; acceptedAt: Date | null }) =>
  o.state === 'OPEN' ? (o.acceptedAt ? 'CONFIRMED' : 'PLACED') : o.state === 'PART_BILLED' ? 'PART_SUPPLIED' : o.state === 'BILLED' ? 'SUPPLIED' : o.state;

@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
    private readonly sales: SalesService,
    private readonly orders: SalesOrderService,
    private readonly outstanding: OutstandingService,
    private readonly print: PrintService,
  ) {}

  // ───────────── customer side ─────────────

  async login(body: { companyId?: number; loginId?: string; password?: string }) {
    const companyId = Number(body?.companyId);
    const loginId = String(body?.loginId ?? '').trim().toLowerCase();
    if (!companyId || !loginId || !body?.password) throw new BadRequestException('Choose the company and enter your login id and password.');
    const acc = await this.prisma.portalAccount.findUnique({ where: { companyId_loginId: { companyId, loginId } }, include: { party: true } });
    const fail = new UnauthorizedException('Login id or password is incorrect.');
    if (!acc) throw fail;
    if (acc.lockedUntil && acc.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Too many wrong passwords. Try again after ${acc.lockedUntil.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}, or ask us to unlock it.`);
    }
    if (!(await bcrypt.compare(String(body.password), acc.passwordHash))) {
      const failed = acc.failedLogins + 1;
      await this.prisma.portalAccount.update({
        where: { id: acc.id },
        data: failed >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } : { failedLogins: failed },
      });
      throw fail;
    }
    if (!acc.isActive || !acc.party.isActive) throw new UnauthorizedException('Web ordering is switched off for your account. Please call us.');
    const session = await this.sessionFor(acc.companyId);
    if (!(await this.settings.bool(session, 'portal.enabled', false))) throw new UnauthorizedException('Web ordering is not open at the moment. Please call us to order.');
    await this.prisma.portalAccount.update({ where: { id: acc.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.log({ ...session, username: `web:${acc.loginId}` }, 'Portal account', String(acc.id), 'LOGIN');
    const token: PortalSession = { kind: 'PORTAL', accountId: acc.id, partyId: acc.partyId, companyId: acc.companyId };
    return { token: await this.jwt.signAsync(token), ...(await this.me(token)) };
  }

  /** Who is signed in, what they owe, and the portal settings the pages need. */
  async me(s: PortalSession) {
    const { acc, party, user } = await this.ctx(s);
    const [company, cfg, pos] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: s.companyId }, select: { name: true, city: true, phone: true, email: true } }),
      this.settings.byPrefix(user, 'portal.'),
      this.position(user, party.id),
    ]);
    return {
      account: { loginId: acc.loginId, mustChangePassword: acc.mustChangePassword },
      customer: { name: party.name, code: party.code, city: party.city, gstin: party.gstin, creditLimit: Number(party.creditLimit), creditDays: party.creditDays },
      company,
      position: pos,
      welcome: cfg['portal.welcome'] || '',
      minOrderValue: num(cfg['portal.minOrderValue']),
    };
  }

  async changePassword(s: PortalSession, body: { oldPassword?: string; newPassword?: string }) {
    const { acc } = await this.ctx(s);
    if (!body?.oldPassword || !(await bcrypt.compare(body.oldPassword, acc.passwordHash))) throw new BadRequestException('Current password is incorrect.');
    const pw = String(body.newPassword ?? '');
    if (pw.length < 8) throw new BadRequestException('New password must be at least 8 characters.');
    if (pw === body.oldPassword) throw new BadRequestException('Choose a password different from the current one.');
    await this.prisma.portalAccount.update({ where: { id: acc.id }, data: { passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: false } });
    return { ok: true };
  }

  /** Products open for web orders, at this customer's own prices, with offers and stock (a band, unless set to show quantities). */
  async catalogue(s: PortalSession) {
    const { party, user } = await this.ctx(s);
    const cfg = await this.settings.byPrefix(user, 'portal.');
    const showQty = cfg['portal.showStockQty'] === 'true';
    const low = num(cfg['portal.lowStockBelow']) || 10;
    const since = new Date(todayUtc().getTime() - 120 * 86400000);
    const [products, stock, rules, usual] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId: s.companyId, isActive: true, allowSale: true, allowOnline: true },
        orderBy: { name: 'asc' },
        select: {
          id: true, code: true, name: true, uom: true, mrp: true, saleRate: true, sellMultiples: true, unitsPerCase: true, categoryId: true, manufacturerId: true,
          category: { select: { name: true } }, manufacturer: { select: { name: true } }, taxCode: { select: { igst: true, cess: true } },
        },
      }),
      this.prisma.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId: s.companyId }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
      this.sales.pricingRules(s.companyId, party, todayUtc()),
      this.prisma.saleLine.groupBy({
        by: ['productId'],
        where: { sale: { companyId: s.companyId, customerId: party.id, status: 'SAVED', docDate: { gte: since } } },
        _sum: { qty: true }, _count: { _all: true },
      }),
    ]);
    const onHand = new Map(stock.map((x) => [x.productId, num(x._sum.qtyIn) + num(x._sum.freeIn) - num(x._sum.qtyOut) - num(x._sum.freeOut)]));
    const bought = new Map(usual.map((u) => [u.productId, { times: u._count._all, avg: q3(num(u._sum.qty) / Math.max(1, u._count._all)) }]));
    const items = products.map((p) => {
      const price = normalRate(rules, p.id, Number(p.saleRate));
      const special = rules.special.find((x) => x.productId === p.id);
      const offers = rules.schemes.filter((sc) => schemeCovers(sc, p)).map((sc) => ({ name: sc.name, text: schemeText(sc), validTo: (sc as { validTo?: Date }).validTo ?? null }));
      const qty = q3(onHand.get(p.id) ?? 0);
      const gstPct = p.taxCode ? Number(p.taxCode.igst) + Number(p.taxCode.cess) : 0;
      return {
        id: p.id, code: p.code, name: p.name, uom: p.uom, category: p.category?.name ?? null, brand: p.manufacturer?.name ?? null,
        mrp: Number(p.mrp), rate: price.rate, yourPrice: price.source !== 'STANDARD', discPct: special?.discPct ?? 0, gstPct,
        sellMultiples: p.sellMultiples, unitsPerCase: p.unitsPerCase, offers,
        stock: qty <= 0 ? 'OUT' : qty < low ? 'LOW' : 'IN', stockQty: showQty ? qty : null,
        usual: bought.get(p.id) ?? null,
      };
    });
    const categories = [...new Set(items.map((i) => i.category).filter((c): c is string => !!c))].sort();
    return { items, categories, allowOutOfStock: cfg['portal.allowOutOfStock'] !== 'false' };
  }

  /**
   * Prices a cart exactly as the order will be saved: the customer's rate, the best scheme for each quantity (free goods
   * or discount), GST, and any warnings (credit, stock, minimum order). Nothing is saved.
   */
  async price(s: PortalSession, input: WebOrderInput) {
    const { party, user } = await this.ctx(s);
    return this.priceFor(user, party, input);
  }

  async placeOrder(s: PortalSession, input: WebOrderInput) {
    const { acc, party, user } = await this.ctx(s);
    const quote = await this.priceFor(user, party, input);
    if (quote.errors.length) throw new BadRequestException(quote.errors);
    const order = await this.orders.create(
      user,
      {
        docDate: iso(todayUtc()), customerId: party.id, deliveryDate: input?.deliveryDate || null,
        reference: String(input?.reference ?? '').slice(0, 60), remarks: String(input?.remarks ?? '').slice(0, 300),
        lines: quote.lines.map((l) => ({ productId: l.productId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })),
      },
      { source: 'PORTAL', portalAccountId: acc.id },
    );
    return { id: order.id, docNo: order.docNo, warnings: quote.warnings };
  }

  async myOrders(s: PortalSession) {
    const { party } = await this.ctx(s);
    const rows = await this.prisma.salesOrder.findMany({
      where: { companyId: s.companyId, customerId: party.id, kind: 'ORDER' },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 100,
      include: { lines: true },
    });
    const done = await this.orders.billedByLine(this.prisma, rows.flatMap((o) => o.lines.map((l) => l.id)));
    return rows.map((o) => {
      const ordered = q3(o.lines.reduce((a, l) => a + Number(l.qty), 0));
      const billed = q3(o.lines.reduce((a, l) => a + Math.min(Number(l.qty), done.get(l.id)?.qty ?? 0), 0));
      const state = o.status === 'CANCELLED' ? 'CANCELLED' : o.status === 'CLOSED' ? 'CLOSED' : billed >= ordered - 0.0005 && ordered > 0 ? 'BILLED' : billed > 0.0005 ? 'PART_BILLED' : 'OPEN';
      return {
        id: o.id, docNo: o.docNo, docDate: o.docDate, deliveryDate: o.deliveryDate, reference: o.reference, amount: Number(o.amount),
        items: o.lines.length, web: o.source === 'PORTAL', status: webState({ state, acceptedAt: o.source === 'PORTAL' ? o.acceptedAt : o.createdAt }),
      };
    });
  }

  /** One order with what has been supplied, its bills and where each delivery stands. */
  async myOrder(s: PortalSession, id: number) {
    const { party, user } = await this.ctx(s);
    const own = await this.prisma.salesOrder.findFirst({ where: { id, companyId: s.companyId, customerId: party.id, kind: 'ORDER' }, select: { id: true, source: true } });
    if (!own) throw new NotFoundException('Order not found');
    const o = await this.orders.get(user, id);
    const deliveries = await this.deliveries([...o.bills.map((b) => ({ type: 'SALE', id: b.id })), ...o.challans.map((c) => ({ type: 'DELIVERY_CHALLAN', id: c.id }))]);
    const web = own.source === 'PORTAL';
    return {
      id: o.id, docNo: o.docNo, docDate: o.docDate, deliveryDate: o.deliveryDate, reference: o.reference, remarks: o.remarks, amount: Number(o.amount),
      web, status: webState({ state: o.state, acceptedAt: web ? o.acceptedAt : o.createdAt }), cancelReason: o.cancelReason, closeReason: o.closeReason,
      canCancel: web && o.state === 'OPEN' && !o.acceptedAt,
      lines: o.lines.map((l) => ({
        productId: l.productId, name: l.product.name, uom: l.product.uom, qty: Number(l.qty), freeQty: Number(l.freeQty), rate: Number(l.rate),
        discPct: Number(l.discPct), amount: Number(l.amount), suppliedQty: l.billedQty, pendingQty: o.state === 'CLOSED' ? 0 : l.pendingQty,
      })),
      bills: o.bills.map((b) => ({ ...b, netAmount: Number(b.netAmount), delivery: deliveries.get(`SALE:${b.id}`) ?? null })),
      challans: o.challans.map((c) => ({ ...c, delivery: deliveries.get(`DELIVERY_CHALLAN:${c.id}`) ?? null })),
    };
  }

  /** A web order can be withdrawn by the customer until we confirm it. */
  async cancelMyOrder(s: PortalSession, id: number) {
    const { acc, party, user } = await this.ctx(s);
    const o = await this.prisma.salesOrder.findFirst({ where: { id, companyId: s.companyId, customerId: party.id, kind: 'ORDER' } });
    if (!o) throw new NotFoundException('Order not found');
    if (o.source !== 'PORTAL') throw new BadRequestException(`Order ${o.docNo} was taken by our staff. Please call us to change it.`);
    if (o.status !== 'SAVED') throw new BadRequestException(`Order ${o.docNo} is already ${o.status.toLowerCase()}.`);
    if (o.acceptedAt) throw new BadRequestException(`Order ${o.docNo} is already confirmed and being packed. Please call us to change it.`);
    const full = await this.orders.get(user, id);
    if (full.bills.length || full.challans.length) throw new BadRequestException(`Order ${o.docNo} is already being supplied. Please call us.`);
    // Only if still unconfirmed at this moment (staff may confirm at the same time).
    const n = await this.prisma.salesOrder.updateMany({
      where: { id, status: 'SAVED', acceptedAt: null },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Cancelled by the customer on the web' },
    });
    if (!n.count) throw new BadRequestException(`Order ${o.docNo} was just confirmed. Please call us to change it.`);
    await this.audit.log({ ...user, username: `web:${acc.loginId}` }, 'Sales order', String(id), 'CANCEL', { status: 'SAVED' }, { status: 'CANCELLED', by: 'customer' });
    return this.myOrder(s, id);
  }

  /** Bills of the last year, with what is still to pay on each. */
  async myBills(s: PortalSession) {
    const { party } = await this.ctx(s);
    const since = new Date(todayUtc().getTime() - 366 * 86400000);
    const [bills, pos] = await Promise.all([
      this.prisma.sale.findMany({
        where: { companyId: s.companyId, customerId: party.id, status: 'SAVED', docDate: { gte: since } },
        orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
        take: 300,
        select: { id: true, docNo: true, docDate: true, dueDate: true, billType: true, netAmount: true, _count: { select: { lines: true } } },
      }),
      this.outstanding.forParties(this.prisma, s.companyId, 'CUSTOMER', todayUtc(), { partyIds: [party.id] }),
    ]);
    const open = new Map((pos.get(party.id)?.bills ?? []).filter((b) => b.billType === 'SALE').map((b) => [b.billId, b]));
    const deliveries = await this.deliveries(bills.map((b) => ({ type: 'SALE', id: b.id })));
    return bills.map((b) => {
      const o = open.get(b.id);
      return {
        id: b.id, docNo: b.docNo, docDate: b.docDate, dueDate: b.dueDate, billType: b.billType, items: b._count.lines, netAmount: Number(b.netAmount),
        balance: o ? o.balance : 0, daysOverdue: o ? o.daysOverdue : 0, delivery: deliveries.get(`SALE:${b.id}`) ?? null,
      };
    });
  }

  async myBillPrint(s: PortalSession, id: number) {
    const { party, user } = await this.ctx(s);
    const own = await this.prisma.sale.findFirst({ where: { id, companyId: s.companyId, customerId: party.id, status: 'SAVED' }, select: { id: true } });
    if (!own) throw new NotFoundException('Bill not found');
    const bundle = await this.print.invoiceForPortal(user, id);
    // The customer's copy: no staff-only settings beyond what prints on the paper.
    bundle.settings['print.autoPrint'] = 'false';
    return bundle;
  }

  /** What they owe: unpaid bills by due date, and the money we received recently. */
  async myAccount(s: PortalSession) {
    const { party, user } = await this.ctx(s);
    const [pos, receipts] = await Promise.all([
      this.outstanding.forParties(this.prisma, s.companyId, 'CUSTOMER', todayUtc(), { partyIds: [party.id] }),
      this.prisma.voucher.findMany({
        where: { companyId: s.companyId, partyId: party.id, type: { in: ['RECEIPT', 'CREDIT_NOTE'] }, status: { in: ['SAVED', 'BOUNCED'] } },
        orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
        take: 30,
        select: { id: true, type: true, docNo: true, docDate: true, mode: true, amount: true, chequeNo: true, status: true },
      }),
    ]);
    const o = pos.get(party.id);
    return {
      position: await this.position(user, party.id),
      bills: (o?.bills ?? []).map((b) => ({ billNo: b.billNo, billId: b.billType === 'SALE' ? b.billId : null, billDate: b.billDate, dueDate: b.dueDate, amount: b.amount, paid: b.paid, balance: b.balance, daysOverdue: b.daysOverdue })),
      receipts: receipts.map((r) => ({ ...r, amount: Number(r.amount), label: r.type === 'CREDIT_NOTE' ? 'Credit note' : r.status === 'BOUNCED' ? 'Cheque returned' : 'Payment received' })),
    };
  }

  // ───────────── staff side ─────────────

  /** Customers and their web access (Master → Customer web access). */
  async accounts(user: SessionUser, q?: string) {
    await this.permissions.require(user, ACCESS_MENU, 'view');
    const where: Prisma.PartyWhereInput = { companyId: user.companyId, type: 'CUSTOMER' };
    if (q?.trim()) where.OR = [{ name: { contains: q.trim(), mode: 'insensitive' } }, { code: { contains: q.trim(), mode: 'insensitive' } }, { mobile: { contains: q.trim() } }];
    const rows = await this.prisma.party.findMany({
      where, orderBy: { name: 'asc' }, take: 500,
      select: { id: true, code: true, name: true, city: true, mobile: true, email: true, isActive: true, portalAccount: { select: { id: true, loginId: true, isActive: true, mustChangePassword: true, lastLoginAt: true, lockedUntil: true } } },
    });
    const counts = await this.prisma.salesOrder.groupBy({ by: ['customerId'], where: { companyId: user.companyId, source: 'PORTAL', status: { not: 'CANCELLED' } }, _count: { _all: true } });
    const n = new Map(counts.map((c) => [c.customerId, c._count._all]));
    const enabled = await this.settings.bool(user, 'portal.enabled', false);
    return {
      enabled,
      rows: rows.map(({ portalAccount: a, ...p }) => ({
        ...p, webOrders: n.get(p.id) ?? 0,
        access: a ? { ...a, locked: !!a.lockedUntil && a.lockedUntil > new Date() } : null,
      })),
    };
  }

  /**
   * Gives a customer web access, or sets a new password. With no password a temporary one is made; it is shown
   * once here (to pass on to the customer) and must be changed at the first sign-in.
   */
  async grant(user: SessionUser, partyId: number, body: { loginId?: string; password?: string }) {
    await this.permissions.require(user, ACCESS_MENU, 'edit');
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: user.companyId, type: 'CUSTOMER' }, include: { portalAccount: true } });
    if (!party) throw new NotFoundException('Customer not found');
    const loginId = String(body?.loginId ?? party.portalAccount?.loginId ?? party.mobile ?? party.code).trim().toLowerCase();
    if (!/^[a-z0-9._@-]{3,40}$/.test(loginId)) throw new BadRequestException('Login id: 3 to 40 letters, digits or . _ @ - (the mobile number or customer code works well).');
    const clash = await this.prisma.portalAccount.findFirst({ where: { companyId: user.companyId, loginId, partyId: { not: party.id } }, include: { party: { select: { name: true } } } });
    if (clash) throw new BadRequestException(`Login id "${loginId}" is already used by ${clash.party.name}.`);
    const given = String(body?.password ?? '');
    if (given && given.length < 8) throw new BadRequestException('Password must be at least 8 characters.');
    const password = given || tempPassword();
    const passwordHash = await bcrypt.hash(password, 10);
    const data = { loginId, passwordHash, mustChangePassword: true, isActive: true, failedLogins: 0, lockedUntil: null };
    const acc = party.portalAccount
      ? await this.prisma.portalAccount.update({ where: { id: party.portalAccount.id }, data })
      : await this.prisma.portalAccount.create({ data: { ...data, companyId: user.companyId, partyId: party.id, createdBy: user.userId } });
    await this.audit.log(user, 'Portal account', String(acc.id), party.portalAccount ? 'PASSWORD' : 'CREATE', undefined, { customer: party.name, loginId });
    return { loginId, password: given ? null : password, customer: party.name };
  }

  async setAccess(user: SessionUser, partyId: number, body: { active?: boolean; unlock?: boolean }) {
    await this.permissions.require(user, ACCESS_MENU, 'edit');
    const acc = await this.prisma.portalAccount.findFirst({ where: { partyId, companyId: user.companyId } });
    if (!acc) throw new NotFoundException('This customer has no web access yet.');
    const data: Prisma.PortalAccountUpdateInput = {};
    if (body?.active !== undefined) data.isActive = !!body.active;
    if (body?.unlock) Object.assign(data, { failedLogins: 0, lockedUntil: null });
    await this.prisma.portalAccount.update({ where: { id: acc.id }, data });
    await this.audit.log(user, 'Portal account', String(acc.id), 'UPDATE', { isActive: acc.isActive }, body);
    return { ok: true };
  }

  /** Web orders for staff: waiting to be confirmed first, then the rest still to supply (show=all for everything). */
  async webOrders(user: SessionUser, show?: string) {
    await this.permissions.require(user, ORDERS_MENU, 'view');
    const rows = await this.prisma.salesOrder.findMany({
      where: { companyId: user.companyId, source: 'PORTAL', kind: 'ORDER', ...(show === 'all' ? {} : { status: 'SAVED' }) },
      orderBy: [{ docDate: 'desc' }, { id: 'desc' }],
      take: 300,
      include: { lines: true, customer: { select: { code: true, city: true, mobile: true } } },
    });
    const done = await this.orders.billedByLine(this.prisma, rows.flatMap((o) => o.lines.map((l) => l.id)));
    const out = rows.map(({ lines, ...o }) => {
      const ordered = q3(lines.reduce((a, l) => a + Number(l.qty), 0));
      const billed = q3(lines.reduce((a, l) => a + Math.min(Number(l.qty), done.get(l.id)?.qty ?? 0), 0));
      const state = o.status === 'CANCELLED' ? 'CANCELLED' : o.status === 'CLOSED' ? 'CLOSED' : billed >= ordered - 0.0005 && ordered > 0 ? 'BILLED' : billed > 0.0005 ? 'PART_BILLED' : 'OPEN';
      return { ...o, amount: Number(o.amount), items: lines.length, ordered, billed, state, waiting: state === 'OPEN' && !o.acceptedAt };
    });
    const list = show === 'all' ? out : out.filter((o) => o.state === 'OPEN' || o.state === 'PART_BILLED');
    return list.sort((a, b) => Number(b.waiting) - Number(a.waiting));
  }

  /** Web orders nobody has confirmed yet (the badge in the top bar). */
  async waitingCount(user: SessionUser) {
    const rm = user.isSystemRole ? true : await this.prisma.roleMenu.findFirst({ where: { roleId: user.roleId, canView: true, menu: { key: ORDERS_MENU } } });
    if (!rm) return { count: 0 };
    const count = await this.prisma.salesOrder.count({ where: { companyId: user.companyId, source: 'PORTAL', status: 'SAVED', acceptedAt: null } });
    return { count };
  }

  /** Staff have seen the order and will supply it: the customer can no longer cancel it on the web. */
  async accept(user: SessionUser, id: number) {
    await this.permissions.require(user, ORDERS_MENU, 'edit');
    const o = await this.prisma.salesOrder.findFirst({ where: { id, companyId: user.companyId, source: 'PORTAL' } });
    if (!o) throw new NotFoundException('Web order not found');
    if (o.status !== 'SAVED') throw new BadRequestException(`Order ${o.docNo} is ${o.status === 'CANCELLED' ? `cancelled${o.cancelReason ? ` (${o.cancelReason})` : ''}` : 'closed'}.`);
    if (o.acceptedAt) return { ok: true, docNo: o.docNo };
    await this.prisma.salesOrder.update({ where: { id }, data: { acceptedAt: new Date(), acceptedBy: user.userId } });
    await this.audit.log(user, 'Sales order', String(id), 'ACCEPT', undefined, { docNo: o.docNo });
    return { ok: true, docNo: o.docNo };
  }

  /** Turned down (no stock, credit, wrong item…): cancelled with the reason, which the customer sees. */
  async reject(user: SessionUser, id: number, reason?: string) {
    await this.permissions.require(user, ORDERS_MENU, 'delete');
    const why = String(reason ?? '').trim();
    if (!why) throw new BadRequestException('Give the reason; the customer sees it on their order.');
    const o = await this.orders.get(user, id);
    if (o.channel !== 'PORTAL') throw new BadRequestException(`${o.docNo} is not a web order; cancel it from Sales order.`);
    if (o.status !== 'SAVED') throw new BadRequestException(`Order ${o.docNo} is already ${o.status.toLowerCase()}.`);
    if (o.bills.length || o.challans.length) throw new BadRequestException(`Order ${o.docNo} is already supplied in part (${[...o.bills, ...o.challans].map((b) => b.docNo).join(', ')}). Close it from Sales order instead.`);
    await this.prisma.salesOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: why, updatedBy: user.userId } });
    await this.audit.log(user, 'Sales order', String(id), 'REJECT', { status: 'SAVED' }, { status: 'CANCELLED', reason: why });
    return { ok: true };
  }

  // ───────────── helpers ─────────────

  /** The open financial year for today (or the latest open one) for a company. */
  private async sessionFor(companyId: number): Promise<SessionUser> {
    const today = todayUtc();
    const year =
      (await this.prisma.financialYear.findFirst({ where: { companyId, isClosed: false, startDate: { lte: today }, endDate: { gte: today } } })) ??
      (await this.prisma.financialYear.findFirst({ where: { companyId, isClosed: false }, orderBy: { startDate: 'desc' } }));
    if (!year) throw new BadRequestException('No open financial year to take orders in. Please call us.');
    // Acts for the customer inside this company only; every call here filters by the customer itself.
    return { userId: 0, username: 'web', roleId: 0, isSystemRole: true, companyId, fyId: year.id };
  }

  /** Loads the signed-in account afresh on every call: a switched-off account or customer stops at once. */
  private async ctx(s: PortalSession) {
    if (s?.kind !== 'PORTAL' || !s.accountId) throw new UnauthorizedException('Please sign in.');
    const acc = await this.prisma.portalAccount.findUnique({ where: { id: s.accountId }, include: { party: true } });
    if (!acc || acc.partyId !== s.partyId || acc.companyId !== s.companyId) throw new UnauthorizedException('Please sign in.');
    if (!acc.isActive || !acc.party.isActive) throw new UnauthorizedException('Web ordering is switched off for your account. Please call us.');
    const user = { ...(await this.sessionFor(acc.companyId)), username: `web:${acc.loginId}` };
    if (!(await this.settings.bool(user, 'portal.enabled', false))) throw new UnauthorizedException('Web ordering is not open at the moment. Please call us to order.');
    return { acc, party: acc.party, user };
  }

  private async position(user: SessionUser, partyId: number) {
    const o = (await this.outstanding.forParties(this.prisma, user.companyId, 'CUSTOMER', todayUtc(), { partyIds: [partyId] })).get(partyId);
    const pending = await this.prisma.salesOrder.count({ where: { companyId: user.companyId, customerId: partyId, kind: 'ORDER', status: 'SAVED' } });
    return {
      outstanding: o?.balance ?? 0, overdueAmount: o?.overdueAmount ?? 0, overdueBills: o?.overdueBills ?? 0, unpaidBills: o?.bills.length ?? 0,
      creditLimit: o?.creditLimit ?? 0, onAccount: o?.onAccount ?? 0, openOrders: pending,
    };
  }

  private async priceFor(user: SessionUser, party: { id: number; areaId: number | null; priceLevelId: number | null; creditLimit: Prisma.Decimal; allowBilling: boolean; name: string }, input: WebOrderInput) {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!party.allowBilling) errors.push('Orders are on hold for your account. Please call us.');
    // Same product twice in the cart counts as one line.
    const wanted = new Map<number, number>();
    for (const l of input?.lines ?? []) {
      const id = Number(l?.productId);
      const q = num(l?.qty);
      if (!Number.isInteger(id) || id <= 0) continue;
      if (!(q > 0)) continue;
      wanted.set(id, q3((wanted.get(id) ?? 0) + q));
    }
    if (!wanted.size) errors.push('Your cart is empty.');
    if (wanted.size > 200) errors.push('At most 200 items in one order.');
    const cfg = await this.settings.byPrefix(user, 'portal.');
    const [products, stock, rules] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: [...wanted.keys()] } }, include: { taxCode: true } }),
      this.prisma.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId: user.companyId, productId: { in: [...wanted.keys()] } }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
      this.sales.pricingRules(user.companyId, party, todayUtc()),
    ]);
    const onHand = new Map(stock.map((x) => [x.productId, num(x._sum.qtyIn) + num(x._sum.freeIn) - num(x._sum.qtyOut) - num(x._sum.freeOut)]));
    const allowOut = cfg['portal.allowOutOfStock'] !== 'false';
    const lines = [...wanted].map(([productId, qty]) => {
      const p = products.find((x) => x.id === productId);
      if (!p || !p.isActive || !p.allowSale || !p.allowOnline) {
        errors.push(`${p?.name ?? 'An item'} is no longer available to order on the web.`);
        return null;
      }
      if (p.sellMultiples > 0 && qty % p.sellMultiples !== 0) errors.push(`${p.name}: sold in multiples of ${p.sellMultiples}.`);
      const rate = normalRate(rules, p.id, Number(p.saleRate)).rate;
      if (!(rate > 0)) errors.push(`${p.name}: no price set. Please call us for this item.`);
      const special = rules.special.find((x) => x.productId === p.id);
      const best = bestScheme(rules.schemes, p, qty, rate);
      const discPct = Math.max(special?.discPct ?? 0, best?.discPct ?? 0);
      const freeQty = best?.free ?? 0;
      const have = q3(onHand.get(p.id) ?? 0);
      if (qty + freeQty > have + 0.0005) {
        if (!allowOut) errors.push(`${p.name}: only ${Math.max(0, have)} in stock.`);
        else warnings.push(`${p.name}: ${have <= 0 ? 'out of stock' : `only ${have} in stock`}; the rest will follow when it arrives.`);
      }
      const amount = r2(qty * rate * (1 - discPct / 100));
      const gstPct = p.taxCode ? Number(p.taxCode.igst) + Number(p.taxCode.cess) : 0;
      return {
        productId: p.id, name: p.name, uom: p.uom, qty, freeQty, rate, discPct, amount, gstPct, gst: r2((amount * gstPct) / 100),
        offer: best && (best.free > 0 || best.discPct > 0) ? `${best.scheme.name}: ${schemeText(best.scheme)}` : null,
      };
    }).filter((l): l is NonNullable<typeof l> => !!l);
    const value = r2(lines.reduce((a, l) => a + l.amount, 0));
    const gst = r2(lines.reduce((a, l) => a + l.gst, 0));
    const total = r2(value + gst);
    const min = num(cfg['portal.minOrderValue']);
    if (min > 0 && value < min && lines.length) errors.push(`Smallest order is Rs ${min.toFixed(2)} before GST; this one is Rs ${value.toFixed(2)}.`);
    // Credit: what they owe plus this order against the limit, and anything overdue.
    const action = cfg['portal.creditCheck'] || 'WARN';
    if (action !== 'IGNORE' && lines.length) {
      const pos = await this.position(user, party.id);
      const limit = Number(party.creditLimit);
      const msgs: string[] = [];
      if (pos.overdueBills > 0) msgs.push(`Rs ${pos.overdueAmount.toFixed(2)} is overdue on ${pos.overdueBills} bill${pos.overdueBills === 1 ? '' : 's'}`);
      if (limit > 0 && pos.outstanding + total > limit + 0.004) msgs.push(`this order takes you to Rs ${(pos.outstanding + total).toFixed(2)}, above your credit limit of Rs ${limit.toFixed(2)}`);
      if (msgs.length) {
        const text = `${msgs.join('; ')}.`;
        if (action === 'BLOCK') errors.push(`We cannot take web orders now: ${text} Please pay the dues or call us.`);
        else warnings.push(`Please note: ${text} We may hold supply until the dues are cleared.`);
      }
    }
    return { lines, value, gst, total, errors, warnings };
  }

  /** Where each bill / challan is on its way: the latest trip it went on. */
  private async deliveries(docs: { type: string; id: number }[]) {
    const out = new Map<string, { status: string; tripNo: string; date: Date | null; receivedBy: string | null; reason: string | null }>();
    if (!docs.length) return out;
    const items = await this.prisma.dispatchItem.findMany({
      where: { OR: docs.map((d) => ({ sourceType: d.type, sourceId: d.id })), dispatch: { status: { not: 'CANCELLED' } } },
      include: { dispatch: { select: { docNo: true, status: true, docDate: true, dispatchedAt: true } } },
      orderBy: { id: 'asc' },
    });
    for (const it of items) {
      const status =
        it.status === 'DELIVERED' ? 'DELIVERED' : it.status === 'NOT_DELIVERED' ? 'NOT_DELIVERED' : it.dispatch.status === 'OUT' ? 'OUT_FOR_DELIVERY' : 'PACKING';
      out.set(`${it.sourceType}:${it.sourceId}`, { status, tripNo: it.dispatch.docNo, date: it.deliveredAt ?? it.dispatch.dispatchedAt ?? it.dispatch.docDate, receivedBy: it.receivedBy, reason: it.reason });
    }
    return out;
  }
}

/** Easy to read out on the phone: no 0/O, 1/l/I. */
function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += chars[randomInt(chars.length)];
  return s;
}

/** The customer's own pages (portal tokens only). */
@Controller('portal')
export class PortalController {
  constructor(private readonly svc: PortalService) {}

  @Public() @Post('login') login(@Body() body: { companyId?: number; loginId?: string; password?: string }) { return this.svc.login(body); }
  @PortalRoute() @Get('me') me(@CurrentPortal() s: PortalSession) { return this.svc.me(s); }
  @PortalRoute() @Post('change-password') changePassword(@CurrentPortal() s: PortalSession, @Body() body: { oldPassword?: string; newPassword?: string }) { return this.svc.changePassword(s, body); }
  @PortalRoute() @Get('catalogue') catalogue(@CurrentPortal() s: PortalSession) { return this.svc.catalogue(s); }
  @PortalRoute() @Post('price') price(@CurrentPortal() s: PortalSession, @Body() body: WebOrderInput) { return this.svc.price(s, body); }
  @PortalRoute() @Post('orders') place(@CurrentPortal() s: PortalSession, @Body() body: WebOrderInput) { return this.svc.placeOrder(s, body); }
  @PortalRoute() @Get('orders') orders(@CurrentPortal() s: PortalSession) { return this.svc.myOrders(s); }
  @PortalRoute() @Get('orders/:id') order(@CurrentPortal() s: PortalSession, @Param('id', ParseIntPipe) id: number) { return this.svc.myOrder(s, id); }
  @PortalRoute() @Post('orders/:id/cancel') cancel(@CurrentPortal() s: PortalSession, @Param('id', ParseIntPipe) id: number) { return this.svc.cancelMyOrder(s, id); }
  @PortalRoute() @Get('bills') bills(@CurrentPortal() s: PortalSession) { return this.svc.myBills(s); }
  @PortalRoute() @Get('bills/:id/print') billPrint(@CurrentPortal() s: PortalSession, @Param('id', ParseIntPipe) id: number) { return this.svc.myBillPrint(s, id); }
  @PortalRoute() @Get('account') account(@CurrentPortal() s: PortalSession) { return this.svc.myAccount(s); }
}

/** Staff pages: who has web access, and the web orders coming in. */
@Controller('portal-admin')
export class PortalAdminController {
  constructor(private readonly svc: PortalService) {}

  @Get('accounts') accounts(@CurrentUser() u: SessionUser, @Query('q') q?: string) { return this.svc.accounts(u, q); }
  @Post('accounts/:partyId') grant(@CurrentUser() u: SessionUser, @Param('partyId', ParseIntPipe) partyId: number, @Body() body: { loginId?: string; password?: string }) { return this.svc.grant(u, partyId, body); }
  @Post('accounts/:partyId/access') access(@CurrentUser() u: SessionUser, @Param('partyId', ParseIntPipe) partyId: number, @Body() body: { active?: boolean; unlock?: boolean }) { return this.svc.setAccess(u, partyId, body); }
  @Get('orders') orders(@CurrentUser() u: SessionUser, @Query('show') show?: string) { return this.svc.webOrders(u, show); }
  @Get('orders/waiting') waiting(@CurrentUser() u: SessionUser) { return this.svc.waitingCount(u); }
  @Post('orders/:id/accept') accept(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number) { return this.svc.accept(u, id); }
  @Post('orders/:id/reject') reject(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) { return this.svc.reject(u, id, body?.reason); }
}

