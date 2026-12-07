import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { SalesService } from '../sales/sales.service';
import { StockService } from '../stock/stock.service';

const MENU = 'inventory.multiBilling';
const n = (v: unknown) => Number(v ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface MultiBillInput {
  docDate: string; customerId: number; billType?: string; acceptCreditWarning?: boolean; remarks?: string;
  /** Make the customer in a sister company when it is not there yet (a copy, linked to this one). */
  createMissingCustomers?: boolean;
  lines: { companyId: number; productId: number; batchId: number; qty: number | string; freeQty?: number | string; rate: number | string; discPct?: number | string }[];
}

/**
 * Multi-company billing (module 31). Companies with the same billing group (sister concerns) are billed from one
 * counter: one bill screen takes items of every company; saving makes one tax invoice per company, each with its
 * own numbering, GST and books. The customer is found in each company through a customer link (or by GSTIN /
 * mobile / name, or copied over). A combined GST summary shows every company side by side.
 */
@Injectable()
export class MultiCompanyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly jwt: JwtService,
    private readonly sales: SalesService,
    private readonly stock: StockService,
  ) {}

  /** The signed-in company and its sister companies (same billing group), each with the year for a date. */
  async group(user: SessionUser, date?: Date) {
    const me = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const list = me.billingGroup
      ? await this.prisma.company.findMany({ where: { billingGroup: me.billingGroup, isActive: true }, orderBy: { name: 'asc' } })
      : [me];
    const d = date ?? todayUtc();
    const years = await this.prisma.financialYear.findMany({ where: { companyId: { in: list.map((c) => c.id) } } });
    return list.map((c) => {
      const y = years.find((x) => x.companyId === c.id && x.startDate <= d && x.endDate >= d);
      return { id: c.id, code: c.code, name: c.name, gstin: c.gstin, stateCode: c.stateCode, billingGroup: c.billingGroup, current: c.id === user.companyId, fyId: y?.id ?? null, fyName: y?.name ?? null, yearClosed: y?.isClosed ?? null };
    });
  }

  /** Another company's session for the same user (permissions come from the user's role, as at login). */
  private async sessionFor(user: SessionUser, companyId: number, date: Date): Promise<SessionUser> {
    if (companyId === user.companyId) return user;
    const g = await this.group(user, date);
    const c = g.find((x) => x.id === companyId);
    if (!c) throw new BadRequestException('That company is not in your billing group.');
    if (!c.fyId) throw new BadRequestException(`${c.name} has no financial year for ${date.toISOString().slice(0, 10)}.`);
    return { ...user, companyId, fyId: c.fyId };
  }

  /** Switch the session to another company (any active company; the year that holds today, else the latest). */
  async switchCompany(user: SessionUser, companyId: number, fyId?: number) {
    const c = await this.prisma.company.findFirst({ where: { id: companyId, isActive: true } });
    if (!c) throw new NotFoundException('Company not found');
    const today = todayUtc();
    const year = fyId
      ? await this.prisma.financialYear.findFirst({ where: { id: fyId, companyId } })
      : (await this.prisma.financialYear.findFirst({ where: { companyId, startDate: { lte: today }, endDate: { gte: today } } })) ??
        (await this.prisma.financialYear.findFirst({ where: { companyId }, orderBy: { startDate: 'desc' } }));
    if (!year) throw new BadRequestException(`${c.name} has no financial year.`);
    const session: SessionUser = { ...user, companyId, fyId: year.id };
    await this.audit.log(session, 'User', String(user.userId), 'SWITCH', { companyId: user.companyId }, { companyId });
    return { token: await this.jwt.signAsync({ userId: session.userId, username: session.username, roleId: session.roleId, isSystemRole: session.isSystemRole, companyId, fyId: year.id }) };
  }

  // ───────────── sister company set-up ─────────────

  /**
   * Opens a new company in this billing group with the same set-up as this one: tax codes, account groups,
   * cash / bank / expense ledgers, godowns, areas, reps, price levels and the current financial year;
   * optionally the product master (no stock).
   */
  async setupCompany(user: SessionUser, input: { code: string; name: string; gstin?: string; address1?: string; city?: string; pincode?: string; stateCode?: string; billingGroup?: string; copyProducts?: boolean }) {
    await this.permissions.require(user, 'master.company', 'edit');
    const code = String(input?.code ?? '').trim().toUpperCase();
    const name = String(input?.name ?? '').trim();
    const errors: string[] = [];
    if (!/^[A-Z0-9]{2,12}$/.test(code)) errors.push('Code is 2–12 letters or digits.');
    if (!name) errors.push('Name is required.');
    const gstin = String(input?.gstin ?? '').trim().toUpperCase() || null;
    if (gstin && !GSTIN.test(gstin)) errors.push('GSTIN looks wrong.');
    if (await this.prisma.company.findUnique({ where: { code } })) errors.push(`Company code ${code} is already used.`);
    if (errors.length) throw new BadRequestException(errors);
    const me = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const group = String(input.billingGroup ?? '').trim().toUpperCase() || me.billingGroup || me.code;

    const created = await this.prisma.$transaction(async (tx) => {
      if (!me.billingGroup) await tx.company.update({ where: { id: me.id }, data: { billingGroup: group } });
      const c = await tx.company.create({
        data: {
          code, name, gstin, gstRegType: gstin ? 'REGULAR' : 'UNREGISTERED', billingGroup: group, address1: input.address1?.trim() || null, city: input.city?.trim() || me.city,
          pincode: input.pincode?.trim() || null, stateCode: input.stateCode?.trim() || (gstin ? gstin.slice(0, 2) : me.stateCode),
        },
      });
      await tx.financialYear.create({ data: { companyId: c.id, name: year.name, startDate: year.startDate, endDate: year.endDate } });
      const cid = me.id;
      for (const t of await tx.taxCode.findMany({ where: { companyId: cid } })) {
        const { id: _i, companyId: _c, ...rest } = t;
        await tx.taxCode.create({ data: { ...rest, companyId: c.id } });
      }
      // Account groups, parents first
      const groups = await tx.accountGroup.findMany({ where: { companyId: cid }, orderBy: { id: 'asc' } });
      const gmap = new Map<number, number>();
      const pending = [...groups];
      while (pending.length) {
        const g = pending.findIndex((x) => !x.parentId || gmap.has(x.parentId));
        const row = pending.splice(g < 0 ? 0 : g, 1)[0];
        const { id, companyId: _c, parentId, ...rest } = row;
        const made = await tx.accountGroup.create({ data: { ...rest, companyId: c.id, parentId: parentId ? gmap.get(parentId) ?? null : null } });
        gmap.set(id, made.id);
      }
      // Cash, bank and general ledgers (not customers / suppliers, not system ledgers made on first use)
      for (const p of await tx.party.findMany({ where: { companyId: cid, type: { in: ['CASH', 'BANK', 'GENERAL'] }, NOT: { code: { startsWith: '#' } } } })) {
        const { id: _i, companyId: _c, groupId, repId: _r, areaId: _a, priceLevelId: _p, createdAt: _x, updatedAt: _y, openingBalance: _o, openingDrCr: _d, ...rest } = p;
        await tx.party.create({ data: { ...rest, companyId: c.id, groupId: groupId ? gmap.get(groupId) ?? null : null } });
      }
      for (const g of await tx.godown.findMany({ where: { companyId: cid } })) {
        const { id: _i, companyId: _c, ...rest } = g;
        await tx.godown.create({ data: { ...rest, companyId: c.id } });
      }
      for (const a of await tx.area.findMany({ where: { companyId: cid } })) { const { id: _i, companyId: _c, ...rest } = a; await tx.area.create({ data: { ...rest, companyId: c.id } }); }
      for (const r of await tx.rep.findMany({ where: { companyId: cid } })) { const { id: _i, companyId: _c, ...rest } = r; await tx.rep.create({ data: { ...rest, companyId: c.id } }); }
      for (const l of await tx.priceLevel.findMany({ where: { companyId: cid } })) { const { id: _i, companyId: _c, ...rest } = l; await tx.priceLevel.create({ data: { ...rest, companyId: c.id } }); }
      let products = 0;
      if (input.copyProducts) {
        const [cats, mans, taxes, newTaxes] = await Promise.all([
          tx.productCategory.findMany({ where: { companyId: cid } }), tx.manufacturer.findMany({ where: { companyId: cid } }),
          tx.taxCode.findMany({ where: { companyId: cid } }), tx.taxCode.findMany({ where: { companyId: c.id } }),
        ]);
        const cmap = new Map<number, number>(), mmap = new Map<number, number>();
        for (const x of cats) { const { id, companyId: _c, ...rest } = x; cmap.set(id, (await tx.productCategory.create({ data: { ...rest, companyId: c.id } })).id); }
        for (const x of mans) { const { id, companyId: _c, ...rest } = x; mmap.set(id, (await tx.manufacturer.create({ data: { ...rest, companyId: c.id } })).id); }
        for (const p of await tx.product.findMany({ where: { companyId: cid } })) {
          const { id: _i, companyId: _c, categoryId, manufacturerId, taxCodeId, createdAt: _x, updatedAt: _y, ...rest } = p;
          const tcode = taxes.find((t) => t.id === taxCodeId)?.code;
          await tx.product.create({ data: { ...rest, companyId: c.id, categoryId: categoryId ? cmap.get(categoryId) ?? null : null, manufacturerId: manufacturerId ? mmap.get(manufacturerId) ?? null : null, taxCodeId: newTaxes.find((t) => t.code === tcode)?.id ?? null } });
          products++;
        }
      }
      return { company: c, products };
    }, { timeout: 60000 });
    await this.audit.log(user, 'Company', String(created.company.id), 'CREATE', undefined, { code, name, group, copiedProducts: created.products });
    return { ...created.company, copiedProducts: created.products };
  }

  // ───────────── customers across companies ─────────────

  private async findCustomerIn(source: { id: number; name: string; gstin: string | null; mobile: string | null }, companyId: number) {
    const links = await this.prisma.partyLink.findMany({ where: { OR: [{ partyId: source.id }, { linkedPartyId: source.id }] } });
    const ids = links.map((l) => (l.partyId === source.id ? l.linkedPartyId : l.partyId));
    const linked = ids.length ? await this.prisma.party.findFirst({ where: { id: { in: ids }, companyId, type: 'CUSTOMER' } }) : null;
    if (linked) return { party: linked, how: 'linked' as const };
    const byGstin = source.gstin ? await this.prisma.party.findFirst({ where: { companyId, type: 'CUSTOMER', gstin: source.gstin } }) : null;
    if (byGstin) return { party: byGstin, how: 'GSTIN' as const };
    const byMobile = source.mobile ? await this.prisma.party.findFirst({ where: { companyId, type: 'CUSTOMER', mobile: source.mobile } }) : null;
    if (byMobile) return { party: byMobile, how: 'mobile' as const };
    const byName = await this.prisma.party.findFirst({ where: { companyId, type: 'CUSTOMER', name: { equals: source.name, mode: 'insensitive' } } });
    if (byName) return { party: byName, how: 'name' as const };
    return null;
  }

  /** How a customer of this company is found in each sister company. */
  async customerMap(user: SessionUser, customerId: number) {
    await this.permissions.require(user, MENU, 'view');
    const src = await this.prisma.party.findFirst({ where: { id: customerId, companyId: user.companyId, type: 'CUSTOMER' } });
    if (!src) throw new NotFoundException('Customer not found');
    const out = [];
    for (const c of await this.group(user)) {
      if (c.current) { out.push({ companyId: c.id, company: c.name, party: { id: src.id, code: src.code, name: src.name }, how: 'this company' }); continue; }
      const f = await this.findCustomerIn(src, c.id);
      out.push({ companyId: c.id, company: c.name, party: f ? { id: f.party.id, code: f.party.code, name: f.party.name } : null, how: f?.how ?? 'missing' });
    }
    return out;
  }

  async link(user: SessionUser, partyId: number, linkedPartyId: number) {
    await this.permissions.require(user, 'master.customer', 'edit');
    const [a, b] = await Promise.all([this.prisma.party.findUnique({ where: { id: partyId } }), this.prisma.party.findUnique({ where: { id: linkedPartyId } })]);
    if (!a || !b || a.type !== 'CUSTOMER' || b.type !== 'CUSTOMER') throw new BadRequestException('Link two customers.');
    if (a.companyId === b.companyId) throw new BadRequestException('Both customers are in the same company.');
    const g = await this.group(user);
    if (![a.companyId, b.companyId].every((id) => g.some((c) => c.id === id))) throw new BadRequestException('Both companies must be in your billing group.');
    // One link per company pair for a customer: replace an older link to the same company.
    const old = await this.prisma.partyLink.findMany({ where: { OR: [{ partyId: a.id }, { linkedPartyId: a.id }] } });
    for (const l of old) {
      const other = await this.prisma.party.findUnique({ where: { id: l.partyId === a.id ? l.linkedPartyId : l.partyId } });
      if (other?.companyId === b.companyId) await this.prisma.partyLink.delete({ where: { id: l.id } });
    }
    const row = await this.prisma.partyLink.create({ data: { partyId: a.id, linkedPartyId: b.id } });
    await this.audit.log(user, 'Customer link', String(row.id), 'CREATE', undefined, { a: a.name, b: b.name });
    return row;
  }

  private async copyCustomer(user: SessionUser, src: Prisma.PartyGetPayload<object>, companyId: number) {
    const debtors = await this.prisma.accountGroup.findFirst({ where: { companyId, name: 'Sundry Debtors' } });
    const count = await this.prisma.party.count({ where: { companyId, type: 'CUSTOMER' } });
    let code = '';
    for (let i = count + 1; ; i++) { code = `C${String(i).padStart(5, '0')}`; if (!(await this.prisma.party.findFirst({ where: { companyId, code } }))) break; }
    const { id: _i, companyId: _c, code: _code, groupId: _g, repId: _r, areaId: _a, priceLevelId: _p, createdAt: _x, updatedAt: _y, openingBalance: _o, openingDrCr: _d, ...rest } = src;
    const p = await this.prisma.party.create({ data: { ...rest, companyId, code, groupId: debtors?.id ?? null } });
    await this.prisma.partyLink.create({ data: { partyId: src.id, linkedPartyId: p.id } });
    await this.audit.log(user, 'Customer', String(p.id), 'CREATE', undefined, { copiedFrom: src.id, companyId, name: p.name });
    return p;
  }

  // ───────────── counter billing ─────────────

  /** Products of every company in the group, with saleable stock. */
  async products(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const g = await this.group(user);
    const products = await this.prisma.product.findMany({
      where: { companyId: { in: g.map((c) => c.id) }, isActive: true, allowSale: true },
      include: { taxCode: { select: { igst: true, cess: true, name: true } } },
      orderBy: { name: 'asc' },
    });
    const out = [];
    for (const p of products) {
      const batches = await this.stock.productBatches(p.companyId, p.id, true);
      out.push({
        id: p.id, companyId: p.companyId, company: g.find((c) => c.id === p.companyId)!.name, code: p.code, name: p.name, mrp: n(p.mrp), saleRate: n(p.saleRate),
        gstPct: n(p.taxCode?.igst), cessPct: n(p.taxCode?.cess), stock: batches.reduce((s, b) => s + b.qty, 0),
      });
    }
    return { companies: g, products: out };
  }

  async batches(user: SessionUser, productId: number) {
    await this.permissions.require(user, MENU, 'view');
    const p = await this.prisma.product.findUnique({ where: { id: productId } });
    const g = await this.group(user);
    if (!p || !g.some((c) => c.id === p.companyId)) throw new NotFoundException('Product not found');
    return this.stock.productBatches(p.companyId, p.id, true);
  }

  /** One bill at the counter → one tax invoice per company. All or nothing: if one company refuses, none is kept. */
  async bill(user: SessionUser, input: MultiBillInput) {
    await this.permissions.require(user, MENU, 'add');
    const date = day(input?.docDate);
    if (!date) throw new BadRequestException('Bill date is required.');
    const src = await this.prisma.party.findFirst({ where: { id: Number(input?.customerId), companyId: user.companyId, type: 'CUSTOMER' } });
    if (!src) throw new BadRequestException('Select a customer.');
    const lines = (input?.lines ?? []).filter((l) => l && l.productId && l.companyId);
    if (!lines.length) throw new BadRequestException('Add at least one item.');
    const group = await this.group(user, date);
    const byCompany = new Map<number, typeof lines>();
    for (const l of lines) {
      if (!group.some((c) => c.id === Number(l.companyId))) throw new BadRequestException('An item belongs to a company outside your billing group.');
      byCompany.set(Number(l.companyId), [...(byCompany.get(Number(l.companyId)) ?? []), l]);
    }
    // Customer in each company, before anything is saved
    const targets: { companyId: number; session: SessionUser; customerId: number; company: string }[] = [];
    const missing: string[] = [];
    for (const companyId of byCompany.keys()) {
      const company = group.find((c) => c.id === companyId)!;
      const session = await this.sessionFor(user, companyId, date);
      let customerId = src.id;
      if (companyId !== user.companyId) {
        const f = await this.findCustomerIn(src, companyId);
        if (f) customerId = f.party.id;
        else if (input.createMissingCustomers) customerId = -1;
        else { missing.push(company.name); continue; }
      }
      targets.push({ companyId, session, customerId, company: company.name });
    }
    if (missing.length) throw new BadRequestException(`${src.name} is not a customer of ${missing.join(', ')}. Link the customer there, or tick "add the customer to the other companies".`);
    for (const t of targets) if (t.customerId === -1) t.customerId = (await this.copyCustomer(user, src, t.companyId)).id;

    const made: { companyId: number; company: string; session: SessionUser; id: number; docNo: string; net: number }[] = [];
    try {
      for (const t of targets) {
        const ls = byCompany.get(t.companyId)!;
        try {
          const s = await this.sales.create(t.session, {
            docDate: input.docDate, customerId: t.customerId, billType: input.billType ?? 'CREDIT', acceptCreditWarning: input.acceptCreditWarning, remarks: input.remarks,
            lines: ls.map((l) => ({ productId: Number(l.productId), batchId: Number(l.batchId), qty: l.qty, freeQty: l.freeQty, rate: l.rate, discPct: l.discPct })),
          } as never);
          made.push({ companyId: t.companyId, company: t.company, session: t.session, id: s.id, docNo: s.docNo, net: n(s.netAmount) });
        } catch (e) {
          const r = (e as { getResponse?: () => unknown }).getResponse?.() as { message?: string | string[]; code?: string } | undefined;
          const msg = r?.message ?? (e as Error).message;
          const text = Array.isArray(msg) ? msg.join('\n') : String(msg);
          // Keep codes such as CREDIT_WARNING / APPROVAL_NEEDED so the screen can react, naming the company.
          if (r && typeof r === 'object' && r.code) throw Object.assign(e as object, { response: { ...r, message: `${t.company}: ${text}` } });
          throw new BadRequestException(`${t.company}: ${text}`);
        }
      }
    } catch (e) {
      for (const m of made.reverse()) await this.sales.cancel(m.session, m.id).catch(() => undefined);
      throw e;
    }
    await this.audit.log(user, 'Multi-company bill', made.map((m) => m.docNo).join(','), 'CREATE', undefined, { customer: src.name, invoices: made.map((m) => `${m.company}: ${m.docNo}`) });
    return { customer: src.name, invoices: made.map(({ session: _s, ...m }) => m), total: r2(made.reduce((s, m) => s + m.net, 0)) };
  }

  // ───────────── GST across the group ─────────────

  async gstSummary(user: SessionUser, from?: string, to?: string) {
    await this.permissions.require(user, 'reports.gst-summary', 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const f = day(from) ?? year.startDate, t = day(to) ?? year.endDate;
    const rows = [];
    for (const c of await this.group(user)) {
      const w = { companyId: c.id, status: 'SAVED', docDate: { gte: f, lte: t } };
      const [s, sr, p, pr] = await Promise.all([
        this.prisma.sale.aggregate({ where: w, _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, netAmount: true }, _count: true }),
        this.prisma.returnDoc.aggregate({ where: { ...w, kind: 'SALES' }, _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } }),
        this.prisma.purchase.aggregate({ where: w, _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } }),
        this.prisma.returnDoc.aggregate({ where: { ...w, kind: 'PURCHASE' }, _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } }),
      ]);
      const tax = (x: { cgstAmount: unknown; sgstAmount: unknown; igstAmount: unknown; cessAmount: unknown }) => n(x.cgstAmount) + n(x.sgstAmount) + n(x.igstAmount) + n(x.cessAmount);
      const outTaxable = r2(n(s._sum.taxableAmount) - n(sr._sum.taxableAmount));
      const outTax = r2(tax(s._sum) - tax(sr._sum));
      const inTaxable = r2(n(p._sum.taxableAmount) - n(pr._sum.taxableAmount));
      const inTax = r2(tax(p._sum) - tax(pr._sum));
      rows.push({ companyId: c.id, company: c.name, gstin: c.gstin, bills: s._count, sales: r2(n(s._sum.netAmount)), outTaxable, outTax, inTaxable, inTax, net: r2(outTax - inTax) });
    }
    const total = rows.reduce((a, r) => ({ bills: a.bills + r.bills, sales: r2(a.sales + r.sales), outTaxable: r2(a.outTaxable + r.outTaxable), outTax: r2(a.outTax + r.outTax), inTaxable: r2(a.inTaxable + r.inTaxable), inTax: r2(a.inTax + r.inTax), net: r2(a.net + r.net) }), { bills: 0, sales: 0, outTaxable: 0, outTax: 0, inTaxable: 0, inTax: 0, net: 0 });
    return { from: f, to: t, rows, total };
  }
}

@Controller('multi')
export class MultiCompanyController {
  constructor(private readonly multi: MultiCompanyService) {}

  @Get('group')
  group(@CurrentUser() user: SessionUser) {
    return this.multi.group(user);
  }

  @Post('switch')
  switchCompany(@CurrentUser() user: SessionUser, @Body() body: { companyId: number; fyId?: number }) {
    return this.multi.switchCompany(user, Number(body?.companyId), body?.fyId ? Number(body.fyId) : undefined);
  }

  @Post('companies')
  setup(@CurrentUser() user: SessionUser, @Body() body: Parameters<MultiCompanyService['setupCompany']>[1]) {
    return this.multi.setupCompany(user, body);
  }

  @Get('customers/:id/map')
  customerMap(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.multi.customerMap(user, id);
  }

  @Post('customers/link')
  link(@CurrentUser() user: SessionUser, @Body() body: { partyId: number; linkedPartyId: number }) {
    return this.multi.link(user, Number(body?.partyId), Number(body?.linkedPartyId));
  }

  @Get('products')
  products(@CurrentUser() user: SessionUser) {
    return this.multi.products(user);
  }

  @Get('batches')
  batches(@CurrentUser() user: SessionUser, @Query('productId', ParseIntPipe) productId: number) {
    return this.multi.batches(user, productId);
  }

  @Post('bill')
  bill(@CurrentUser() user: SessionUser, @Body() body: MultiBillInput) {
    return this.multi.bill(user, body);
  }

  @Get('gst-summary')
  gst(@CurrentUser() user: SessionUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.multi.gstSummary(user, from, to);
  }
}

