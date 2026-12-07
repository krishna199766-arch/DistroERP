import { BadRequestException, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const EDITABLE = ['name', 'address1', 'address2', 'city', 'pincode', 'stateCode', 'gstin', 'gstRegType', 'pan', 'fssai', 'phone', 'email', 'billingGroup'] as const;

/** The signed-in company's profile and its financial years. */
@Controller('company')
export class CompanyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async get(@CurrentUser() user: SessionUser) {
    await this.permissions.require(user, 'master.company', 'view');
    return this.prisma.company.findUniqueOrThrow({
      where: { id: user.companyId },
      include: { years: { orderBy: { startDate: 'desc' } } },
    });
  }

  @Put()
  async update(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.permissions.require(user, 'master.company', 'edit');
    const data: Record<string, string | null> = {};
    for (const k of EDITABLE) if (k in body) data[k] = body[k] === '' || body[k] == null ? null : String(body[k]).trim();
    if (data.name === null) throw new BadRequestException('Company name is required');
    if (data.gstin) data.gstin = data.gstin.toUpperCase();
    const before = await this.prisma.company.findUniqueOrThrow({ where: { id: user.companyId } });
    const row = await this.prisma.company.update({ where: { id: user.companyId }, data });
    await this.audit.log(user, 'Company', String(row.id), 'UPDATE', before, row);
    return row;
  }

  /** Open the next financial year (April–March), copying nothing yet: carry-forward comes with year-end. */
  @Post('years/next')
  async nextYear(@CurrentUser() user: SessionUser) {
    await this.permissions.require(user, 'master.company', 'edit');
    const last = await this.prisma.financialYear.findFirst({ where: { companyId: user.companyId }, orderBy: { startDate: 'desc' } });
    const startYear = last ? last.startDate.getUTCFullYear() + 1 : new Date().getUTCFullYear();
    const row = await this.prisma.financialYear.create({
      data: {
        companyId: user.companyId,
        name: `${startYear}-${startYear + 1}`,
        startDate: new Date(Date.UTC(startYear, 3, 1)),
        endDate: new Date(Date.UTC(startYear + 1, 2, 31)),
      },
    });
    await this.audit.log(user, 'FinancialYear', String(row.id), 'CREATE', undefined, row);
    return row;
  }
}
