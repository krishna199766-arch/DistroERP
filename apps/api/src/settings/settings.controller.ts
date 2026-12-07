import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

/**
 * Business configuration. Values resolve USER → ROLE → COMPANY → default.
 * GET returns every setting with its effective value for the signed-in user.
 * PUT sets the company-level value (role/user overrides can be added the same way).
 */
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async all(@CurrentUser() user: SessionUser) {
    const [settings, values] = await Promise.all([
      this.prisma.setting.findMany({ orderBy: [{ section: 'asc' }, { page: 'asc' }, { sequence: 'asc' }] }),
      this.prisma.settingValue.findMany({ where: { companyId: user.companyId } }),
    ]);
    const pick = (key: string) =>
      values.find((v) => v.settingKey === key && v.scope === 'USER' && v.scopeId === user.userId) ??
      values.find((v) => v.settingKey === key && v.scope === 'ROLE' && v.scopeId === user.roleId) ??
      values.find((v) => v.settingKey === key && v.scope === 'COMPANY');
    return settings.map((s) => {
      const v = pick(s.key);
      return { ...s, value: v?.value ?? s.defaultValue, source: v?.scope ?? 'DEFAULT' };
    });
  }

  @Put(':key')
  async set(@CurrentUser() user: SessionUser, @Param('key') key: string, @Body() body: { value?: unknown }) {
    await this.permissions.require(user, 'tools.settings', 'edit');
    const setting = await this.prisma.setting.findUnique({ where: { key } });
    if (!setting) throw new NotFoundException('Unknown setting');
    const value = String(body?.value ?? '');
    if (setting.type === 'BOOL' && !['true', 'false'].includes(value)) throw new BadRequestException('Value must be true or false');
    if ((setting.type === 'INT' || setting.type === 'DECIMAL') && !Number.isFinite(Number(value))) {
      throw new BadRequestException('Value must be a number');
    }
    if (setting.type === 'LIST' && setting.options && !setting.options.split(',').includes(value)) {
      throw new BadRequestException(`Value must be one of: ${setting.options}`);
    }
    const where = { settingKey_companyId_scope_scopeId: { settingKey: key, companyId: user.companyId, scope: 'COMPANY', scopeId: 0 } };
    const before = await this.prisma.settingValue.findUnique({ where });
    const row = await this.prisma.settingValue.upsert({
      where,
      update: { value },
      create: { settingKey: key, companyId: user.companyId, scope: 'COMPANY', scopeId: 0, value },
    });
    await this.audit.log(user, 'Setting', key, 'UPDATE', before?.value ?? setting.defaultValue, value);
    return row;
  }
}
