import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { SessionUser } from './auth.types';

export type Operation = 'view' | 'add' | 'edit' | 'delete' | 'print';

@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Throws 403 unless the user's role may perform `op` on the menu `menuKey`. System roles may do everything. */
  async require(user: SessionUser, menuKey: string, op: Operation): Promise<void> {
    if (user.isSystemRole) return;
    const rm = await this.prisma.roleMenu.findFirst({
      where: { roleId: user.roleId, menu: { key: menuKey } },
    });
    const allowed =
      !!rm &&
      { view: rm.canView, add: rm.canAdd, edit: rm.canEdit, delete: rm.canDelete, print: rm.canPrint }[op];
    if (!allowed) throw new ForbiddenException(`You don't have permission to ${op} here.`);
  }

  /** Menus the user can see, with their rights, ordered for the menu bar. */
  async menusFor(user: SessionUser) {
    const menus = await this.prisma.menu.findMany({
      orderBy: { sequence: 'asc' },
      include: { roles: { where: { roleId: user.roleId } } },
    });
    return menus
      .map((m) => {
        const rm = m.roles[0];
        const rights = user.isSystemRole
          ? { canView: true, canAdd: true, canEdit: true, canDelete: true, canPrint: true }
          : rm
            ? { canView: rm.canView, canAdd: rm.canAdd, canEdit: rm.canEdit, canDelete: rm.canDelete, canPrint: rm.canPrint }
            : null;
        return { key: m.key, parentKey: m.parentKey, label: m.label, route: m.route, shortcut: m.shortcut, rights };
      })
      .filter((m) => m.rights?.canView || m.route === null);
  }
}
