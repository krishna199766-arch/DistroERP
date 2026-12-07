import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma.service';
import { SyncGuardService } from '../sync/sync-guard.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { MASTERS, MasterConfig } from './master-config';

type Row = Record<string, unknown>;

@Injectable()
export class MastersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly syncGuard: SyncGuardService,
  ) {}

  private config(entity: string): MasterConfig {
    const cfg = MASTERS[entity];
    if (!cfg) throw new NotFoundException(`Unknown master "${entity}"`);
    return cfg;
  }

  private delegate(cfg: MasterConfig): any {
    return (this.prisma as any)[cfg.model];
  }

  private scope(cfg: MasterConfig, user: SessionUser): Row {
    return { ...(cfg.companyScoped ? { companyId: user.companyId } : {}), ...(cfg.fixed ?? {}) };
  }

  private strip(cfg: MasterConfig, row: Row | null): Row | null {
    if (!row) return row;
    for (const h of cfg.hidden ?? []) delete row[h];
    return row;
  }

  async list(entity: string, user: SessionUser, q?: string, take = 200, skip = 0, activeOnly = false) {
    const cfg = this.config(entity);
    await this.permissions.require(user, cfg.menuKey, 'view');
    const where: Row = { ...this.scope(cfg, user) };
    if (q?.trim()) {
      // "customer.name" searches a related record's field.
      where.OR = cfg.searchFields.map((f) =>
        f.split('.').reduceRight<Row>((inner, part) => ({ [part]: inner }), { contains: q.trim(), mode: 'insensitive' }),
      );
    }
    if (activeOnly && 'isActive' in cfg.fields) where.isActive = true;
    const [rows, total] = await Promise.all([
      this.delegate(cfg).findMany({ where, orderBy: cfg.orderBy, include: cfg.include, take: Math.min(take, 1000), skip }),
      this.delegate(cfg).count({ where }),
    ]);
    return { rows: rows.map((r: Row) => this.strip(cfg, r)), total };
  }

  /** Small id/label list for drop-downs; any signed-in user may read it. */
  async lookup(entity: string, user: SessionUser, q?: string) {
    const cfg = this.config(entity);
    const where: Row = { ...this.scope(cfg, user) };
    if ('isActive' in cfg.fields) where.isActive = true;
    if (q?.trim()) where[cfg.lookupLabel] = { contains: q.trim(), mode: 'insensitive' };
    const rows: Row[] = await this.delegate(cfg).findMany({ where, orderBy: { [cfg.lookupLabel]: 'asc' }, take: 500 });
    return rows.map((r) => ({ id: r.id, label: r[cfg.lookupLabel], code: r.code ?? null }));
  }

  async get(entity: string, user: SessionUser, id: number) {
    const cfg = this.config(entity);
    await this.permissions.require(user, cfg.menuKey, 'view');
    const row = await this.delegate(cfg).findFirst({ where: { id, ...this.scope(cfg, user) }, include: cfg.include });
    if (!row) throw new NotFoundException(`${cfg.label} not found`);
    return this.strip(cfg, row);
  }

  async create(entity: string, user: SessionUser, body: Row) {
    const cfg = this.config(entity);
    await this.permissions.require(user, cfg.menuKey, 'add');
    const data: Row = { ...this.clean(cfg, body, true), ...this.scope(cfg, user) };
    this.runCheck(cfg, data);
    await this.syncGuard.assertEditable(user.companyId, entity, 'create', null, data);
    if (cfg.autoCodePrefix && !data.code) data.code = await this.nextCode(cfg, user);
    if (entity === 'users') data.passwordHash = await this.passwordFrom(body, true);
    try {
      const row = await this.delegate(cfg).create({ data, include: cfg.include });
      await this.audit.log(user, cfg.label, String(row.id), 'CREATE', undefined, this.strip(cfg, { ...row }));
      return this.strip(cfg, row);
    } catch (e) {
      throw this.friendly(cfg, e);
    }
  }

  async update(entity: string, user: SessionUser, id: number, body: Row) {
    const cfg = this.config(entity);
    await this.permissions.require(user, cfg.menuKey, 'edit');
    const before = await this.get(entity, user, id);
    const data: Row = this.clean(cfg, body, false);
    this.runCheck(cfg, { ...(before as Row), ...data });
    await this.syncGuard.assertEditable(user.companyId, entity, 'update', before as Row, data);
    if (entity === 'users' && body.password) data.passwordHash = await this.passwordFrom(body, false);
    try {
      const row = await this.delegate(cfg).update({ where: { id }, data, include: cfg.include });
      await this.audit.log(user, cfg.label, String(id), 'UPDATE', before, this.strip(cfg, { ...row }));
      return this.strip(cfg, row);
    } catch (e) {
      throw this.friendly(cfg, e);
    }
  }

  async remove(entity: string, user: SessionUser, id: number) {
    const cfg = this.config(entity);
    await this.permissions.require(user, cfg.menuKey, 'delete');
    const before = await this.get(entity, user, id);
    if (entity === 'users' && id === user.userId) throw new BadRequestException('You cannot delete your own user.');
    if (entity === 'godowns' && (before as Row).isDefault) throw new BadRequestException('The default godown cannot be deleted.');
    if ((before as Row).isSystem) throw new BadRequestException(`This is a built-in ${cfg.label.toLowerCase()} and cannot be deleted.`);
    await this.syncGuard.assertEditable(user.companyId, entity, 'delete', before as Row, {});
    try {
      await this.delegate(cfg).delete({ where: { id } });
    } catch (e) {
      throw this.friendly(cfg, e);
    }
    await this.audit.log(user, cfg.label, String(id), 'DELETE', before);
    return { ok: true };
  }

  /** Validation only (field types, patterns, cross-field rules), for import previews. Returns the error messages. */
  validate(entity: string, body: Row, isCreate: boolean): string[] {
    const cfg = this.config(entity);
    try {
      const data = this.clean(cfg, body, isCreate);
      this.runCheck(cfg, data);
      return [];
    } catch (e) {
      const r = (e as { getResponse?: () => { message?: string | string[] } }).getResponse?.();
      const m = r?.message ?? (e as Error).message;
      return Array.isArray(m) ? m : [String(m)];
    }
  }

  /** Coerce and validate incoming fields against the config. Unknown fields are ignored. */
  private clean(cfg: MasterConfig, body: Row, isCreate: boolean): Row {
    const out: Row = {};
    const errors: string[] = [];
    for (const [name, def] of Object.entries(cfg.fields)) {
      if (!(name in body)) {
        if (isCreate && def.required) errors.push(`${name} is required`);
        continue;
      }
      let v: unknown = body[name];
      if (v === '' || v === undefined) v = null;
      if (v !== null) {
        switch (def.type) {
          case 'string':
            v = String(v).trim();
            if (def.upper) v = (v as string).toUpperCase();
            if (v === '') v = null;
            break;
          case 'int': {
            const n = Number(v);
            if (!Number.isInteger(n)) errors.push(`${name} must be a whole number`);
            v = n;
            break;
          }
          case 'decimal': {
            const n = Number(v);
            if (!Number.isFinite(n)) errors.push(`${name} must be a number`);
            else if (n < 0) errors.push(`${name} cannot be negative`);
            v = new Prisma.Decimal(String(v));
            break;
          }
          case 'bool':
            v = v === true || v === 'true' || v === 1 || v === '1';
            break;
          case 'date': {
            const d = new Date(String(v));
            if (Number.isNaN(d.getTime())) errors.push(`${name} is not a valid date`);
            v = d;
            break;
          }
          case 'json': {
            if (typeof v === 'string') {
              try { v = JSON.parse(v); } catch { errors.push(`${name} is not valid`); }
            }
            // An empty list is stored as "none".
            if (Array.isArray(v) && !v.length) v = Prisma.JsonNull;
            break;
          }
        }
      }
      if (v === null && def.required) errors.push(`${name} is required`);
      if (v !== null && def.type === 'string' && def.pattern && !def.pattern.test(v as string)) {
        errors.push(def.patternMessage ?? `${name} is not valid`);
      }
      // Decimal/int columns are NOT NULL with defaults: send 0 instead of null.
      if (v === null && (def.type === 'decimal' || def.type === 'int') && !name.endsWith('Id')) v = 0;
      if (v === null && def.type === 'bool') continue;
      out[name] = v;
    }
    if (errors.length) throw new BadRequestException(errors);
    if (cfg.model === 'user' && typeof out.username === 'string') out.username = out.username.toLowerCase();
    return out;
  }

  /** Rules across fields (e.g. "to" date after "from" date), from the config. */
  private runCheck(cfg: MasterConfig, row: Row) {
    const errors = cfg.check?.(row) ?? [];
    if (errors.length) throw new BadRequestException(errors);
  }

  private async nextCode(cfg: MasterConfig, user: SessionUser): Promise<string> {
    const count = await this.delegate(cfg).count({ where: this.scope(cfg, user) });
    for (let n = count + 1; ; n++) {
      const code = `${cfg.autoCodePrefix}${String(n).padStart(5, '0')}`;
      const exists = await this.delegate(cfg).findFirst({ where: { ...this.scope(cfg, user), code } });
      if (!exists) return code;
    }
  }

  private async passwordFrom(body: Row, required: boolean): Promise<string> {
    const pw = typeof body.password === 'string' ? body.password : '';
    if (!pw && required) throw new BadRequestException('password is required for a new user');
    if (pw.length < 8) throw new BadRequestException('Password must be at least 8 characters');
    return bcrypt.hash(pw, 10);
  }

  private friendly(cfg: MasterConfig, e: unknown): Error {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') {
        if (cfg.model === 'customerRate') return new ConflictException('This customer already has a special rate for this product; open and change that one.');
        const target =
          ((e.meta?.target as string[] | undefined) ?? ['code']).filter((f) => !['companyId', 'type'].includes(f)).join(', ') || 'code';
        return new ConflictException(`Another ${cfg.label.toLowerCase()} already uses this ${target}.`);
      }
      if (e.code === 'P2003') {
        return new ConflictException(`This ${cfg.label.toLowerCase()} is used elsewhere and cannot be deleted. Mark it inactive instead.`);
      }
      if (e.code === 'P2025') return new NotFoundException(`${cfg.label} not found`);
    }
    // PostgreSQL RESTRICT (23001) / FK (23503) violations arrive untranslated.
    if (e instanceof Prisma.PrismaClientUnknownRequestError && /23001|23503|violates (RESTRICT|foreign key)/.test(e.message)) {
      return new ConflictException(`This ${cfg.label.toLowerCase()} is used elsewhere and cannot be deleted. Mark it inactive instead.`);
    }
    return e as Error;
  }
}
