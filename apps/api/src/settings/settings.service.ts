import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { SessionUser } from '../auth/auth.types';

/** Reads a setting's effective value for a user: USER → ROLE → COMPANY → default. */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: SessionUser, key: string): Promise<string | null> {
    const [setting, values] = await Promise.all([
      this.prisma.setting.findUnique({ where: { key } }),
      this.prisma.settingValue.findMany({ where: { settingKey: key, companyId: user.companyId } }),
    ]);
    if (!setting) return null;
    const v =
      values.find((x) => x.scope === 'USER' && x.scopeId === user.userId) ??
      values.find((x) => x.scope === 'ROLE' && x.scopeId === user.roleId) ??
      values.find((x) => x.scope === 'COMPANY');
    return v?.value ?? setting.defaultValue;
  }

  /** Every setting starting with a prefix (e.g. "print."), resolved for this user, as key → value. */
  async byPrefix(user: SessionUser, prefix: string): Promise<Record<string, string>> {
    const [settings, values] = await Promise.all([
      this.prisma.setting.findMany({ where: { key: { startsWith: prefix } } }),
      this.prisma.settingValue.findMany({ where: { settingKey: { startsWith: prefix }, companyId: user.companyId } }),
    ]);
    const out: Record<string, string> = {};
    for (const s of settings) {
      const mine = values.filter((v) => v.settingKey === s.key);
      const v =
        mine.find((x) => x.scope === 'USER' && x.scopeId === user.userId) ??
        mine.find((x) => x.scope === 'ROLE' && x.scopeId === user.roleId) ??
        mine.find((x) => x.scope === 'COMPANY');
      out[s.key] = v?.value ?? s.defaultValue;
    }
    return out;
  }

  async bool(user: SessionUser, key: string, fallback = false): Promise<boolean> {
    const v = await this.get(user, key);
    return v == null ? fallback : v === 'true';
  }
}
