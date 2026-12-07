import {
  BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentRep, CurrentUser, Public, RepRoute, RepSession, SessionUser } from '../auth/auth.types';
import { SettingsService } from '../settings/settings.service';
import { SALEABLE } from '../stock/stock.service';
import { SalesService } from '../sales/sales.service';
import { SalesOrderService } from '../sales/sales-order.service';
import { OutstandingService } from '../accounts/outstanding.service';
import { VoucherService } from '../accounts/voucher.service';
import { bestScheme, normalRate, schemeCovers, schemeText } from '../sales/pricing-calc';
import { r2 } from '../purchase/purchase-calc';

/**
 * Module 33: the sales rep app. A rep signs in on the phone (/rep), sees today's beat (beat plan by weekday), the
 * customers on it with what they owe, takes orders at the customer's own prices and offers (they become sales orders
 * marked "rep"), records a reason when there is no order, and collects money (it waits for staff approval, then
 * becomes a receipt). Every call carries the GPS position; distance from the shop and the day's route are reported.
 *
 * The phone keeps working without network: every action is queued on the phone with its own clientId and sent through
 * POST /rep/sync; an action already taken (same clientId) is answered again, never done twice.
 */

const ACCESS_MENU = 'master.repApp';
const ACTIVITY_MENU = 'reports.repActivity';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const DAY_MS = 86400000;
const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v));
const q3 = (x: number) => Math.round(x * 1000) / 1000;
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null);
/** 1 = Monday … 7 = Sunday. */
const weekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;
export const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const coord = (v: unknown, max: number) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && Math.abs(n) <= max && n !== 0 ? Math.round(n * 1e7) / 1e7 : null;
};
/** Metres between two points (haversine). */
export const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};
const DEFAULT_REASONS = 'Shop closed,Stock still enough,Owner not available,Payment pending,Price / scheme issue,Will order next visit,Buying elsewhere';

export interface RepLine { productId: number; qty: number | string }
/** One queued action from the phone. */
export interface RepAction {
  clientId: string;
  kind: 'ORDER' | 'NO_ORDER' | 'COLLECTION' | 'DAY_START' | 'DAY_END';
  date?: string;
  at?: string;
  lat?: number | null;
  lng?: number | null;
  accuracy?: number | null;
  partyId?: number;
  lines?: RepLine[];
  remarks?: string;
  deliveryDate?: string | null;
  reason?: string;
  mode?: string;
  amount?: number | string;
  chequeNo?: string;
  chequeDate?: string;
  bankName?: string;
  reference?: string;
}
type Party = Prisma.PartyGetPayload<object>;

@Injectable()
export class RepService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
    private readonly sales: SalesService,
    private readonly orders: SalesOrderService,
    private readonly outstanding: OutstandingService,
    private readonly vouchers: VoucherService,
  ) {}

  // ───────────── rep side ─────────────

  async login(body: { companyId?: number; loginId?: string; password?: string }) {
    const companyId = Number(body?.companyId);
    const loginId = String(body?.loginId ?? '').trim().toLowerCase();
    if (!companyId || !loginId || !body?.password) throw new BadRequestException('Choose the company and enter your login id and password.');
    const acc = await this.prisma.repAccount.findUnique({ where: { companyId_loginId: { companyId, loginId } }, include: { rep: true } });
    const fail = new UnauthorizedException('Login id or password is incorrect.');
    if (!acc) throw fail;
    if (acc.lockedUntil && acc.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Too many wrong passwords. Try again after ${acc.lockedUntil.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}, or ask the office to unlock it.`);
    }
    if (!(await bcrypt.compare(String(body.password), acc.passwordHash))) {
      const failed = acc.failedLogins + 1;
      await this.prisma.repAccount.update({
        where: { id: acc.id },
        data: failed >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } : { failedLogins: failed },
      });
      throw fail;
    }
    if (!acc.isActive || !acc.rep.isActive) throw new UnauthorizedException('The rep app is switched off for you. Please call the office.');
    await this.prisma.repAccount.update({ where: { id: acc.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const user = await this.sessionFor(acc.companyId, acc.loginId);
    await this.audit.log(user, 'Rep app account', String(acc.id), 'LOGIN');
    const token: RepSession = { kind: 'REP', accountId: acc.id, repId: acc.repId, companyId: acc.companyId };
    return { token: await this.jwt.signAsync(token, { expiresIn: '30d' }), ...(await this.me(token)) };
  }

  async me(s: RepSession) {
    const { acc, rep } = await this.ctx(s);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: s.companyId }, select: { name: true, city: true, phone: true } });
    return { account: { loginId: acc.loginId, mustChangePassword: acc.mustChangePassword }, rep: { code: rep.code, name: rep.name, mobile: rep.mobile }, company };
  }

  async changePassword(s: RepSession, body: { oldPassword?: string; newPassword?: string }) {
    const { acc } = await this.ctx(s);
    if (!body?.oldPassword || !(await bcrypt.compare(body.oldPassword, acc.passwordHash))) throw new BadRequestException('Current password is incorrect.');
    const pw = String(body.newPassword ?? '');
    if (pw.length < 8) throw new BadRequestException('New password must be at least 8 characters.');
    if (pw === body.oldPassword) throw new BadRequestException('Choose a password different from the current one.');
    await this.prisma.repAccount.update({ where: { id: acc.id }, data: { passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: false } });
    return { ok: true };
  }

  /**
   * Everything the phone needs for the day, kept on the phone so it works without network: today's beat and
   * customers (with dues and today's calls), every customer of the rep, products with stock and each customer's own
   * rates and offers, targets, the no-order reasons.
   */
  async today(s: RepSession, date?: string) {
    const { rep, user } = await this.ctx(s);
    const d = this.workDate(date);
    const wd = weekday(d);
    const cfg = await this.settings.byPrefix(user, 'rep.');
    const beats = await this.prisma.repBeat.findMany({ where: { repId: rep.id }, include: { area: { select: { id: true, name: true } } } });
    const todays = beats.filter((b) => b.weekday === wd);
    const parties = await this.myCustomers(rep.id, s.companyId, beats.map((b) => b.areaId));
    const ids = parties.map((p) => p.id);
    const [out, visits, lastOrders, products, stock, dayRow, targets] = await Promise.all([
      this.outstanding.forParties(this.prisma, s.companyId, 'CUSTOMER', d, { partyIds: ids }),
      this.prisma.repVisit.findMany({ where: { companyId: s.companyId, repId: rep.id, visitDate: d }, orderBy: { at: 'asc' } }),
      this.prisma.salesOrder.groupBy({ by: ['customerId'], where: { companyId: s.companyId, customerId: { in: ids }, kind: 'ORDER', status: { not: 'CANCELLED' } }, _max: { docDate: true } }),
      this.prisma.product.findMany({
        where: { companyId: s.companyId, isActive: true, allowSale: true }, orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, uom: true, mrp: true, saleRate: true, sellMultiples: true, unitsPerCase: true, categoryId: true, manufacturerId: true, category: { select: { name: true } }, taxCode: { select: { igst: true, cess: true } } },
      }),
      this.prisma.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId: s.companyId }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
      this.prisma.repDay.findUnique({ where: { repId_date: { repId: rep.id, date: d } } }),
      this.targets(s.companyId, rep, d),
    ]);
    const onHand = new Map(stock.map((x) => [x.productId, q3(num(x._sum.qtyIn) + num(x._sum.freeIn) - num(x._sum.qtyOut) - num(x._sum.freeOut))]));
    const last = new Map(lastOrders.map((o) => [o.customerId, o._max.docDate]));
    // Each customer's own rate / offer, only where it differs from the list price (keeps the download small).
    const prices: Record<number, { productId: number; rate: number; offers: string[] }[]> = {};
    for (const p of parties) {
      const rules = await this.sales.pricingRules(s.companyId, p, d);
      const own = products
        .map((pr) => ({ productId: pr.id, rate: normalRate(rules, pr.id, Number(pr.saleRate)).rate, offers: rules.schemes.filter((sc) => schemeCovers(sc, pr)).map((sc) => `${sc.name}: ${schemeText(sc)}`), list: Number(pr.saleRate) }))
        .filter((x) => x.rate !== x.list || x.offers.length)
        .map(({ list: _l, ...x }) => x);
      if (own.length) prices[p.id] = own;
    }
    const todayAreas = new Set(todays.map((b) => b.areaId));
    const noBeats = !beats.length;
    return {
      date: iso(d), weekday: WEEKDAYS[wd], fetchedAt: new Date().toISOString(),
      beats: todays.map((b) => b.area.name), plan: beats.map((b) => ({ weekday: b.weekday, area: b.area.name })),
      day: dayRow ? { startAt: dayRow.startAt, endAt: dayRow.endAt } : null,
      customers: parties.map((p) => {
        const o = out.get(p.id);
        const mine = visits.filter((v) => v.partyId === p.id);
        return {
          id: p.id, code: p.code, name: p.name, city: p.city, address: [p.address1, p.address2].filter(Boolean).join(', '), mobile: p.mobile,
          area: p.area?.name ?? null, onBeatToday: noBeats || (p.areaId != null && todayAreas.has(p.areaId)),
          lat: p.latitude != null ? Number(p.latitude) : null, lng: p.longitude != null ? Number(p.longitude) : null,
          outstanding: o?.balance ?? 0, overdue: o?.overdueAmount ?? 0, overdueBills: o?.overdueBills ?? 0, creditLimit: Number(p.creditLimit),
          bills: (o?.bills ?? []).slice(0, 8).map((b) => ({ billNo: b.billNo, billDate: iso(b.billDate), balance: b.balance, daysOverdue: b.daysOverdue })),
          lastOrder: last.get(p.id) ? iso(last.get(p.id)!) : null,
          calls: mine.map((v) => v.outcome),
          allowBilling: p.allowBilling,
        };
      }),
      products: products.map((p) => ({
        id: p.id, code: p.code, name: p.name, uom: p.uom, category: p.category?.name ?? null, mrp: Number(p.mrp), rate: Number(p.saleRate),
        gstPct: p.taxCode ? Number(p.taxCode.igst) + Number(p.taxCode.cess) : 0, sellMultiples: p.sellMultiples, unitsPerCase: p.unitsPerCase, stock: onHand.get(p.id) ?? 0,
      })),
      prices,
      targets,
      reasons: (cfg['rep.noOrderReasons'] || DEFAULT_REASONS).split(',').map((x) => x.trim()).filter(Boolean),
      gpsRequired: cfg['rep.gpsRequired'] === 'true',
    };
  }

  /** One customer: open bills, recent orders and calls, collections waiting for approval. */
  async customer(s: RepSession, partyId: number) {
    const { rep } = await this.ctx(s);
    const party = await this.ownCustomer(rep.id, s.companyId, partyId);
    const [orders, visits, pending] = await Promise.all([
      this.prisma.salesOrder.findMany({ where: { companyId: s.companyId, customerId: party.id, kind: 'ORDER' }, orderBy: [{ docDate: 'desc' }, { id: 'desc' }], take: 6, select: { id: true, docNo: true, docDate: true, amount: true, status: true, source: true } }),
      this.prisma.repVisit.findMany({ where: { companyId: s.companyId, partyId: party.id }, orderBy: { at: 'desc' }, take: 6, include: { rep: { select: { name: true } } } }),
      this.prisma.repCollection.findMany({ where: { companyId: s.companyId, partyId: party.id, status: 'PENDING' }, orderBy: { at: 'desc' } }),
    ]);
    return {
      orders: orders.map((o) => ({ ...o, amount: Number(o.amount) })),
      visits: visits.map((v) => ({ at: v.at, outcome: v.outcome, reason: v.reason, rep: v.rep.name })),
      pendingCollections: pending.map((c) => ({ at: c.at, mode: c.mode, amount: Number(c.amount) })),
    };
  }

  /** Prices an order exactly as it will be saved (customer's rate, best offer, GST) with warnings. Nothing is saved. */
  async price(s: RepSession, body: { partyId?: number; lines?: RepLine[] }) {
    const { rep, user } = await this.ctx(s);
    const party = await this.ownCustomer(rep.id, s.companyId, Number(body?.partyId));
    return this.quote(user, party, body?.lines ?? [], todayUtc());
  }

  /**
   * Takes the queued actions from the phone, in order. Each is done once: an action whose clientId was already taken
   * is answered with what was done then. One failing action does not stop the others.
   */
  async sync(s: RepSession, body: { actions?: RepAction[] }) {
    const { rep, user } = await this.ctx(s);
    const actions = Array.isArray(body?.actions) ? body.actions.slice(0, 200) : [];
    const cfg = await this.settings.byPrefix(user, 'rep.');
    const results: { clientId: string; ok: boolean; message?: string; docNo?: string; warnings?: string[] }[] = [];
    for (const a of actions) {
      const clientId = String(a?.clientId ?? '').slice(0, 64);
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) { results.push({ clientId, ok: false, message: 'Bad action id.' }); continue; }
      try {
        results.push({ clientId, ok: true, ...(await this.take(user, rep, a, clientId, cfg)) });
      } catch (e) {
        const err = e as { response?: { message?: string | string[] }; message: string };
        const m = err.response?.message ?? err.message;
        results.push({ clientId, ok: false, message: Array.isArray(m) ? m.join(' ') : m });
      }
    }
    return { results };
  }

  /** The rep's own day: calls, orders and collections (for the Work tab). */
  async myDay(s: RepSession, date?: string) {
    const { rep } = await this.ctx(s);
    const d = this.workDate(date);
    const [visits, collections] = await Promise.all([
      this.prisma.repVisit.findMany({ where: { companyId: s.companyId, repId: rep.id, visitDate: d }, orderBy: { at: 'asc' }, include: { party: { select: { name: true } } } }),
      this.prisma.repCollection.findMany({ where: { companyId: s.companyId, repId: rep.id, docDate: d }, orderBy: { at: 'asc' }, include: { party: { select: { name: true } } } }),
    ]);
    const orderIds = visits.map((v) => v.orderId).filter((x): x is number => !!x);
    const orders = await this.prisma.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, docNo: true, amount: true, status: true } });
    const om = new Map(orders.map((o) => [o.id, o]));
    return {
      date: iso(d),
      calls: visits.map((v) => ({ at: v.at, customer: v.party.name, outcome: v.outcome, reason: v.reason, order: v.orderId ? { docNo: om.get(v.orderId)?.docNo, amount: Number(om.get(v.orderId)?.amount ?? 0), status: om.get(v.orderId)?.status } : null, distanceM: v.distanceM })),
      collections: collections.map((c) => ({ at: c.at, customer: c.party.name, mode: c.mode, amount: Number(c.amount), status: c.status, rejectReason: c.rejectReason })),
    };
  }

  // ───────────── staff side ─────────────

  /** Reps with their app access and beat plan (Master → Rep app access). */
  async accounts(user: SessionUser) {
    await this.permissions.require(user, ACCESS_MENU, 'view');
    const [reps, areas] = await Promise.all([
      // Inactive reps cannot sign in to the app (Master → Sales rep switches them back on).
      this.prisma.rep.findMany({
        where: { companyId: user.companyId, isActive: true }, orderBy: { name: 'asc' },
        include: { appAccount: { select: { loginId: true, isActive: true, mustChangePassword: true, lastLoginAt: true, lockedUntil: true } }, beats: { include: { area: { select: { name: true } } } }, _count: { select: { parties: true } } },
      }),
      this.prisma.area.findMany({ where: { companyId: user.companyId, isActive: true }, orderBy: [{ type: 'asc' }, { name: 'asc' }], select: { id: true, name: true, type: true } }),
    ]);
    return {
      areas,
      rows: reps.map(({ appAccount: a, beats, _count, ...r }) => ({
        id: r.id, code: r.code, name: r.name, mobile: r.mobile, isActive: r.isActive, monthlyTarget: Number(r.monthlyTarget), customers: _count.parties,
        access: a ? { ...a, locked: !!a.lockedUntil && a.lockedUntil > new Date() } : null,
        beats: beats.sort((x, y) => x.weekday - y.weekday).map((b) => ({ weekday: b.weekday, areaId: b.areaId, area: b.area.name })),
      })),
    };
  }

  async grant(user: SessionUser, repId: number, body: { loginId?: string; password?: string }) {
    await this.permissions.require(user, ACCESS_MENU, 'edit');
    const rep = await this.prisma.rep.findFirst({ where: { id: repId, companyId: user.companyId }, include: { appAccount: true } });
    if (!rep) throw new NotFoundException('Rep not found');
    const loginId = String(body?.loginId ?? rep.appAccount?.loginId ?? rep.mobile ?? rep.code).trim().toLowerCase();
    if (!/^[a-z0-9._@-]{3,40}$/.test(loginId)) throw new BadRequestException('Login id: 3 to 40 letters, digits or . _ @ - (the mobile number works well).');
    const clash = await this.prisma.repAccount.findFirst({ where: { companyId: user.companyId, loginId, repId: { not: rep.id } }, include: { rep: { select: { name: true } } } });
    if (clash) throw new BadRequestException(`Login id "${loginId}" is already used by ${clash.rep.name}.`);
    const given = String(body?.password ?? '');
    if (given && given.length < 8) throw new BadRequestException('Password must be at least 8 characters.');
    const password = given || tempPassword();
    const data = { loginId, passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true, isActive: true, failedLogins: 0, lockedUntil: null };
    const acc = rep.appAccount
      ? await this.prisma.repAccount.update({ where: { id: rep.appAccount.id }, data })
      : await this.prisma.repAccount.create({ data: { ...data, companyId: user.companyId, repId: rep.id, createdBy: user.userId } });
    await this.audit.log(user, 'Rep app account', String(acc.id), rep.appAccount ? 'PASSWORD' : 'CREATE', undefined, { rep: rep.name, loginId });
    return { loginId, password: given ? null : password, rep: rep.name };
  }

  async setAccess(user: SessionUser, repId: number, body: { active?: boolean; unlock?: boolean }) {
    await this.permissions.require(user, ACCESS_MENU, 'edit');
    const acc = await this.prisma.repAccount.findFirst({ where: { repId, companyId: user.companyId } });
    if (!acc) throw new NotFoundException('This rep has no app access yet.');
    const data: Prisma.RepAccountUpdateInput = {};
    if (body?.active !== undefined) data.isActive = !!body.active;
    if (body?.unlock) Object.assign(data, { failedLogins: 0, lockedUntil: null });
    await this.prisma.repAccount.update({ where: { id: acc.id }, data });
    await this.audit.log(user, 'Rep app account', String(acc.id), 'UPDATE', { isActive: acc.isActive }, body);
    return { ok: true };
  }

  /** Beat plan: the beats a rep works on each weekday (replaces the plan). */
  async setBeats(user: SessionUser, repId: number, body: { beats?: { weekday: number; areaId: number }[] }) {
    await this.permissions.require(user, ACCESS_MENU, 'edit');
    const rep = await this.prisma.rep.findFirst({ where: { id: repId, companyId: user.companyId } });
    if (!rep) throw new NotFoundException('Rep not found');
    const want = (body?.beats ?? []).map((b) => ({ weekday: Number(b.weekday), areaId: Number(b.areaId) }));
    if (want.some((b) => !(b.weekday >= 1 && b.weekday <= 7))) throw new BadRequestException('Weekday must be 1 (Monday) to 7 (Sunday).');
    const areas = await this.prisma.area.findMany({ where: { companyId: user.companyId, id: { in: want.map((b) => b.areaId) } }, select: { id: true } });
    if (areas.length !== new Set(want.map((b) => b.areaId)).size) throw new BadRequestException('A beat in the plan was not found.');
    const before = await this.prisma.repBeat.findMany({ where: { repId } });
    await this.prisma.$transaction([
      this.prisma.repBeat.deleteMany({ where: { repId } }),
      this.prisma.repBeat.createMany({ data: want.map((b) => ({ ...b, repId, companyId: user.companyId })), skipDuplicates: true }),
    ]);
    await this.audit.log(user, 'Rep beat plan', String(repId), 'UPDATE', before.map((b) => `${b.weekday}:${b.areaId}`), want.map((b) => `${b.weekday}:${b.areaId}`));
    return { ok: true, beats: want.length };
  }

  /**
   * A day of the reps' work (Reports → Rep activity): per rep the calls, productive calls, orders, collections,
   * distance travelled and the route; every call with its outcome and distance from the shop; beat customers not called.
   */
  async activity(user: SessionUser, date?: string, repId?: number) {
    await this.permissions.require(user, ACTIVITY_MENU, 'view');
    const d = day(date) ?? todayUtc();
    const wd = weekday(d);
    const reps = await this.prisma.rep.findMany({ where: { companyId: user.companyId, isActive: true, ...(repId ? { id: repId } : {}) }, orderBy: { name: 'asc' }, include: { beats: { include: { area: { select: { name: true } } } }, appAccount: { select: { id: true } } } });
    const [visits, collections, days] = await Promise.all([
      this.prisma.repVisit.findMany({ where: { companyId: user.companyId, visitDate: d, repId: { in: reps.map((r) => r.id) } }, orderBy: { at: 'asc' }, include: { party: { select: { code: true, name: true, area: { select: { name: true } } } } } }),
      this.prisma.repCollection.findMany({ where: { companyId: user.companyId, docDate: d, repId: { in: reps.map((r) => r.id) } } }),
      this.prisma.repDay.findMany({ where: { companyId: user.companyId, date: d, repId: { in: reps.map((r) => r.id) } } }),
    ]);
    const orders = await this.prisma.salesOrder.findMany({ where: { id: { in: visits.map((v) => v.orderId).filter((x): x is number => !!x) } }, select: { id: true, docNo: true, amount: true, status: true } });
    const om = new Map(orders.map((o) => [o.id, o]));
    const out = [];
    for (const r of reps) {
      const mine = visits.filter((v) => v.repId === r.id);
      const dayRow = days.find((x) => x.repId === r.id);
      // Reps without the app and with nothing that day are left out (they would only show zeros).
      if (!r.appAccount && !mine.length && !dayRow && !repId) continue;
      const beatIds = r.beats.filter((b) => b.weekday === wd).map((b) => b.areaId);
      const onBeat = beatIds.length ? await this.prisma.party.findMany({ where: { companyId: user.companyId, type: 'CUSTOMER', isActive: true, areaId: { in: beatIds }, OR: [{ repId: r.id }, { repId: null }] }, select: { id: true, code: true, name: true, area: { select: { name: true } } }, orderBy: { name: 'asc' } }) : [];
      const called = new Set(mine.map((v) => v.partyId));
      const route = [
        ...(dayRow?.startLat != null ? [{ at: dayRow.startAt, lat: Number(dayRow.startLat), lng: Number(dayRow.startLng), label: 'Day start' }] : []),
        ...mine.filter((v) => v.lat != null).map((v) => ({ at: v.at, lat: Number(v.lat), lng: Number(v.lng), label: v.party.name })),
        ...(dayRow?.endLat != null && dayRow.endAt ? [{ at: dayRow.endAt, lat: Number(dayRow.endLat), lng: Number(dayRow.endLng), label: 'Day end' }] : []),
      ];
      let km = 0;
      for (let i = 1; i < route.length; i++) km += metres(route[i - 1], route[i]) / 1000;
      const coll = collections.filter((c) => c.repId === r.id);
      const ordersValue = r2(mine.filter((v) => v.orderId && om.get(v.orderId)?.status !== 'CANCELLED').reduce((a, v) => a + Number(om.get(v.orderId!)?.amount ?? 0), 0));
      out.push({
        repId: r.id, code: r.code, name: r.name, beats: r.beats.filter((b) => b.weekday === wd).map((b) => b.area.name),
        dayStart: dayRow?.startAt ?? null, dayEnd: dayRow?.endAt ?? null,
        calls: called.size, productive: new Set(mine.filter((v) => v.outcome === 'ORDER').map((v) => v.partyId)).size,
        orders: mine.filter((v) => v.orderId).length, ordersValue, collected: r2(coll.filter((c) => c.status !== 'REJECTED').reduce((a, c) => a + Number(c.amount), 0)),
        km: Math.round(km * 10) / 10, route,
        visits: mine.map((v) => ({
          at: v.at, customer: v.party.name, code: v.party.code, area: v.party.area?.name ?? null, outcome: v.outcome, reason: v.reason, remarks: v.remarks,
          order: v.orderId ? om.get(v.orderId) ?? null : null, lat: v.lat != null ? Number(v.lat) : null, lng: v.lng != null ? Number(v.lng) : null, distanceM: v.distanceM, accuracyM: v.accuracyM,
        })),
        notCalled: onBeat.filter((p) => !called.has(p.id)).map((p) => ({ code: p.code, name: p.name, area: p.area?.name ?? null })),
      });
    }
    return { date: iso(d), weekday: WEEKDAYS[wd], reps: out };
  }

  /** Collections from the reps: waiting for approval first (show=all for everything). */
  async collections(user: SessionUser, show?: string) {
    await this.permissions.require(user, ACTIVITY_MENU, 'view');
    const rows = await this.prisma.repCollection.findMany({
      where: { companyId: user.companyId, ...(show === 'all' ? {} : { status: 'PENDING' }) },
      orderBy: [{ status: 'desc' }, { at: 'desc' }], take: 300,
      include: { rep: { select: { name: true } }, party: { select: { code: true, name: true } } },
    });
    const vids = rows.map((r) => r.voucherId).filter((x): x is number => !!x);
    const vs = await this.prisma.voucher.findMany({ where: { id: { in: vids } }, select: { id: true, docNo: true } });
    const vm = new Map(vs.map((v) => [v.id, v.docNo]));
    return rows.map((r) => ({ ...r, amount: Number(r.amount), receiptNo: r.voucherId ? vm.get(r.voucherId) ?? null : null }));
  }

  async pendingCount(user: SessionUser) {
    const rm = user.isSystemRole ? true : await this.prisma.roleMenu.findFirst({ where: { roleId: user.roleId, canView: true, menu: { key: ACTIVITY_MENU } } });
    if (!rm) return { count: 0 };
    return { count: await this.prisma.repCollection.count({ where: { companyId: user.companyId, status: 'PENDING' } }) };
  }

  /**
   * Money handed over by the rep: becomes a receipt (cash → the cash account, cheque / UPI → the bank chosen or the
   * first bank), settled against the customer's oldest bills first; the rest stays on account.
   */
  async approve(user: SessionUser, id: number, body: { accountId?: number }) {
    await this.permissions.require(user, ACTIVITY_MENU, 'edit');
    const c = await this.prisma.repCollection.findFirst({ where: { id, companyId: user.companyId }, include: { rep: { select: { name: true } } } });
    if (!c) throw new NotFoundException('Collection not found');
    if (c.status !== 'PENDING') throw new BadRequestException(`This collection is already ${c.status.toLowerCase()}.`);
    const accounts = await this.vouchers.accounts(user);
    const account = body?.accountId ? accounts.find((a) => a.id === Number(body.accountId)) : accounts.find((a) => a.type === (c.mode === 'CASH' ? 'CASH' : 'BANK'));
    if (!account) throw new BadRequestException(c.mode === 'CASH' ? 'No cash account found.' : 'Choose the bank account the money goes to.');
    const o = await this.outstanding.forParty(this.prisma, user.companyId, 'CUSTOMER', c.partyId, todayUtc());
    let left = Number(c.amount);
    const allocations: { billType: 'SALE' | 'OPENING'; billId: number | null; amount: number }[] = [];
    for (const b of o?.bills ?? []) {
      if (left <= 0.004) break;
      if (b.billType === 'PURCHASE' || b.balance <= 0) continue;
      const amt = r2(Math.min(left, b.balance));
      allocations.push({ billType: b.billType, billId: b.billId, amount: amt });
      left = r2(left - amt);
    }
    // A rep's collection is dated the day the money was taken (or today, if that day is already locked / outside the year).
    const v = await this.vouchers.create(user, 'RECEIPT', {
      docDate: iso(c.docDate), partyId: c.partyId, accountId: account.id, mode: c.mode, amount: Number(c.amount),
      chequeNo: c.chequeNo ?? undefined, chequeDate: c.chequeDate ? iso(c.chequeDate) : undefined, bankName: c.bankName ?? undefined, reference: c.reference ?? undefined,
      narration: `Collected by ${c.rep.name}${c.remarks ? ` · ${c.remarks}` : ''}`, allocations,
    });
    await this.prisma.repCollection.update({ where: { id }, data: { status: 'APPROVED', voucherId: v.id, decidedBy: user.userId, decidedAt: new Date() } });
    await this.audit.log(user, 'Rep collection', String(id), 'APPROVE', undefined, { receipt: v.docNo, amount: Number(c.amount) });
    return { ok: true, receiptNo: v.docNo };
  }

  async reject(user: SessionUser, id: number, reason?: string) {
    await this.permissions.require(user, ACTIVITY_MENU, 'edit');
    const why = String(reason ?? '').trim();
    if (!why) throw new BadRequestException('Give the reason; the rep sees it in the app.');
    const c = await this.prisma.repCollection.findFirst({ where: { id, companyId: user.companyId } });
    if (!c) throw new NotFoundException('Collection not found');
    if (c.status !== 'PENDING') throw new BadRequestException(`This collection is already ${c.status.toLowerCase()}.`);
    await this.prisma.repCollection.update({ where: { id }, data: { status: 'REJECTED', rejectReason: why, decidedBy: user.userId, decidedAt: new Date() } });
    await this.audit.log(user, 'Rep collection', String(id), 'REJECT', undefined, { reason: why });
    return { ok: true };
  }

  /** Rep performance over a period: calls, productive %, orders, billed sales against the monthly target, collections, km. */
  async performance(user: SessionUser, from?: string, to?: string) {
    await this.permissions.require(user, ACTIVITY_MENU, 'view');
    const t = day(to) ?? todayUtc();
    const f = day(from) ?? new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
    if (f > t) throw new BadRequestException('From is after To.');
    const reps = await this.prisma.rep.findMany({ where: { companyId: user.companyId, isActive: true }, orderBy: { name: 'asc' } });
    const ids = reps.map((r) => r.id);
    const [visits, colls, sales, days] = await Promise.all([
      this.prisma.repVisit.findMany({ where: { companyId: user.companyId, repId: { in: ids }, visitDate: { gte: f, lte: t } }, select: { repId: true, partyId: true, visitDate: true, outcome: true, orderId: true, at: true, lat: true, lng: true } }),
      this.prisma.repCollection.groupBy({ by: ['repId', 'status'], where: { companyId: user.companyId, repId: { in: ids }, docDate: { gte: f, lte: t } }, _sum: { amount: true } }),
      this.prisma.sale.groupBy({ by: ['repId'], where: { companyId: user.companyId, repId: { in: ids }, status: 'SAVED', docDate: { gte: f, lte: t } }, _sum: { taxableAmount: true, netAmount: true }, _count: { _all: true } }),
      this.prisma.repDay.findMany({ where: { companyId: user.companyId, repId: { in: ids }, date: { gte: f, lte: t } } }),
    ]);
    const orders = await this.prisma.salesOrder.findMany({ where: { id: { in: visits.map((v) => v.orderId).filter((x): x is number => !!x) }, status: { not: 'CANCELLED' } }, select: { id: true, amount: true } });
    const om = new Map(orders.map((o) => [o.id, Number(o.amount)]));
    const months = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + t.getUTCMonth() - f.getUTCMonth() + 1;
    const fullMonths = Math.max(1, months);
    return {
      from: iso(f), to: iso(t),
      rows: reps.map((r) => {
        const mine = visits.filter((v) => v.repId === r.id);
        const callKeys = new Set(mine.map((v) => `${iso(v.visitDate)}:${v.partyId}`));
        const productive = new Set(mine.filter((v) => v.outcome === 'ORDER').map((v) => `${iso(v.visitDate)}:${v.partyId}`));
        const s = sales.find((x) => x.repId === r.id);
        const target = r2(Number(r.monthlyTarget) * fullMonths);
        const billed = r2(num(s?._sum.taxableAmount));
        // Distance: per day, start → calls → end.
        let km = 0;
        const byDay = new Map<string, { at: Date; lat: number; lng: number }[]>();
        for (const v of mine) if (v.lat != null) { const k = iso(v.visitDate); byDay.set(k, [...(byDay.get(k) ?? []), { at: v.at, lat: Number(v.lat), lng: Number(v.lng) }]); }
        for (const dd of days.filter((x) => x.repId === r.id)) {
          const k = iso(dd.date);
          const pts = byDay.get(k) ?? [];
          if (dd.startLat != null) pts.push({ at: dd.startAt, lat: Number(dd.startLat), lng: Number(dd.startLng) });
          if (dd.endLat != null && dd.endAt) pts.push({ at: dd.endAt, lat: Number(dd.endLat), lng: Number(dd.endLng) });
          byDay.set(k, pts);
        }
        for (const pts of byDay.values()) { pts.sort((a, b) => a.at.getTime() - b.at.getTime()); for (let i = 1; i < pts.length; i++) km += metres(pts[i - 1], pts[i]) / 1000; }
        return {
          repId: r.id, code: r.code, name: r.name, days: new Set(mine.map((v) => iso(v.visitDate))).size,
          calls: callKeys.size, productive: productive.size, productivePct: callKeys.size ? Math.round((productive.size / callKeys.size) * 100) : 0,
          noOrder: mine.filter((v) => v.outcome === 'NO_ORDER').length,
          orders: mine.filter((v) => v.orderId && om.has(v.orderId)).length, ordersValue: r2(mine.reduce((a, v) => a + (v.orderId ? om.get(v.orderId) ?? 0 : 0), 0)),
          bills: s?._count._all ?? 0, billed, target, achievementPct: target > 0 ? Math.round((billed / target) * 100) : null,
          collected: r2(colls.filter((c) => c.repId === r.id && c.status === 'APPROVED').reduce((a, c) => a + num(c._sum.amount), 0)),
          collectionsWaiting: r2(colls.filter((c) => c.repId === r.id && c.status === 'PENDING').reduce((a, c) => a + num(c._sum.amount), 0)),
          km: Math.round(km * 10) / 10,
        };
      }),
      reasons: await this.prisma.repVisit.groupBy({ by: ['reason'], where: { companyId: user.companyId, repId: { in: ids }, outcome: 'NO_ORDER', visitDate: { gte: f, lte: t } }, _count: { _all: true }, orderBy: { _count: { reason: 'desc' } } })
        .then((g) => g.map((x) => ({ reason: x.reason ?? '—', count: x._count._all }))),
    };
  }

  // ───────────── helpers ─────────────

  /** One action from the phone. */
  private async take(user: SessionUser, rep: { id: number; name: string }, a: RepAction, clientId: string, cfg: Record<string, string>) {
    const c = user.companyId;
    const d = this.workDate(a.date);
    const at = a.at && !Number.isNaN(new Date(a.at).getTime()) ? new Date(Math.min(new Date(a.at).getTime(), Date.now())) : new Date();
    const lat = coord(a.lat, 90);
    const lng = lat != null ? coord(a.lng, 180) : null;
    const accuracyM = a.accuracy != null && Number.isFinite(Number(a.accuracy)) ? Math.round(Number(a.accuracy)) : null;
    const gpsRequired = cfg['rep.gpsRequired'] === 'true';

    if (a.kind === 'DAY_START' || a.kind === 'DAY_END') {
      const existing = await this.prisma.repDay.findUnique({ where: { repId_date: { repId: rep.id, date: d } } });
      if (a.kind === 'DAY_START') {
        if (!existing) await this.prisma.repDay.create({ data: { companyId: c, repId: rep.id, date: d, startAt: at, startLat: lat, startLng: lng } });
        return {};
      }
      if (!existing) await this.prisma.repDay.create({ data: { companyId: c, repId: rep.id, date: d, startAt: at, endAt: at, endLat: lat, endLng: lng } });
      else await this.prisma.repDay.update({ where: { id: existing.id }, data: { endAt: at, endLat: lat, endLng: lng } });
      return {};
    }

    // Already taken: answer as then.
    const done = await this.prisma.repVisit.findUnique({ where: { companyId_clientId: { companyId: c, clientId } } });
    if (done) {
      const o = done.orderId ? await this.prisma.salesOrder.findUnique({ where: { id: done.orderId }, select: { docNo: true } }) : null;
      return { docNo: o?.docNo, repeated: true };
    }
    if (gpsRequired && lat == null) throw new BadRequestException('Location is needed for every call: switch on GPS and try again.');
    const party = await this.ownCustomer(rep.id, c, Number(a.partyId));
    // The shop's location: pinned by the first accurate call there; later calls are measured against it.
    let distanceM: number | null = null;
    if (lat != null && lng != null) {
      if (party.latitude != null && party.longitude != null) distanceM = metres({ lat, lng }, { lat: Number(party.latitude), lng: Number(party.longitude) });
      else if (cfg['rep.pinShops'] !== 'false' && (accuracyM == null || accuracyM <= 100)) {
        await this.prisma.party.update({ where: { id: party.id }, data: { latitude: lat, longitude: lng } });
        distanceM = 0;
      }
    }
    const visit = { companyId: c, repId: rep.id, partyId: party.id, visitDate: d, at, lat, lng, accuracyM, distanceM, clientId, remarks: String(a.remarks ?? '').trim().slice(0, 300) || null };

    if (a.kind === 'NO_ORDER') {
      const reason = String(a.reason ?? '').trim().slice(0, 80);
      if (!reason) throw new BadRequestException('Choose why there was no order.');
      await this.prisma.repVisit.create({ data: { ...visit, outcome: 'NO_ORDER', reason } });
      return {};
    }

    if (a.kind === 'COLLECTION') {
      const mode = ['CASH', 'CHEQUE', 'UPI'].includes(String(a.mode)) ? String(a.mode) : '';
      const amount = r2(num(a.amount));
      if (!mode) throw new BadRequestException('Choose cash, cheque or UPI.');
      if (!(amount > 0) || amount > 10_000_000) throw new BadRequestException('Enter the amount collected.');
      const chequeDate = day(a.chequeDate);
      if (mode === 'CHEQUE' && (!String(a.chequeNo ?? '').trim() || !chequeDate)) throw new BadRequestException('Enter the cheque number and date.');
      if (mode === 'UPI' && !String(a.reference ?? '').trim()) throw new BadRequestException('Enter the UPI reference number.');
      const col = await this.prisma.repCollection.create({
        data: {
          companyId: c, repId: rep.id, partyId: party.id, docDate: d, at, mode, amount, lat, lng, clientId,
          chequeNo: mode === 'CHEQUE' ? String(a.chequeNo).trim().slice(0, 20) : null, chequeDate: mode === 'CHEQUE' ? chequeDate : null,
          bankName: mode === 'CHEQUE' ? String(a.bankName ?? '').trim().slice(0, 60) || null : null,
          reference: mode === 'UPI' ? String(a.reference).trim().slice(0, 40) : null, remarks: visit.remarks,
        },
      });
      await this.prisma.repVisit.create({ data: { ...visit, outcome: 'COLLECTION', collectionId: col.id } });
      return {};
    }

    if (a.kind === 'ORDER') {
      const quote = await this.quote(user, party, a.lines ?? [], d, cfg);
      if (quote.errors.length) throw new BadRequestException(quote.errors.join(' '));
      const order = await this.orders.create(
        user,
        {
          docDate: iso(d), customerId: party.id, repId: rep.id, deliveryDate: a.deliveryDate || null, remarks: visit.remarks ?? undefined,
          lines: quote.lines.map((l) => ({ productId: l.productId, qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })),
        },
        { source: 'REP' },
      );
      await this.prisma.repVisit.create({ data: { ...visit, outcome: 'ORDER', orderId: order.id } });
      return { docNo: order.docNo, warnings: quote.warnings };
    }
    throw new BadRequestException('Unknown action.');
  }

  /** The customer's rate, the best offer for the quantity, GST; errors stop the order, warnings do not. */
  private async quote(user: SessionUser, party: Party, input: RepLine[], on: Date, cfgIn?: Record<string, string>) {
    const cfg = cfgIn ?? (await this.settings.byPrefix(user, 'rep.'));
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!party.allowBilling) errors.push(`Billing is on hold for ${party.name}; call the office.`);
    const wanted = new Map<number, number>();
    for (const l of input) {
      const id = Number(l?.productId);
      const q = num(l?.qty);
      if (Number.isInteger(id) && id > 0 && q > 0) wanted.set(id, q3((wanted.get(id) ?? 0) + q));
    }
    if (!wanted.size) errors.push('The order has no items.');
    if (wanted.size > 300) errors.push('At most 300 items in one order.');
    const [products, stock, rules] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: [...wanted.keys()] } }, include: { taxCode: true } }),
      this.prisma.stockMovement.groupBy({ by: ['productId'], where: { AND: [{ companyId: user.companyId, productId: { in: [...wanted.keys()] } }, SALEABLE] }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
      this.sales.pricingRules(user.companyId, party, on),
    ]);
    const onHand = new Map(stock.map((x) => [x.productId, num(x._sum.qtyIn) + num(x._sum.freeIn) - num(x._sum.qtyOut) - num(x._sum.freeOut)]));
    const lines = [...wanted].map(([productId, qty]) => {
      const p = products.find((x) => x.id === productId);
      if (!p || !p.isActive || !p.allowSale) { errors.push(`${p?.name ?? 'An item'} can no longer be sold.`); return null; }
      if (p.sellMultiples > 0 && qty % p.sellMultiples !== 0) errors.push(`${p.name}: sold in multiples of ${p.sellMultiples}.`);
      const rate = normalRate(rules, p.id, Number(p.saleRate)).rate;
      if (!(rate > 0)) errors.push(`${p.name}: no price set.`);
      const special = rules.special.find((x) => x.productId === p.id);
      const best = bestScheme(rules.schemes, p, qty, rate);
      const discPct = Math.max(special?.discPct ?? 0, best?.discPct ?? 0);
      const freeQty = best?.free ?? 0;
      const have = q3(onHand.get(p.id) ?? 0);
      if (qty + freeQty > have + 0.0005) warnings.push(`${p.name}: ${have <= 0 ? 'out of stock' : `only ${have} in stock`}; the rest follows when it arrives.`);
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
    const action = cfg['rep.creditCheck'] || 'WARN';
    if (action !== 'IGNORE' && lines.length) {
      const o = (await this.outstanding.forParties(this.prisma, user.companyId, 'CUSTOMER', on, { partyIds: [party.id] })).get(party.id);
      const limit = Number(party.creditLimit);
      const msgs: string[] = [];
      if (o && o.overdueBills > 0) msgs.push(`Rs ${o.overdueAmount.toFixed(2)} overdue on ${o.overdueBills} bill${o.overdueBills === 1 ? '' : 's'}`);
      if (limit > 0 && (o?.balance ?? 0) + total > limit + 0.004) msgs.push(`with this order Rs ${((o?.balance ?? 0) + total).toFixed(2)} against a limit of Rs ${limit.toFixed(2)}`);
      if (msgs.length) {
        if (action === 'BLOCK') errors.push(`Credit: ${msgs.join('; ')}. Collect the dues first or ask the office.`);
        else warnings.push(`Credit: ${msgs.join('; ')}.`);
      }
    }
    return { lines, value, gst, total, errors, warnings };
  }

  /** Targets for the month of `d`: billed sales (before GST) against the monthly target, orders, collections, today's calls. */
  private async targets(companyId: number, rep: { id: number; monthlyTarget: Prisma.Decimal }, d: Date) {
    const f = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const [sales, orders, coll, calls] = await Promise.all([
      this.prisma.sale.aggregate({ where: { companyId, repId: rep.id, status: 'SAVED', docDate: { gte: f, lte: d } }, _sum: { taxableAmount: true } }),
      this.prisma.salesOrder.aggregate({ where: { companyId, repId: rep.id, kind: 'ORDER', status: { not: 'CANCELLED' }, docDate: { gte: f, lte: d } }, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.repCollection.aggregate({ where: { companyId, repId: rep.id, status: { not: 'REJECTED' }, docDate: { gte: f, lte: d } }, _sum: { amount: true } }),
      this.prisma.repVisit.findMany({ where: { companyId, repId: rep.id, visitDate: d }, select: { partyId: true, outcome: true } }),
    ]);
    const target = Number(rep.monthlyTarget);
    const billed = r2(num(sales._sum.taxableAmount));
    const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      month: f.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      target, billed, achievementPct: target > 0 ? Math.round((billed / target) * 100) : null,
      // Where the month should be by today, if the target is spread evenly.
      expectedByToday: target > 0 ? r2((target * d.getUTCDate()) / daysInMonth) : null,
      orders: orders._count._all, ordersValue: r2(num(orders._sum.amount)), collected: r2(num(coll._sum.amount)),
      callsToday: new Set(calls.map((c) => c.partyId)).size, productiveToday: new Set(calls.filter((c) => c.outcome === 'ORDER').map((c) => c.partyId)).size,
    };
  }

  /** The rep's customers: their own, and those on their beats that no other rep has. */
  private async myCustomers(repId: number, companyId: number, areaIds: number[]) {
    return this.prisma.party.findMany({
      where: { companyId, type: 'CUSTOMER', isActive: true, OR: [{ repId }, ...(areaIds.length ? [{ areaId: { in: areaIds }, repId: null }] : [])] },
      orderBy: { name: 'asc' }, include: { area: { select: { name: true } } },
    });
  }

  private async ownCustomer(repId: number, companyId: number, partyId: number) {
    if (!Number.isInteger(partyId) || partyId <= 0) throw new BadRequestException('Choose the customer.');
    const areaIds = (await this.prisma.repBeat.findMany({ where: { repId }, select: { areaId: true } })).map((b) => b.areaId);
    const p = await this.prisma.party.findFirst({ where: { id: partyId, companyId, type: 'CUSTOMER', isActive: true, OR: [{ repId }, ...(areaIds.length ? [{ areaId: { in: areaIds }, repId: null }] : [])] } });
    if (!p) throw new NotFoundException('This customer is not on your list.');
    return p;
  }

  /** The working date the phone says (its own calendar day), within three days of today; otherwise today. */
  private workDate(date?: string | null) {
    const t = todayUtc();
    const d = day(date);
    return d && Math.abs(d.getTime() - t.getTime()) <= 3 * DAY_MS ? d : t;
  }

  private async sessionFor(companyId: number, loginId: string): Promise<SessionUser> {
    const today = todayUtc();
    const year =
      (await this.prisma.financialYear.findFirst({ where: { companyId, isClosed: false, startDate: { lte: today }, endDate: { gte: today } } })) ??
      (await this.prisma.financialYear.findFirst({ where: { companyId, isClosed: false }, orderBy: { startDate: 'desc' } }));
    if (!year) throw new BadRequestException('No open financial year to work in. Please call the office.');
    // Acts for the rep inside this company only; every call here is limited to the rep's own customers.
    return { userId: 0, username: `rep:${loginId}`, roleId: 0, isSystemRole: true, companyId, fyId: year.id };
  }

  /** The signed-in account, loaded afresh on every call: a switched-off account or rep stops at once. */
  private async ctx(s: RepSession) {
    if (s?.kind !== 'REP' || !s.accountId) throw new UnauthorizedException('Please sign in.');
    const acc = await this.prisma.repAccount.findUnique({ where: { id: s.accountId }, include: { rep: true } });
    if (!acc || acc.repId !== s.repId || acc.companyId !== s.companyId) throw new UnauthorizedException('Please sign in.');
    if (!acc.isActive || !acc.rep.isActive) throw new UnauthorizedException('The rep app is switched off for you. Please call the office.');
    return { acc, rep: acc.rep, user: await this.sessionFor(acc.companyId, acc.loginId) };
  }
}

function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += chars[randomInt(chars.length)];
  return s;
}

/** The rep's own pages (rep app tokens only). */
@Controller('rep')
export class RepController {
  constructor(private readonly svc: RepService) {}

  @Public() @Post('login') login(@Body() body: { companyId?: number; loginId?: string; password?: string }) { return this.svc.login(body); }
  @RepRoute() @Get('me') me(@CurrentRep() s: RepSession) { return this.svc.me(s); }
  @RepRoute() @Post('change-password') changePassword(@CurrentRep() s: RepSession, @Body() body: { oldPassword?: string; newPassword?: string }) { return this.svc.changePassword(s, body); }
  @RepRoute() @Get('today') today(@CurrentRep() s: RepSession, @Query('date') date?: string) { return this.svc.today(s, date); }
  @RepRoute() @Get('customers/:id') customer(@CurrentRep() s: RepSession, @Param('id', ParseIntPipe) id: number) { return this.svc.customer(s, id); }
  @RepRoute() @Post('price') price(@CurrentRep() s: RepSession, @Body() body: { partyId?: number; lines?: RepLine[] }) { return this.svc.price(s, body); }
  @RepRoute() @Post('sync') sync(@CurrentRep() s: RepSession, @Body() body: { actions?: RepAction[] }) { return this.svc.sync(s, body); }
  @RepRoute() @Get('my-day') myDay(@CurrentRep() s: RepSession, @Query('date') date?: string) { return this.svc.myDay(s, date); }
}

/** Staff: rep app access, beat plans, activity, collections to approve, performance. */
@Controller('rep-admin')
export class RepAdminController {
  constructor(private readonly svc: RepService) {}

  @Get('accounts') accounts(@CurrentUser() u: SessionUser) { return this.svc.accounts(u); }
  @Post('accounts/:repId') grant(@CurrentUser() u: SessionUser, @Param('repId', ParseIntPipe) repId: number, @Body() body: { loginId?: string; password?: string }) { return this.svc.grant(u, repId, body); }
  @Post('accounts/:repId/access') access(@CurrentUser() u: SessionUser, @Param('repId', ParseIntPipe) repId: number, @Body() body: { active?: boolean; unlock?: boolean }) { return this.svc.setAccess(u, repId, body); }
  @Put('beats/:repId') beats(@CurrentUser() u: SessionUser, @Param('repId', ParseIntPipe) repId: number, @Body() body: { beats?: { weekday: number; areaId: number }[] }) { return this.svc.setBeats(u, repId, body); }
  @Get('activity') activity(@CurrentUser() u: SessionUser, @Query('date') date?: string, @Query('repId') repId?: string) { return this.svc.activity(u, date, repId ? Number(repId) : undefined); }
  @Get('collections') collections(@CurrentUser() u: SessionUser, @Query('show') show?: string) { return this.svc.collections(u, show); }
  @Get('collections/waiting') waiting(@CurrentUser() u: SessionUser) { return this.svc.pendingCount(u); }
  @Post('collections/:id/approve') approve(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { accountId?: number }) { return this.svc.approve(u, id, body); }
  @Post('collections/:id/reject') reject(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) { return this.svc.reject(u, id, body?.reason); }
  @Get('performance') performance(@CurrentUser() u: SessionUser, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.performance(u, from, to); }
}
