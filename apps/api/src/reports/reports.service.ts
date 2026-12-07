import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { ReportDef, ReportFilters, REPORTS } from './report-defs';

const menuKey = (def: ReportDef) => `reports.${def.key}`;
const day = (s?: string) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`"${s}" is not a valid date.`);
  return d;
};
const id = (s?: string) => (s && Number.isInteger(Number(s)) && Number(s) > 0 ? Number(s) : undefined);
type Meta = Omit<ReportDef, 'columns' | 'run'>;

/** Runs report definitions with the caller's filters and permissions. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService) {}

  private async allowed(user: SessionUser, def: ReportDef) {
    try {
      await this.permissions.require(user, menuKey(def), 'view');
      return true;
    } catch {
      return false;
    }
  }

  /** The reports this user may open, by section. */
  async list(user: SessionUser) {
    const out: (Meta & { menuKey: string })[] = [];
    for (const def of REPORTS) {
      if (!(await this.allowed(user, def))) continue;
      const { columns: _cols, run: _run, ...m } = def;
      out.push({ ...m, menuKey: menuKey(def) });
    }
    return out;
  }

  async run(user: SessionUser, key: string, q: Record<string, string | undefined>) {
    const def = REPORTS.find((r) => r.key === key);
    if (!def) throw new NotFoundException('No such report');
    await this.permissions.require(user, menuKey(def), 'view');
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const f: ReportFilters = {
      from: day(q.from) ?? year.startDate,
      to: day(q.to) ?? year.endDate,
      asOf: day(q.asOf) ?? (today > year.endDate ? year.endDate : today),
      partyId: id(q.partyId),
      productId: id(q.productId),
      categoryId: id(q.categoryId),
      manufacturerId: id(q.manufacturerId),
      expiryDays: q.expiryDays !== undefined && q.expiryDays !== '' && Number.isFinite(Number(q.expiryDays)) ? Number(q.expiryDays) : undefined,
      includeZero: q.includeZero === 'true',
      includeReturns: q.includeReturns !== 'false',
      godownId: id(q.godownId),
    };
    if (f.from > f.to) throw new BadRequestException('"From" date is after "To" date.');
    const rows = await def.run(this.prisma, user.companyId, f);
    const { run: _run, ...rest } = def;
    return { ...rest, filtersUsed: f, rows };
  }

  /** Pick lists for the filter bar (only what the user's reports use). */
  async lookups(user: SessionUser) {
    if (!(await this.list(user)).length) throw new NotFoundException('No reports available');
    const c = user.companyId;
    const [customers, suppliers, products, categories, manufacturers, godowns] = await Promise.all([
      this.prisma.party.findMany({ where: { companyId: c, type: 'CUSTOMER' }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true } }),
      this.prisma.party.findMany({ where: { companyId: c, type: 'SUPPLIER' }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true } }),
      this.prisma.product.findMany({ where: { companyId: c }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true } }),
      this.prisma.productCategory.findMany({ where: { companyId: c }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.manufacturer.findMany({ where: { companyId: c }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true } }),
      this.prisma.godown.findMany({ where: { companyId: c }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true, code: true } }),
    ]);
    return { customers, suppliers, products, categories, manufacturers, godowns };
  }
}
