import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

interface RightRow {
  menuId: number;
  canView: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPrint: boolean;
}

/** Role ↔ menu rights grid (view / add / edit / delete / print per menu). */
@Controller('roles/:id/rights')
export class RolesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    await this.permissions.require(user, 'security.roles', 'view');
    const [menus, rights, role] = await Promise.all([
      this.prisma.menu.findMany({ orderBy: { sequence: 'asc' } }),
      this.prisma.roleMenu.findMany({ where: { roleId: id } }),
      this.prisma.role.findUniqueOrThrow({ where: { id } }),
    ]);
    return {
      role,
      rows: menus
        .filter((m) => m.route)
        .map((m) => {
          const r = rights.find((x) => x.menuId === m.id);
          return {
            menuId: m.id,
            key: m.key,
            label: m.label,
            parentKey: m.parentKey,
            canView: r?.canView ?? false,
            canAdd: r?.canAdd ?? false,
            canEdit: r?.canEdit ?? false,
            canDelete: r?.canDelete ?? false,
            canPrint: r?.canPrint ?? false,
          };
        }),
    };
  }

  @Put()
  async save(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { rows?: RightRow[] }) {
    await this.permissions.require(user, 'security.roles', 'edit');
    const role = await this.prisma.role.findUniqueOrThrow({ where: { id } });
    if (role.isSystem) throw new BadRequestException('System roles always have every right and cannot be changed.');
    const rows = (body?.rows ?? []).filter((r) => r.canView || r.canAdd || r.canEdit || r.canDelete || r.canPrint);
    await this.prisma.$transaction([
      this.prisma.roleMenu.deleteMany({ where: { roleId: id } }),
      this.prisma.roleMenu.createMany({
        data: rows.map((r) => ({
          roleId: id,
          menuId: r.menuId,
          canView: r.canView || r.canAdd || r.canEdit || r.canDelete || r.canPrint,
          canAdd: !!r.canAdd,
          canEdit: !!r.canEdit,
          canDelete: !!r.canDelete,
          canPrint: !!r.canPrint,
        })),
      }),
    ]);
    await this.audit.log(user, 'Role rights', String(id), 'UPDATE', undefined, rows);
    return { ok: true };
  }
}
